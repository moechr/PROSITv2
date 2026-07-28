import { browser } from '$app/environment';
import { productById } from '$lib/data/mock';
import { compareByUrgency, isOpen, type LineStatus, type ServerLine, type ServerOrder } from './orderStatus';

/**
 * Platzhalter für den echten Server (apps/server) samt SSE-Kanal.
 *
 * Hält den Bestellstatus, den in der Zielarchitektur der Server führt und per
 * SSE an alle Geräte pusht (Ebene 3/4). Solange es den Server nicht gibt, liegt
 * dieser Zustand im Browser:
 *
 * - `localStorage` sorgt dafür, dass ein Seitenneuladen den Küchenstand nicht wegwirft.
 * - `BroadcastChannel` hält mehrere Tabs **desselben Geräts** synchron, sodass sich
 *   Stations- und Bedienansicht nebeneinander ausprobieren lassen.
 *
 * Was das bewusst NICHT kann: Synchronisation über mehrere Geräte hinweg. Dafür
 * braucht es den echten Server — genau die Lücke, die dieser Baustein später füllt.
 */

const STORAGE_KEY = 'prosit-mock-server-orders';
const CHANNEL_NAME = 'prosit-mock-server';

class MockServer {
	orders = $state<ServerOrder[]>([]);
	private channel: BroadcastChannel | null = null;
	private initialized = false;

	init() {
		if (!browser || this.initialized) return;
		this.initialized = true;

		this.load();

		if (typeof BroadcastChannel !== 'undefined') {
			this.channel = new BroadcastChannel(CHANNEL_NAME);
			this.channel.onmessage = () => this.load();
		}

		// Fallback für Browser ohne BroadcastChannel: storage-Event zwischen Tabs.
		window.addEventListener('storage', (event) => {
			if (event.key === STORAGE_KEY) this.load();
		});
	}

	private load() {
		try {
			const raw = localStorage.getItem(STORAGE_KEY);
			this.orders = raw ? (JSON.parse(raw) as ServerOrder[]) : [];
		} catch {
			this.orders = [];
		}
	}

	private persist() {
		if (!browser) return;
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify($state.snapshot(this.orders)));
			this.channel?.postMessage('changed');
		} catch {
			// Speicher voll oder gesperrt — der Zustand bleibt wenigstens im Tab erhalten.
		}
	}

	/** Wird aufgerufen, sobald der (Mock-)Server eine Bestellung angenommen hat. */
	acceptOrder(order: {
		id: string;
		tableId: string;
		tableLabel: string;
		waiterName: string | null;
		lines: { lineId: string; productId: string; name: string; qty: number; price: number; note?: string }[];
	}) {
		if (this.orders.some((o) => o.id === order.id)) return; // idempotent

		const now = Date.now();
		const serverOrder: ServerOrder = {
			id: order.id,
			tableId: order.tableId,
			tableLabel: order.tableLabel,
			waiterName: order.waiterName,
			createdAt: now,
			lines: order.lines.map((line) => ({
				...line,
				stationId: productById(line.productId)?.stationId ?? 'kueche',
				status: 'offen' as LineStatus,
				orderedAt: now
			}))
		};

		this.orders = [...this.orders, serverOrder];
		this.persist();
	}

	setLineStatus(lineId: string, status: LineStatus) {
		const now = Date.now();
		this.orders = this.orders.map((order) => ({
			...order,
			lines: order.lines.map((line) => {
				if (line.lineId !== lineId) return line;
				const updated: ServerLine = { ...line, status };
				if (status === 'in_arbeit') updated.startedAt = now;
				if (status === 'fertig') updated.finishedAt = now;
				if (status === 'serviert') updated.servedAt = now;
				// Rückgängig: spätere Zeitstempel wieder entfernen, damit die
				// Wartezeit-Anzeige nicht auf einem alten Wert einfriert.
				if (status === 'offen') {
					delete updated.startedAt;
					delete updated.finishedAt;
					delete updated.servedAt;
				}
				if (status === 'in_arbeit') {
					delete updated.finishedAt;
					delete updated.servedAt;
				}
				if (status === 'fertig') delete updated.servedAt;
				return updated;
			})
		}));
		this.persist();
	}

	ordersForTable(tableId: string): ServerOrder[] {
		return this.orders
			.filter((o) => o.tableId === tableId)
			.sort((a, b) => b.createdAt - a.createdAt);
	}

	/** Offene Positionen einer Station, dringendste zuerst. */
	openLinesForStation(stationId: string): { order: ServerOrder; line: ServerLine }[] {
		const result: { order: ServerOrder; line: ServerLine }[] = [];
		for (const order of this.orders) {
			for (const line of order.lines) {
				if (line.stationId === stationId && isOpen(line)) result.push({ order, line });
			}
		}
		return result.sort((a, b) => compareByUrgency(a.line, b.line));
	}

	/** Zuletzt fertiggestellte Positionen einer Station (für Nachdruck/Rückgängig). */
	recentlyFinishedForStation(stationId: string, limit = 8): { order: ServerOrder; line: ServerLine }[] {
		const result: { order: ServerOrder; line: ServerLine }[] = [];
		for (const order of this.orders) {
			for (const line of order.lines) {
				if (line.stationId === stationId && line.status === 'fertig') result.push({ order, line });
			}
		}
		return result.sort((a, b) => (b.line.finishedAt ?? 0) - (a.line.finishedAt ?? 0)).slice(0, limit);
	}

	/** Für die Demo: alles zurücksetzen. */
	reset() {
		this.orders = [];
		this.persist();
	}
}

export const mockServer = new MockServer();
