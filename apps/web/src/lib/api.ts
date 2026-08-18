import { authHeaders } from './auth';
import type { OrderLine, SubmitResult } from './outbox/types';

/**
 * Trial-Branch "experiment/token-auth" (hands-on gewünscht 2026-08-18):
 * `POST /orders` ist die einzige Route, die im Server ein Token verlangt
 * (siehe apps/server/src/auth/requireAuth.ts) -- markiert eine Antwort ohne
 * gültige Anmeldung als eigene Fehlerklasse, damit die Outbox sie NICHT wie
 * ein Netzproblem endlos erneut versucht (siehe outbox.svelte.ts).
 */
export class AuthRequiredError extends Error {
	constructor() {
		super('Anmeldung erforderlich oder abgelaufen -- bitte erneut anmelden.');
	}
}

/**
 * Basis-URL des Servers. Auf dem Handy im Festzelt-WLAN läuft das später über
 * dieselbe Domain wie das Frontend (Ebene 9 in docs/architecture.md); im
 * lokalen Dev-Setup zeigt es standardmäßig auf den Fastify-Dev-Server.
 *
 * Ohne gesetzte `VITE_API_BASE_URL` (der Normalfall in `.env`, siehe dortiger
 * Kommentar) NICHT hart "localhost" annehmen, sondern denselben Host wie die
 * Seite selbst gerade geladen wurde -- sonst laufen von einem Handy im WLAN
 * (Seite lädt korrekt über die LAN-IP des Rechners, z. B. 192.168.x.x:5183,
 * der Dev-Server läuft ja mit `--host`) alle API-/SSE-Aufrufe ins Leere:
 * "localhost" bedeutet für das Handy sich selbst, nicht den PC mit dem
 * Server (hands-on gemeldet, 2026-08-06: "Verbindung instabil" vom Handy
 * aus, obwohl die Seite selbst erreichbar war -- der Server läuft zwar
 * bereits mit `host: '0.0.0.0'`, erreichbar war er trotzdem nicht, weil gar
 * nicht erst dorthin gefragt wurde). Auf dem PC selbst (`localhost:5183`)
 * bleibt das Verhalten unverändert, `window.location.hostname` ist dort
 * ebenfalls `localhost`.
 */
function resolveApiBase(): string {
	const configured = import.meta.env.VITE_API_BASE_URL;
	if (configured) return configured;
	if (typeof window !== 'undefined') return `http://${window.location.hostname}:3000`;
	return 'http://localhost:3000';
}

export const apiBase: string = resolveApiBase();

export interface SubmitContext {
	tableId: string;
	tableLabel: string;
	waiterName: string | null;
}

export type SubmitOrderFn = (
	orderId: string,
	lines: OrderLine[],
	options?: { context?: SubmitContext }
) => Promise<SubmitResult>;

/**
 * Ebene 2: id/lines[].lineId sind bereits die vom Client erzeugten
 * Idempotenz-Keys, gehen 1:1 als Primary Keys in die Bestellung ein
 * (siehe apps/server/src/orders/bookOrder.ts) — hier nur noch weiterreichen,
 * nicht neu erzeugen.
 */
export const submitOrder: SubmitOrderFn = async (orderId, lines, options = {}) => {
	const context = options.context;
	const res = await fetch(`${apiBase}/orders`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', ...authHeaders() },
		body: JSON.stringify({
			id: orderId,
			tableId: context?.tableId,
			waiterName: context?.waiterName ?? null,
			lines: lines.map((line) => ({
				id: line.lineId,
				productId: line.productId,
				name: line.name,
				price: line.price,
				qty: line.qty,
				note: line.note ?? null
			}))
		})
	});

	if (res.status === 401 || res.status === 403) {
		throw new AuthRequiredError();
	}
	if (!res.ok) {
		throw new Error(`Server hat die Bestellung abgelehnt (${res.status})`);
	}

	const data = (await res.json()) as { orderId: string; lines: { lineId: string; result: 'gebucht' | 'ausverkauft' }[] };
	return { orderId: data.orderId, lineResults: data.lines };
};
