import { describe, expect, it } from 'vitest';
import type { SubmitOrderFn } from '../api';
import { submitOrder as mockSubmit, type MockApiOptions } from './mockApi';
import { Outbox } from './outbox.svelte';

async function waitFor(condition: () => boolean, timeoutMs = 4000) {
	const start = Date.now();
	while (!condition()) {
		if (Date.now() - start > timeoutMs) throw new Error('waitFor: Timeout');
		await new Promise((r) => setTimeout(r, 20));
	}
}

/** Bindet failRate/soldOutRate fest, damit die Outbox-Tests deterministisch bleiben. */
function withMockApi(options: MockApiOptions): SubmitOrderFn {
	return (orderId, lines) => mockSubmit(orderId, lines, options);
}

const line = () => [{ lineId: crypto.randomUUID(), productId: 'p-1', name: 'Bier', price: 3.8, qty: 1 }];

describe('Outbox-Zustandsautomat', () => {
	it('wird bei Erfolg bestaetigt', async () => {
		const box = new Outbox(withMockApi({ failRate: 0, soldOutRate: 0 }));
		const id = await box.createOrder('t1', 'Tisch 1', line());

		await waitFor(() => box.orders.find((o) => o.id === id)?.state === 'bestaetigt');
		const order = box.orders.find((o) => o.id === id);
		expect(order?.state).toBe('bestaetigt');
		expect(order?.lines[0].result).toBe('gebucht');
	});

	it('wird bei ausverkauft abgelehnt und NICHT automatisch wiederholt', async () => {
		const box = new Outbox(withMockApi({ failRate: 0, soldOutRate: 1 }));
		const id = await box.createOrder('t1', 'Tisch 1', line());

		await waitFor(() => box.orders.find((o) => o.id === id)?.state === 'abgelehnt');
		const order = box.orders.find((o) => o.id === id);
		expect(order?.state).toBe('abgelehnt');
		expect(order?.lines[0].result).toBe('ausverkauft');

		// bleibt abgelehnt, kein automatischer Retry
		await new Promise((r) => setTimeout(r, 200));
		expect(box.orders.find((o) => o.id === id)?.state).toBe('abgelehnt');
	});

	it('bleibt bei Netzfehler wartend und erhöht die Versuche', async () => {
		const box = new Outbox(withMockApi({ failRate: 1, soldOutRate: 0 }));
		const id = await box.createOrder('t1', 'Tisch 1', line());

		await waitFor(() => (box.orders.find((o) => o.id === id)?.attempts ?? 0) >= 1);
		const order = box.orders.find((o) => o.id === id);
		expect(order?.state).toBe('wartend');
		expect(order?.attempts).toBeGreaterThanOrEqual(1);
		expect(order?.lastError).toBeDefined();
	});

	it('dismiss entfernt eine abgelehnte Position endgültig', async () => {
		const box = new Outbox(withMockApi({ failRate: 0, soldOutRate: 1 }));
		const id = await box.createOrder('t1', 'Tisch 1', line());
		await waitFor(() => box.orders.find((o) => o.id === id)?.state === 'abgelehnt');

		await box.dismiss(id);
		expect(box.orders.find((o) => o.id === id)).toBeUndefined();
	});

	it('ein wiederholter Idempotenz-Key liefert dasselbe Ergebnis statt neu zu buchen', async () => {
		const box = new Outbox(withMockApi({ failRate: 0, soldOutRate: 0 }));
		const id = await box.createOrder('t1', 'Tisch 1', line());
		await waitFor(() => box.orders.find((o) => o.id === id)?.state === 'bestaetigt');

		// Erneuter Versuch mit derselben ID (simuliert Retry nach verlorener Antwort)
		const order = box.orders.find((o) => o.id === id)!;
		order.state = 'wartend';
		await box.trySend(id);

		expect(box.orders.find((o) => o.id === id)?.state).toBe('bestaetigt');
	});
});
