export type OutboxState = 'entwurf' | 'wartend' | 'uebertragen' | 'bestaetigt' | 'abgelehnt';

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
