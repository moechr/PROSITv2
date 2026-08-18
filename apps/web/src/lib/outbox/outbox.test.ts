import { describe, expect, it } from 'vitest';
import { AuthRequiredError, type SubmitOrderFn } from '../api';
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

	it('dismissLine entfernt bei zwei ausverkauften Positionen erst nur die eine bestätigte', async () => {
		// Direkt konstruiert statt über trySend/bestaetigt geroutet — sonst hängt
		// noch der 2s-Auto-remove-Timer aus dem ursprünglichen Erfolg nach und
		// entfernt die Bestellung unabhängig vom hier getesteten Verhalten.
		const box = new Outbox(withMockApi({ failRate: 0, soldOutRate: 0 }));
		const lineA = { lineId: crypto.randomUUID(), productId: 'p-1', name: 'Currywurst', price: 6.5, qty: 1, result: 'ausverkauft' as const };
		const lineB = { lineId: crypto.randomUUID(), productId: 'p-2', name: 'Schnitzel', price: 9.5, qty: 1, result: 'ausverkauft' as const };
		const orderId = crypto.randomUUID();
		box.orders.push({
			id: orderId,
			tableId: 't1',
			tableLabel: 'Tisch 1',
			waiterName: null,
			lines: [lineA, lineB],
			state: 'abgelehnt',
			createdAt: Date.now(),
			attempts: 0
		});

		await box.dismissLine(orderId, lineB.lineId);

		// Eine ausverkaufte Position steht noch aus -> Bestellung bleibt, nur ohne lineB.
		const after = box.orders.find((o) => o.id === orderId);
		expect(after).toBeDefined();
		expect(after?.lines).toHaveLength(1);
		expect(after?.lines[0].lineId).toBe(lineA.lineId);
	});

	it('dismissLine entfernt die ganze Bestellung, sobald keine ausverkaufte Position mehr übrig ist — auch wenn noch gebuchte Positionen dabei sind', async () => {
		// Gebuchte Positionen brauchen keine Bestätigung (sie sind serverseitig
		// längst gebucht, wie bei jeder vollständig bestätigten Bestellung) —
		// die Outbox-Anzeige hat für sie keinen weiteren Zweck mehr.
		const box = new Outbox(withMockApi({ failRate: 0, soldOutRate: 0 }));
		const booked = { lineId: crypto.randomUUID(), productId: 'p-1', name: 'Bier', price: 3.8, qty: 1, result: 'gebucht' as const };
		const soldOut = { lineId: crypto.randomUUID(), productId: 'p-2', name: 'Schnitzel', price: 9.5, qty: 1, result: 'ausverkauft' as const };
		const orderId = crypto.randomUUID();
		box.orders.push({
			id: orderId,
			tableId: 't1',
			tableLabel: 'Tisch 1',
			waiterName: null,
			lines: [booked, soldOut],
			state: 'abgelehnt',
			createdAt: Date.now(),
			attempts: 0
		});

		await box.dismissLine(orderId, soldOut.lineId);

		expect(box.orders.find((o) => o.id === orderId)).toBeUndefined();
	});

	it('dismissLine entfernt die ganze Bestellung, wenn keine ausverkaufte Position mehr übrig ist', async () => {
		const box = new Outbox(withMockApi({ failRate: 0, soldOutRate: 0 }));
		const onlyLine = { lineId: crypto.randomUUID(), productId: 'p-1', name: 'Bier', price: 3.8, qty: 1, result: 'ausverkauft' as const };
		const orderId = crypto.randomUUID();
		box.orders.push({
			id: orderId,
			tableId: 't1',
			tableLabel: 'Tisch 1',
			waiterName: null,
			lines: [onlyLine],
			state: 'abgelehnt',
			createdAt: Date.now(),
			attempts: 0
		});

		await box.dismissLine(orderId, onlyLine.lineId);

		expect(box.orders.find((o) => o.id === orderId)).toBeUndefined();
	});

	/**
	 * Trial-Branch "experiment/token-auth": eine Auth-Ablehnung ist etwas
	 * anderes als ein Netzfehler -- kein automatischer Retry (verschwendet
	 * nichts, verwirrt aber nur, solange die Anmeldung nicht erneuert wurde),
	 * aber auch kein "abgelehnt" wie bei ausverkauft (die Position IST
	 * korrekt, nur die Anmeldung fehlt).
	 */
	it('landet bei einer Auth-Ablehnung auf "auth_erforderlich" statt endlos zu retryen', async () => {
		const box = new Outbox(async () => {
			throw new AuthRequiredError();
		});
		const id = await box.createOrder('t1', 'Tisch 1', line());

		await waitFor(() => box.orders.find((o) => o.id === id)?.state === 'auth_erforderlich');

		// Bleibt so stehen -- kein Backoff-Timer läuft im Hintergrund weiter.
		await new Promise((r) => setTimeout(r, 200));
		expect(box.orders.find((o) => o.id === id)?.state).toBe('auth_erforderlich');
	});

	it('retryAuthRequired() versucht eine wartende Position nach einem erneuten Login erneut', async () => {
		let calls = 0;
		const box = new Outbox(async (orderId, lines) => {
			calls++;
			if (calls === 1) throw new AuthRequiredError();
			return mockSubmit(orderId, lines, { failRate: 0, soldOutRate: 0 });
		});
		const id = await box.createOrder('t1', 'Tisch 1', line());
		await waitFor(() => box.orders.find((o) => o.id === id)?.state === 'auth_erforderlich');

		box.retryAuthRequired();
		await waitFor(() => box.orders.find((o) => o.id === id)?.state === 'bestaetigt');
		expect(calls).toBe(2);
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
