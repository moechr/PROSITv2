export type OutboxState = 'entwurf' | 'wartend' | 'uebertragen' | 'bestaetigt' | 'abgelehnt';

export type LineResult = 'ausstehend' | 'gebucht' | 'ausverkauft';

export interface OrderLine {
	lineId: string;
	productId: string;
	name: string;
	price: number;
	qty: number;
	result: LineResult;
}

export interface OutboxOrder {
	/** Idempotenz-Key: einmal beim Anlegen erzeugt, geht bei jedem Retry unverändert mit. */
	id: string;
	tableId: string;
	tableLabel: string;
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
