import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	appAuffrischen,
	eingabeLaeuft,
	festgefahrenesUpdateHeilen,
	starteUpdateWache,
	updateVersuchMerken
} from './appUpdate';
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

describe('Von selbst aktuell bleiben', () => {
	// Hands-on gewünscht (2026-08-14): "kann die app nicht bei verbindung mit
	// dem server selber abprüfen, ob eine neue version vorliegt und diese dann
	// laden?" -- die Knöpfe im Menü sind dafür ersatzlos entfallen.
	beforeEach(() => {
		localStorage.clear();
		sessionStorage.clear();
	});

	function wache(overrides: Partial<Parameters<typeof starteUpdateWache>[0]> = {}) {
		const pruefen = vi.fn();
		const anwenden = vi.fn();
		const hoerer = new Map<string, () => void>();
		let tick: (() => void) | null = null;
		const fertig = starteUpdateWache({
			pruefen,
			anwenden,
			fenster: { addEventListener: (typ: string, fn: EventListener) => hoerer.set(typ, fn as () => void) } as never,
			dokument: {
				addEventListener: (typ: string, fn: EventListener) => hoerer.set(typ, fn as () => void),
				visibilityState: 'visible'
			} as never,
			intervall: (fn: () => void) => (tick = fn),
			laeuftEingabe: () => false,
			...overrides
		});
		return { pruefen, anwenden, fertig, ausloesen: (typ: string) => hoerer.get(typ)?.(), tick: () => tick?.() };
	}

	it('prüft, sobald die Verbindung zurückkommt', () => {
		// Der eigentliche Wunsch: nicht auf den nächsten Zufall warten.
		const { pruefen, ausloesen } = wache();
		expect(pruefen).not.toHaveBeenCalled();
		ausloesen('online');
		expect(pruefen).toHaveBeenCalledTimes(1);
	});

	it('prüft auch beim Aufwachen und im Intervall', () => {
		const { pruefen, ausloesen, tick } = wache();
		ausloesen('visibilitychange');
		tick();
		expect(pruefen).toHaveBeenCalledTimes(2);
	});

	it('lädt sofort neu, wenn niemand mitten in einer Eingabe ist', () => {
		const { anwenden, fertig } = wache();
		fertig();
		expect(anwenden).toHaveBeenCalled();
	});

	it('lädt NICHT neu, während ein Warenkorb offen ist', () => {
		// Der Kern der Sache: ein Neustart mitten im Tippen wäre im Zelt
		// schlimmer als ein alter Stand -- der halb erfasste Warenkorb wäre weg.
		const { anwenden, fertig } = wache({ laeuftEingabe: () => true });
		fertig();
		expect(anwenden).not.toHaveBeenCalled();
	});

	it('holt das Neuladen beim nächsten Anlass nach, sobald der Warenkorb leer ist', () => {
		let tippt = true;
		const { anwenden, fertig, ausloesen } = wache({ laeuftEingabe: () => tippt });
		fertig();
		expect(anwenden).not.toHaveBeenCalled();

		tippt = false;
		ausloesen('online');
		expect(anwenden).toHaveBeenCalledTimes(1);
	});

	it('erkennt einen angefangenen Warenkorb, aber keinen leeren', () => {
		const entwurf = (zeilen: unknown[], geaendertAm = Date.now()) =>
			JSON.stringify({ v: 2, person: 'p', eventId: 'e', geaendertAm, zeilen });
		expect(eingabeLaeuft()).toBe(false);
		localStorage.setItem('prosit-cart-draft-tisch-7', entwurf([]));
		expect(eingabeLaeuft()).toBe(false);
		localStorage.setItem('prosit-cart-draft-tisch-7', entwurf([{ lineId: 'l1', qty: 1 }]));
		expect(eingabeLaeuft()).toBe(true);
	});

	it('lässt sich von einem liegengebliebenen alten Entwurf nicht aufhalten', () => {
		// Befund Weihnachtsfeier 2026-12-19: ein vergessener Warenkorb blockierte
		// sonst jedes automatische Update. Ebenso das alte Format ohne Zeitstempel.
		const vorZweiStunden = Date.now() - 2 * 60 * 60_000;
		localStorage.setItem(
			'prosit-cart-draft-tisch-7',
			JSON.stringify({ v: 2, person: 'p', eventId: 'e', geaendertAm: vorZweiStunden, zeilen: [{ lineId: 'l1' }] })
		);
		expect(eingabeLaeuft()).toBe(false);
		localStorage.setItem('prosit-cart-draft-tisch-8', JSON.stringify([{ lineId: 'l1', qty: 1 }]));
		expect(eingabeLaeuft()).toBe(false);
	});
});

describe('Festgefahrenes Update heilen', () => {
	beforeEach(() => sessionStorage.clear());

	it('tut nichts ohne vorherigen Versuch', async () => {
		const hart = vi.fn();
		expect(await festgefahrenesUpdateHeilen(hart, 'B')).toBe(false);
		expect(hart).not.toHaveBeenCalled();
	});

	it('räumt den Merker weg, wenn der neue Stand angekommen ist', async () => {
		updateVersuchMerken('A');
		const hart = vi.fn();
		expect(await festgefahrenesUpdateHeilen(hart, 'B')).toBe(false);
		expect(hart).not.toHaveBeenCalled();
		expect(sessionStorage.getItem('prosit-update-versuch')).toBeNull();
	});

	it('frischt hart auf, wenn nach dem Versuch derselbe Stand läuft', async () => {
		// Genau der Fall, für den es vorher einen Knopf brauchte: der Service
		// Worker hat den alten Stand weitergereicht.
		updateVersuchMerken('A');
		const hart = vi.fn().mockResolvedValue(undefined);
		expect(await festgefahrenesUpdateHeilen(hart, 'A')).toBe(true);
		expect(hart).toHaveBeenCalledTimes(1);
	});

	it('frischt kein zweites Mal hart auf -- sonst lädt das Gerät endlos neu', async () => {
		// Liefert der Server wirklich noch den alten Build, läge die Ursache
		// nicht am Gerät. Eine Schleife machte es unbenutzbar.
		updateVersuchMerken('A');
		const hart = vi.fn().mockResolvedValue(undefined);
		await festgefahrenesUpdateHeilen(hart, 'A');
		updateVersuchMerken('A');
		expect(await festgefahrenesUpdateHeilen(hart, 'A')).toBe(false);
		expect(hart).toHaveBeenCalledTimes(1);
	});
});
