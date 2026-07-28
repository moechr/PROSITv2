/**
 * Status einer einzelnen Bestellposition, wie ihn der Server führt.
 *
 * Bewusst auf Positionsebene, nicht pro Bestellung: Ein Tisch bestellt Bier und
 * Schnitzel gleichzeitig, das Bier steht nach zwei Minuten, das Schnitzel nach
 * zwanzig. Eine Bedienung, die einem wartenden Gast Auskunft geben soll, braucht
 * genau diese Auflösung.
 */
export type LineStatus = 'offen' | 'in_arbeit' | 'fertig' | 'serviert';

export interface ServerLine {
	lineId: string;
	productId: string;
	name: string;
	qty: number;
	price: number;
	note?: string;
	stationId: string;
	status: LineStatus;
	/** Zeitpunkte für Wartezeit-Anzeige und Audit-Trail (Ebene 3). */
	orderedAt: number;
	startedAt?: number;
	finishedAt?: number;
	servedAt?: number;
}

export interface ServerOrder {
	id: string;
	tableId: string;
	tableLabel: string;
	waiterName: string | null;
	createdAt: number;
	lines: ServerLine[];
}

export const statusLabel: Record<LineStatus, string> = {
	offen: 'in der Warteschlange',
	in_arbeit: 'wird zubereitet',
	fertig: 'fertig – bitte abholen',
	serviert: 'serviert'
};

export const statusVariant: Record<LineStatus, 'ok' | 'warn' | 'crit'> = {
	offen: 'warn',
	in_arbeit: 'warn',
	fertig: 'ok',
	serviert: 'ok'
};

/** Sortierreihenfolge für "was ist am dringendsten" — offen vor fertig. */
const statusRank: Record<LineStatus, number> = {
	offen: 0,
	in_arbeit: 1,
	fertig: 2,
	serviert: 3
};

export function compareByUrgency(a: ServerLine, b: ServerLine): number {
	const byStatus = statusRank[a.status] - statusRank[b.status];
	return byStatus !== 0 ? byStatus : a.orderedAt - b.orderedAt;
}

export function isOpen(line: ServerLine): boolean {
	return line.status === 'offen' || line.status === 'in_arbeit';
}

export function waitMinutes(line: ServerLine, now = Date.now()): number {
	const until = line.finishedAt ?? now;
	return Math.max(0, Math.round((until - line.orderedAt) / 60000));
}

/**
 * Gesamtstatus einer Bestellung für die Kurzanzeige: der "schwächste" Status
 * aller Positionen. Alles fertig heißt fertig, sonst zählt die langsamste Position.
 */
export function overallStatus(lines: ServerLine[]): LineStatus {
	if (lines.length === 0) return 'serviert';
	return lines.reduce<LineStatus>(
		(worst, line) => (statusRank[line.status] < statusRank[worst] ? line.status : worst),
		'serviert'
	);
}
