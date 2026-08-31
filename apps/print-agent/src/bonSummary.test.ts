import { describe, expect, it } from 'vitest';
import { parseBon, summarizeBon } from './bonSummary.js';

/**
 * Die Beispiele stammen aus einer echten Server-Antwort (`preview` aus
 * GET /print-instances/:id/next-jobs) -- nicht nachgebaut, sondern kopiert.
 */
const ARBEITSBON = [
	'         **TISCH 101**',
	'--------------------------------',
	'**Spezi 0,5l**',
	'3.00 EUR',
	'#897D · Christoph',
	'bestellt 09.08., 20:10',
	'gedruckt 10.08., 08:59',
	'--------------------------------',
	'     Danke für den Besuch!',
	'',
	'✂ - - - - - - - - - - - - - - -'
].join('\n');

describe('parseBon', () => {
	it('liest Tisch, Produkt, Kennung und Bedienung aus einem Arbeitsbon', () => {
		expect(parseBon(ARBEITSBON)).toEqual({
			ticket: 'TISCH 101',
			product: 'Spezi 0,5l',
			shortId: '897D',
			waiter: 'Christoph'
		});
	});

	it('kommt ohne Bedienung zurecht', () => {
		expect(parseBon(ARBEITSBON.replace(' · Christoph', '')).waiter).toBeNull();
		expect(parseBon(ARBEITSBON.replace(' · Christoph', '')).shortId).toBe('897D');
	});

	it('liefert für unbekanntes Layout lauter null statt zu werfen', () => {
		// Die Vorschau ist eine Anzeige für Menschen, kein Datenformat -- ein
		// geändertes Bon-Layout darf hier nichts kaputtmachen.
		expect(parseBon('irgendwas ohne alles')).toEqual({ ticket: null, product: null, shortId: null, waiter: null });
	});
});

describe('summarizeBon', () => {
	it('baut eine lesbare Protokollzeile', () => {
		expect(summarizeBon(ARBEITSBON, 'dbbb95fa-1234')).toBe('TISCH 101 · Spezi 0,5l · #897D · Christoph');
	});

	it('fällt auf die Job-Kennung zurück, wenn sich nichts auswerten lässt', () => {
		expect(summarizeBon('', 'dbbb95fa-1234-5678')).toBe('Job dbbb95fa');
	});
});
