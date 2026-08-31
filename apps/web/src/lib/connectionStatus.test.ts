import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectionStatus, INSTABIL_BANNER_MS, STUCK_ORDER_WARNING_MS } from './connectionStatus.svelte';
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

	/**
	 * Bewusst VOR dem SSE-Block: `connectionStatus` ist ein Modul-Singleton
	 * und `subscribeToEvents` hält seine Verbindung ebenfalls modulweit
	 * (`if (!source) connect()`), `init()` setzt `sseConnected` nicht zurück.
	 * Ein "alles in Ordnung"-Test kann deshalb nur dort stehen, wo noch
	 * niemand eine Störung ausgelöst hat -- sonst hinge er an der Reihenfolge.
	 */
	it('meldet ok, solange nichts hängt und die Verbindung steht', () => {
		expect(connectionStatus.stufe()).toBe('ok');
		expect(connectionStatus.bannerFaellig()).toBe(false);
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

		/**
		 * Gestaffelte Anzeige (hands-on gewünscht, 2026-08-29/30): Ein kurzer
		 * Aussetzer soll NUR den Ampelpunkt orange färben; der Streifen -- der
		 * Platz beansprucht und im Startbildschirm-Modus die Bedienleiste aus
		 * dem Bild schob -- kommt erst, wenn die Störung anhält.
		 */
		describe('gestaffelte Anzeige', () => {
			it('ist bei kurzem Aussetzer instabil, zeigt aber noch keinen Streifen', () => {
				const jetzt = Date.now();
				instances[0].onerror?.();

				expect(connectionStatus.stufe(jetzt)).toBe('instabil');
				expect(connectionStatus.bannerFaellig(jetzt)).toBe(false);
			});

			it('zeigt den Streifen, sobald dieselbe Störung lange genug anhält', () => {
				const jetzt = Date.now();
				instances[0].onerror?.();

				expect(connectionStatus.bannerFaellig(jetzt + INSTABIL_BANNER_MS - 1_000)).toBe(false);
				expect(connectionStatus.bannerFaellig(jetzt + INSTABIL_BANNER_MS + 1_000)).toBe(true);
			});

			it('behandelt echtes Offline sofort als gestört, ohne Wartezeit', () => {
				connectionStatus.online = false;
				try {
					expect(connectionStatus.stufe()).toBe('gestoert');
					expect(connectionStatus.bannerFaellig()).toBe(true);
				} finally {
					connectionStatus.online = true;
				}
			});

			it('färbt den Punkt auch bei einem gescheiterten Sendeversuch orange, ohne Streifen', () => {
				const wartend = fakeOrder('wartend', 5_000);
				wartend.attempts = 2;
				outbox.orders = [wartend];

				expect(connectionStatus.stufe()).toBe('instabil');
				expect(connectionStatus.bannerFaellig()).toBe(false);
			});

		});
	});
});
