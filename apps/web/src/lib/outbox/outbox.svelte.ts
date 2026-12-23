import { AuthRequiredError, PermanentSubmitError, submitOrder as realSubmitOrder, type SubmitOrderFn } from '../api';
import { friendlyError } from '../friendlyError';
import { newId } from '../id';
import { telemetrie } from '../telemetrie';
import { getAllOrders, putOrder, deleteOrder } from './db';
import type { OrderLine, OutboxOrder } from './types';

/**
 * Zustandsautomat exakt nach Ebene 1 der Architektur:
 * Entwurf -> Wartend -> Uebertragen -> (Bestaetigt | Abgelehnt | Fehlgeschlagen | zurück zu Wartend bei Netzfehler)
 *
 * "Wartend" ist ein Netzproblem und wird automatisch erneut versucht (Backoff).
 * "Abgelehnt" ist eine Server-Entscheidung zu einzelnen Positionen (ausverkauft)
 * und wird NIE automatisch wiederholt — der Kellner muss die Position bewusst
 * bestätigen/entfernen. "Fehlgeschlagen" ist eine Server-Entscheidung zur GANZEN
 * Bestellung (4xx, z. B. unbekannter Tisch) und wird aus demselben Grund NIE
 * automatisch wiederholt — anders als bei "Abgelehnt" gibt es hier nichts
 * Halb-Gebuchtes, nur "erneut versuchen" oder "verwerfen".
 */

const BACKOFF_BASE_MS = 1500;
const BACKOFF_MAX_MS = 20000;

export class Outbox {
	orders = $state<OutboxOrder[]>([]);
	private retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
	private submitFn: SubmitOrderFn;

	/** Produktiv immer die echte API; Tests injizieren stattdessen mockApi.ts. */
	constructor(submitFn: SubmitOrderFn = realSubmitOrder) {
		this.submitFn = submitFn;
	}

	async init() {
		this.orders = await getAllOrders();
		for (const order of this.orders) {
			if (order.state === 'uebertragen') {
				// App wurde während einer laufenden Übertragung geschlossen -> als
				// Netzproblem behandeln, nicht stillschweigend als erfolgreich annehmen.
				order.state = 'wartend';
			}
			if (order.state === 'wartend') {
				this.scheduleRetry(order.id, 0);
			}
		}

		if (typeof window !== 'undefined') {
			window.addEventListener('online', () => this.retryAllWaiting());
			document.addEventListener('visibilitychange', () => {
				if (document.visibilityState === 'visible') this.retryAllWaiting();
			});
		}
	}

	async createOrder(
		tableId: string,
		tableLabel: string,
		lines: Omit<OrderLine, 'result'>[],
		waiterName: string | null = null
	) {
		const order: OutboxOrder = {
			id: newId(),
			tableId,
			tableLabel,
			waiterName,
			lines: lines.map((line) => ({ ...line, result: 'ausstehend' })),
			state: 'wartend',
			createdAt: Date.now(),
			attempts: 0
		};
		this.orders.push(order);
		telemetrie.bestellung('angelegt', order);
		await putOrder($state.snapshot(order));
		this.trySend(order.id);
		return order.id;
	}

	async trySend(orderId: string) {
		const order = this.orders.find((o) => o.id === orderId);
		if (!order || order.state !== 'wartend') return;

		order.state = 'uebertragen';
		await putOrder($state.snapshot(order));

		try {
			const result = await this.submitFn(order.id, $state.snapshot(order.lines), {
				context: {
					tableId: order.tableId,
					tableLabel: order.tableLabel,
					waiterName: order.waiterName ?? null
				}
			});
			for (const line of order.lines) {
				const match = result.lineResults.find((r) => r.lineId === line.lineId);
				if (match) line.result = match.result;
			}
			order.state = result.lineResults.some((r) => r.result === 'ausverkauft')
				? 'abgelehnt'
				: 'bestaetigt';
			order.lastError = undefined;
			telemetrie.bestellung(order.state === 'abgelehnt' ? 'abgelehnt' : 'bestaetigt', order);
			await putOrder($state.snapshot(order));

			if (order.state === 'bestaetigt') {
				setTimeout(() => this.remove(order.id), 2000);
			}
		} catch (err) {
			order.attempts += 1;
			order.lastError = friendlyError(err);
			if (err instanceof AuthRequiredError) {
				// Ohne gültiges Token scheitert jeder weitere Versuch genauso --
				// automatisch zu wiederholen verschwendet nichts, verwirrt aber.
				// Die Bestellung bleibt erhalten und geht nach der Neuanmeldung
				// von selbst raus (siehe `retryAuthRequired()`).
				order.state = 'auth_erforderlich';
				telemetrie.bestellung('anmeldung noetig', order);
				await putOrder($state.snapshot(order));
				return;
			}
			if (err instanceof PermanentSubmitError) {
				// Derselbe Request würde beim nächsten Versuch wieder genau denselben
				// 4xx bekommen -- Wiederholen ist sinnlos, siehe PermanentSubmitError.
				order.state = 'fehlgeschlagen';
				telemetrie.bestellung('endgueltig gescheitert', order);
				await putOrder($state.snapshot(order));
				return;
			}
			order.state = 'wartend';
			telemetrie.bestellung('versuch gescheitert', order);
			await putOrder($state.snapshot(order));
			this.scheduleRetry(order.id, order.attempts);
		}
	}

	/**
	 * Bedienung will es nach einem dauerhaften Fehlschlag (`fehlgeschlagen`)
	 * doch noch einmal versuchen -- z. B. weil die Ursache inzwischen behoben
	 * ist (Tisch neu angelegt, Speisekarte korrigiert). `trySend` selbst
	 * verlangt `state === 'wartend'`, deshalb hier explizit zurücksetzen statt
	 * nur erneut aufzurufen.
	 */
	async retryFailed(orderId: string) {
		const order = this.orders.find((o) => o.id === orderId);
		if (!order || order.state !== 'fehlgeschlagen') return;
		order.state = 'wartend';
		await putOrder($state.snapshot(order));
		this.trySend(orderId);
	}

	/** Kellner bestätigt eine `abgelehnt`-Bestellung ganz oder verwirft eine `fehlgeschlagen`e -> entfernen, kein Retry. */
	async dismiss(orderId: string) {
		await this.remove(orderId);
	}

	/**
	 * Kellner bestätigt genau eine ausverkaufte Position, nicht die ganze
	 * Bestellung — bei einer teilweise abgelehnten Bestellung (offline
	 * entstanden, ein Gericht inzwischen ausgegangen) sind die anderen
	 * Positionen bereits `gebucht` und brauchen keine Bestätigung. Bleibt nach
	 * dem Entfernen keine ausverkaufte Position mehr übrig, verschwindet die
	 * Bestellung ganz aus der Outbox — wie bei einer vollständig bestätigten.
	 */
	async dismissLine(orderId: string, lineId: string) {
		const order = this.orders.find((o) => o.id === orderId);
		if (!order) return;

		order.lines = order.lines.filter((l) => l.lineId !== lineId);
		if (order.lines.length === 0 || !order.lines.some((l) => l.result === 'ausverkauft')) {
			await this.remove(orderId);
		} else {
			await putOrder($state.snapshot(order));
		}
	}

	retryAllWaiting() {
		for (const order of this.orders) {
			if (order.state === 'wartend') this.trySend(order.id);
		}
	}

	/**
	 * Nach einer erfolgreichen Neuanmeldung: alles, was auf eine gültige
	 * Anmeldung gewartet hat, jetzt von selbst erneut versuchen. Ohne das
	 * müsste die Bedienung jede betroffene Bestellung einzeln antippen --
	 * ausgerechnet in dem Moment, in dem sie ohnehin schon aufgehalten wurde.
	 */
	retryAuthRequired() {
		for (const order of this.orders) {
			if (order.state === 'auth_erforderlich') {
				order.state = 'wartend';
				this.trySend(order.id);
			}
		}
	}

	private scheduleRetry(orderId: string, attempt: number) {
		const existing = this.retryTimers.get(orderId);
		if (existing) clearTimeout(existing);

		const delay = Math.min(BACKOFF_BASE_MS * 2 ** attempt, BACKOFF_MAX_MS);
		const timer = setTimeout(() => this.trySend(orderId), delay);
		this.retryTimers.set(orderId, timer);
	}

	private async remove(orderId: string) {
		const timer = this.retryTimers.get(orderId);
		if (timer) clearTimeout(timer);
		this.retryTimers.delete(orderId);
		this.orders = this.orders.filter((o) => o.id !== orderId);
		await deleteOrder(orderId);
	}
}

export const outbox = new Outbox();
