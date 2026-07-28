import { apiBase } from '../api';
import type { LineStatus, ServerLine, ServerOrder } from './orderStatus';

/**
 * Kein SSE (Ebene 4) noch nicht gebaut server-seitig — Consumer pollen
 * stattdessen in kurzen Abständen. Das ist explizit die im Architektur-
 * Dokument beschriebene SSE-Fallback-Strategie, hier als einzige
 * Implementierung bis der echte Kanal existiert, nicht als Behelfslösung
 * daneben.
 */
export const POLL_INTERVAL_MS = 4000;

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
