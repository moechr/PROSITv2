import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appAuffrischen, offeneBestellungen } from './appUpdate';
import { outbox } from './outbox/outbox.svelte';
import type { OutboxOrder } from './outbox/types';

/**
 * Deckt das Auffrischen ab (hands-on gemeldet, 2026-08-13: "die app ist nun
 * so super persistent, dass ich diese komplett schließen und öffnen musste").
 *
 * Der heikle Teil ist nicht das Wegräumen, sondern **was stehen bleibt**: die
 * Outbox mit noch nicht zugestellten Bestellungen, die Anmeldung und die
 * Geräte-Kennung. Ein `localStorage.clear()` wäre schnell geschrieben und
 * würde im Zelt echte Bestellungen vernichten.
 */

function bestellung(state: OutboxOrder['state']): OutboxOrder {
	return {
		id: crypto.randomUUID(),
		tableId: 't1',
		tableLabel: 'Tisch 1',
		lines: [{ lineId: 'l1', productId: 'p1', name: 'Bier', price: 4, qty: 1, result: 'ausstehend' }],
		state,
		createdAt: Date.now(),
		attempts: 0
	};
}

describe('App auffrischen', () => {
	beforeEach(() => {
		localStorage.clear();
		outbox.orders = [];
		vi.stubGlobal('caches', {
			keys: vi.fn().mockResolvedValue(['workbox-precache-v2', 'pages']),
			delete: vi.fn().mockResolvedValue(true)
		});
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistrations: vi.fn().mockResolvedValue([{ unregister: vi.fn().mockResolvedValue(true) }]) }
		});
	});

	it('verwirft die Zwischenspeicher vom Server', async () => {
		localStorage.setItem('prosit-catalog-cache', '{"products":[]}');
		localStorage.setItem('prosit-staff-cache', '[]');

		await appAuffrischen(() => {});

		expect(localStorage.getItem('prosit-catalog-cache')).toBeNull();
		expect(localStorage.getItem('prosit-staff-cache')).toBeNull();
	});

	it('lässt Anmeldung, Geräte-Kennung, Warenkorb-Entwurf und Rückgabe-Merkzettel in Ruhe', () => {
		// Das ist der eigentliche Grund für die gezielte Liste statt
		// localStorage.clear(): hier hängt Arbeit dran, keine Serverkopie.
		localStorage.setItem('prosit-device-id', 'geraet-1');
		localStorage.setItem('prosit-cart-draft-t1', '[{"lineId":"l1"}]');
		localStorage.setItem('prosit-refunds-done', '["l9"]');

		return appAuffrischen(() => {}).then(() => {
			expect(localStorage.getItem('prosit-device-id')).toBe('geraet-1');
			expect(localStorage.getItem('prosit-cart-draft-t1')).toBe('[{"lineId":"l1"}]');
			expect(localStorage.getItem('prosit-refunds-done')).toBe('["l9"]');
		});
	});

	it('leert die Caches des Service Workers und meldet ihn ab', async () => {
		await appAuffrischen(() => {});

		expect(caches.delete).toHaveBeenCalledWith('workbox-precache-v2');
		expect(caches.delete).toHaveBeenCalledWith('pages');
		expect(navigator.serviceWorker.getRegistrations).toHaveBeenCalled();
	});

	it('lädt erst NACH dem Aufräumen neu', async () => {
		// Andersherum zöge das Neuladen den alten Stand sofort wieder in den
		// Cache -- das Auffrischen wäre wirkungslos.
		const reihenfolge: string[] = [];
		vi.mocked(caches.delete).mockImplementation(async () => {
			reihenfolge.push('cache geleert');
			return true;
		});

		await appAuffrischen(() => reihenfolge.push('neu geladen'));

		expect(reihenfolge.at(-1)).toBe('neu geladen');
		expect(reihenfolge).toContain('cache geleert');
	});

	it('zählt noch nicht zugestellte Bestellungen -- die Grundlage für die Warnung davor', () => {
		outbox.orders = [bestellung('wartend'), bestellung('bestaetigt'), bestellung('abgelehnt')];
		expect(offeneBestellungen()).toBe(2);
	});

	it('scheitert nicht, wenn es weder Caches noch Service Worker gibt', async () => {
		vi.stubGlobal('caches', undefined);
		vi.stubGlobal('navigator', { ...navigator, serviceWorker: undefined });
		const neuLaden = vi.fn();

		await appAuffrischen(neuLaden);

		// Im Dev-Server oder unsicheren Kontext bleibt das Neuladen übrig --
		// und genau das muss trotzdem passieren.
		expect(neuLaden).toHaveBeenCalled();
	});
});
