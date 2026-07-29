import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectionStatus, STUCK_ORDER_WARNING_MS } from './connectionStatus.svelte';
import { outbox } from './outbox/outbox.svelte';
import type { OutboxOrder } from './outbox/types';

class FakeEventSource {
	onopen: (() => void) | null = null;
	onmessage: ((msg: { data: string }) => void) | null = null;
	onerror: (() => void) | null = null;
	closed = false;
	constructor(public url: string) {
		instances.push(this);
	}
	close() {
		this.closed = true;
	}
}
let instances: FakeEventSource[] = [];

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

	describe('SSE-basiertes Signal (unabhängig von navigator.onLine/Outbox)', () => {
		beforeEach(() => {
			instances = [];
			vi.stubGlobal('EventSource', FakeEventSource);
			connectionStatus.init();
		});

		afterEach(() => {
			vi.unstubAllGlobals();
		});

		it('meldet die Verbindung als getrennt, sobald die SSE-Verbindung fehlschlägt — auch ohne eine einzige gescheiterte Bestellung', () => {
			expect(connectionStatus.sseConnected).toBe(true);

			instances[0].onerror?.();

			expect(connectionStatus.sseConnected).toBe(false);
			expect(connectionStatus.sseDownAgeMs()).not.toBeNull();
			expect(outbox.orders).toHaveLength(0); // genau der Fall, den navigator.onLine/Outbox allein nicht abdecken
		});

		it('erkennt die Verbindung beim Wiederverbinden wieder als hergestellt', () => {
			instances[0].onerror?.();
			expect(connectionStatus.sseConnected).toBe(false);

			instances[0].onopen?.();
			expect(connectionStatus.sseConnected).toBe(true);
			expect(connectionStatus.sseDownAgeMs()).toBeNull();
		});

		it('löst die deutliche Warnung auch rein über eine lange SSE-Ausfallzeit aus, ohne hängende Bestellung', () => {
			const realNow = Date.now();
			instances[0].onerror?.();

			expect(connectionStatus.hasSevereWarning(STUCK_ORDER_WARNING_MS, realNow)).toBe(false);
			expect(
				connectionStatus.hasSevereWarning(STUCK_ORDER_WARNING_MS, realNow + STUCK_ORDER_WARNING_MS + 60_000)
			).toBe(true);
		});
	});
});
