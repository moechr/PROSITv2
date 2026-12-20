import { beforeEach, describe, expect, it } from 'vitest';
import type { CartLine } from './cart';
import {
	entwurfBewerten,
	entwurfErstellen,
	entwurfLaeuft,
	entwuerfeLoeschen,
	FRISCH_MS,
	type Kontext
} from './warenkorbEntwurf';

/**
 * Befund zur Beschwerde "Artikel im Warenkorb, die ich nicht bestellt habe"
 * (Weihnachtsfeier 2026-12-19): liegengebliebene Entwürfe ohne Ablauf, ohne
 * Person, ohne Fest tauchten beim nächsten Öffnen desselben Tisches wieder
 * auf. Siehe warenkorbEntwurf.ts.
 */

const ZEILE: CartLine = { lineId: 'l1', productId: 'bier', name: 'Bier 0,5l', basePrice: 4, qty: 2 };
const JETZT = 1_800_000_000_000;
const K: Kontext = { person: 'staff-lukas', eventId: 'fest-1', jetzt: JETZT };

function roh(geaendertVor: number, ueber: Partial<Kontext> = {}) {
	return JSON.stringify(entwurfErstellen([ZEILE], { ...K, ...ueber, jetzt: JETZT - geaendertVor }));
}

describe('entwurfBewerten', () => {
	it('lädt einen frischen Entwurf derselben Person still wie bisher', () => {
		expect(entwurfBewerten(roh(60_000), K)).toEqual({ art: 'frisch', zeilen: [ZEILE] });
	});

	it('bietet einen älteren Entwurf nur an, statt ihn still zu laden', () => {
		const b = entwurfBewerten(roh(FRISCH_MS + 1), K);
		expect(b).toEqual({ art: 'alt', zeilen: [ZEILE], geaendertAm: JETZT - FRISCH_MS - 1 });
	});

	it('verwirft den Entwurf einer anderen Person', () => {
		expect(entwurfBewerten(roh(1000, { person: 'staff-lisa' }), K)).toEqual({ art: 'verwerfen' });
	});

	it('verwirft den Entwurf eines anderen Fests (Tisch-IDs überleben den Festwechsel)', () => {
		expect(entwurfBewerten(roh(1000, { eventId: 'fest-alt' }), K)).toEqual({ art: 'verwerfen' });
	});

	it('behält einen frischen Entwurf, solange das Fest noch unbekannt ist (Kaltstart offline)', () => {
		expect(entwurfBewerten(roh(1000), { ...K, eventId: null }).art).toBe('frisch');
	});

	it('verwirft das alte Format ohne Herkunft und kaputte Daten', () => {
		expect(entwurfBewerten(JSON.stringify([ZEILE]), K)).toEqual({ art: 'verwerfen' });
		expect(entwurfBewerten('{kaputt', K)).toEqual({ art: 'verwerfen' });
	});

	it('kennt keinen Entwurf, wenn nichts gespeichert ist', () => {
		expect(entwurfBewerten(null, K)).toEqual({ art: 'keiner' });
	});
});

describe('entwurfLaeuft (hält das automatische Update auf)', () => {
	it('nur ein frischer Entwurf mit Inhalt', () => {
		expect(entwurfLaeuft(roh(1000), JETZT)).toBe(true);
		expect(entwurfLaeuft(roh(FRISCH_MS + 1), JETZT)).toBe(false);
		expect(entwurfLaeuft(JSON.stringify([ZEILE]), JETZT)).toBe(false);
		expect(entwurfLaeuft(null, JETZT)).toBe(false);
	});
});

describe('entwuerfeLoeschen', () => {
	beforeEach(() => localStorage.clear());

	it('räumt alle Entwürfe weg und lässt den Rest in Ruhe', () => {
		localStorage.setItem('prosit-cart-draft-t1', roh(0));
		localStorage.setItem('prosit-cart-draft-t2', roh(0));
		localStorage.setItem('prosit-device-id', 'geraet-1');
		entwuerfeLoeschen();
		expect(localStorage.getItem('prosit-cart-draft-t1')).toBeNull();
		expect(localStorage.getItem('prosit-cart-draft-t2')).toBeNull();
		expect(localStorage.getItem('prosit-device-id')).toBe('geraet-1');
	});
});
