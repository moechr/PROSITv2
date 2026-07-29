import { apiBase } from '../api';
import type { LineStatus, ServerLine, ServerOrder } from './orderStatus';

/**
 * SSE (Ebene 4) treibt jetzt die eigentliche Aktualisierung (siehe
 * `$lib/sse.ts` + die "orders"-Events aus `apps/server/src/events/bus.ts`) —
 * dieses Intervall ist nur noch das dokumentierte Fallback-Netz, falls SSE
 * dauerhaft nicht zustande kommt (Proxy blockt EventSource, alter Browser,
 * o.ä.). Bewusst deutlich langsamer als die frühere alleinige Polling-
 * Implementierung (vormals 4s), weil es im Normalfall nie greift.
 */
export const POLL_INTERVAL_MS = 25000;

/** Schmalere Sicht auf eine Bestellung für Stationsansichten — ohne die Zeilenliste, die dort ungenutzt wäre. */
export interface StationOrderRef {
	id: string;
	tableId: string;
	tableLabel: string;
	waiterName: string | null;
	createdAt: number;
}

export interface StationLine {
	line: ServerLine;
	order: StationOrderRef;
}

export async function fetchTableOrders(tableId: string): Promise<ServerOrder[]> {
	const res = await fetch(`${apiBase}/tables/${tableId}/orders`);
	if (!res.ok) throw new Error(`Bestellstatus konnte nicht geladen werden (${res.status})`);
	return res.json();
}

/** Server-gestützte Bestellhistorie einer Bedienung (Freitext-Name) — für "Meine Bestellungen", übersteht Reload/Geräte-/App-Wechsel. */
export async function fetchWaiterOrders(waiterName: string): Promise<ServerOrder[]> {
	const res = await fetch(`${apiBase}/waiters/${encodeURIComponent(waiterName)}/orders`);
	if (!res.ok) throw new Error(`Bestellhistorie konnte nicht geladen werden (${res.status})`);
	return res.json();
}

export async function fetchStationLines(stationId: string): Promise<StationLine[]> {
	const res = await fetch(`${apiBase}/stations/${stationId}/open-lines`);
	if (!res.ok) throw new Error(`Stationsdaten konnten nicht geladen werden (${res.status})`);
	return res.json();
}

export async function setLineStatus(lineId: string, status: LineStatus): Promise<void> {
	const res = await fetch(`${apiBase}/order-lines/${lineId}`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ status })
	});
	if (!res.ok) throw new Error(`Status konnte nicht gesetzt werden (${res.status})`);
}

/**
 * Bleibt immer möglich, auch nach der Freigabe an die Station (Ebene 1) —
 * gibt bei Bedarf serverseitig den Bestand zurück (apps/server/src/orders/cancelLine.ts).
 */
export async function cancelLine(lineId: string): Promise<void> {
	const res = await fetch(`${apiBase}/order-lines/${lineId}/cancel`, { method: 'POST' });
	if (!res.ok) throw new Error(`Stornieren fehlgeschlagen (${res.status})`);
}
