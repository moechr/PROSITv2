/**
 * 'fehlgeschlagen' (Migration/Ebene 1, hands-on gemeldet 2026-08-19): der
 * Server hat die GANZE Bestellung dauerhaft abgelehnt (z. B. unbekannter
 * Tisch nach einem Datenreset, ungültige Daten) -- anders als 'abgelehnt'
 * (einzelne Position ausverkauft, Ersatz/ersatzlos möglich) gibt es hier
 * nichts Halb-Gebuchtes zu retten, nur die Wahl zwischen erneut versuchen
 * (falls sich die Ursache erledigt hat) und verwerfen. Wird NIE automatisch
 * wiederholt, siehe outbox.svelte.ts.
 */
export type OutboxState = 'entwurf' | 'wartend' | 'uebertragen' | 'bestaetigt' | 'abgelehnt' | 'fehlgeschlagen';

export type LineResult = 'ausstehend' | 'gebucht' | 'ausverkauft';

export interface OrderLine {
	lineId: string;
	productId: string;
	name: string;
	/** Tatsächlich berechneter Stückpreis (bereits inkl. etwaigem Preis-Override). */
	price: number;
	qty: number;
	/** Sonderwunsch für genau diese Position, z. B. "ohne Zwiebeln". */
	note?: string;
	/** Gewählte Zutaten eines zusammengestellten Getränks (Migration 0037) -- fehlt bei jedem normalen Produkt. */
	components?: { ingredientId: string; name: string; qty: number }[];
	result: LineResult;
}

export interface OutboxOrder {
	/** Idempotenz-Key: einmal beim Anlegen erzeugt, geht bei jedem Retry unverändert mit. */
	id: string;
	tableId: string;
	tableLabel: string;
	/** Wer die Bestellung aufgenommen hat (Audit-Trail, Ebene 3). */
	waiterName?: string | null;
	lines: OrderLine[];
	state: OutboxState;
	createdAt: number;
	attempts: number;
	lastError?: string;
}

export interface SubmitResult {
	orderId: string;
	lineResults: { lineId: string; result: LineResult }[];
}
