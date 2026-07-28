import type { OrderLine, SubmitResult } from './outbox/types';

/**
 * Basis-URL des Servers. Auf dem Handy im Festzelt-WLAN läuft das später über
 * dieselbe Domain wie das Frontend (Ebene 9 in docs/architecture.md); im
 * lokalen Dev-Setup zeigt es standardmäßig auf den Fastify-Dev-Server.
 */
export const apiBase: string = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3000';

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
		headers: { 'Content-Type': 'application/json' },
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

	if (!res.ok) {
		throw new Error(`Server hat die Bestellung abgelehnt (${res.status})`);
	}

	const data = (await res.json()) as { orderId: string; lines: { lineId: string; result: 'gebucht' | 'ausverkauft' }[] };
	return { orderId: data.orderId, lineResults: data.lines };
};
