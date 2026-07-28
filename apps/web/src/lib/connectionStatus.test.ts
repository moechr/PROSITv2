import { afterEach, describe, expect, it } from 'vitest';
import { connectionStatus, STUCK_ORDER_WARNING_MS } from './connectionStatus.svelte';
import { outbox } from './outbox/outbox.svelte';
import type { OutboxOrder } from './outbox/types';

function fakeOrder(state: OutboxOrder['state'], ageMs: number): OutboxOrder {
	return {
		id: `o-${Math.random()}`,
		tableId: 't1',
		tableLabel: 'Tisch 1',
		lines: [],
		state,
		createdAt: Date.now() - ageMs,
		attempts: 0
	};
}

describe('connectionStatus', () => {
	afterEach(() => {
		outbox.orders = [];
	});

	it('meldet keine hängende Bestellung ohne wartende Einträge', () => {
		outbox.orders = [fakeOrder('bestaetigt', 20 * 60_000)];
		expect(connectionStatus.oldestStuckOrderAgeMs()).toBeNull();
		expect(connectionStatus.hasSevereWarning()).toBe(false);
	});

	it('meldet das Alter der ältesten wartenden Bestellung', () => {
		outbox.orders = [fakeOrder('wartend', 3 * 60_000), fakeOrder('wartend', 12 * 60_000)];
		const age = connectionStatus.oldestStuckOrderAgeMs()!;
		expect(age).toBeGreaterThanOrEqual(12 * 60_000 - 100);
	});

	it('löst die deutliche Warnung erst ab dem Schwellwert aus, nicht früher', () => {
		outbox.orders = [fakeOrder('wartend', STUCK_ORDER_WARNING_MS - 60_000)];
		expect(connectionStatus.hasSevereWarning()).toBe(false);

		outbox.orders = [fakeOrder('wartend', STUCK_ORDER_WARNING_MS + 60_000)];
		expect(connectionStatus.hasSevereWarning()).toBe(true);
	});
});
