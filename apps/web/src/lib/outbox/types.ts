/**
 * `auth_erforderlich` (Trial-Branch "experiment/token-auth", hands-on
 * gewünscht 2026-08-18): eine Auth-Ablehnung (401/403) ist etwas anderes als
 * ein Netzproblem ("wartend") -- darf nicht endlos automatisch erneut
 * versucht werden (verschwendet nichts, verwirrt aber, wenn es nie klappt),
 * verwirft die Position aber auch nicht wie "abgelehnt" (ausverkauft). Siehe
 * outbox.svelte.ts, `trySend()`.
 */
export type OutboxState = 'entwurf' | 'wartend' | 'uebertragen' | 'bestaetigt' | 'abgelehnt' | 'auth_erforderlich';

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
