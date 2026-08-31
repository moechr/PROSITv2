import { describe, expect, it } from 'vitest';
import { sanitizeForPrinter } from './escposText.js';

/**
 * Deckt die Zeichen-Umwandlung ab (hands-on gefragt, 2026-08-10: "wäre es
 * denkbar, dass du umlaute und andere kritische zeichen direkt umwandelst?
 * damit es auch am drucker kein problem ist?").
 */
const ascii = { asciiOnly: true };
const cp1252 = { asciiOnly: false };

describe('sanitizeForPrinter mit asciiOnly', () => {
	it('schreibt deutsche Umlaute und ß um', () => {
		expect(sanitizeForPrinter('Grüße aus München', ascii)).toBe('Gruesse aus Muenchen');
		expect(sanitizeForPrinter('ÄÖÜ äöü ß', ascii)).toBe('AeOeUe aeoeue ss');
	});

	it('schreibt Akzente aus Speisekarten um', () => {
		expect(sanitizeForPrinter('Crème brûlée, Jalapeño', ascii)).toBe('Creme brulee, Jalapeno');
	});

	it('lässt reines ASCII unverändert', () => {
		expect(sanitizeForPrinter('Bier 0,5l -- 4.00 EUR', ascii)).toBe('Bier 0,5l -- 4.00 EUR');
	});
});

describe('sanitizeForPrinter ohne asciiOnly', () => {
	it('behält Umlaute, weil WPC1252 sie darstellen kann', () => {
		expect(sanitizeForPrinter('Grüße', cp1252)).toBe('Grüße');
	});
});

describe('immer ersetzt, unabhängig von der Einstellung', () => {
	it('typografische Zeichen, die es in keiner Zeichentabelle gibt', () => {
		for (const options of [ascii, cp1252]) {
			expect(sanitizeForPrinter('„Pommes“ – lecker…', options)).toBe('"Pommes" - lecker...');
			expect(sanitizeForPrinter('Gruß’s', options)).toContain("'");
		}
	});

	it('Emoji werden nicht zu Zufallsbytes', () => {
		// Als latin1 kodiert würde daraus sonst Müll, den der Drucker als
		// Steuerzeichen lesen kann.
		const out = sanitizeForPrinter('Pommes 🍟 heiß', cp1252);
		expect(out).not.toContain('🍟');
		expect(out).toBe('Pommes ? heiß');
	});

	it('zerlegt ein Emoji nicht in zwei halbe Zeichen', () => {
		// Über Codepunkte iterieren, nicht über UTF-16-Einheiten -- sonst
		// stünden hier zwei Fragezeichen.
		expect(sanitizeForPrinter('🍟', cp1252)).toBe('?');
	});

	it('macht aus dem Euro-Zeichen EUR', () => {
		// In WPC1252 zwar vorhanden (0x80), aber nicht jedes Gerät zeigt es.
		expect(sanitizeForPrinter('4,00 €', cp1252)).toBe('4,00 EUR');
	});

	it('behält Zeilenumbrüche', () => {
		expect(sanitizeForPrinter('a\nb', ascii)).toBe('a\nb');
	});

	it('ersetzt Unbekanntes sichtbar statt es zu verschlucken', () => {
		// Sichtbar falsch ist besser als unsichtbar weg -- so fällt beim
		// Korrekturlesen auf, dass etwas nicht druckbar war.
		expect(sanitizeForPrinter('Тест', ascii)).toBe('????');
	});
});

describe('eigene Trennzeichen des Bons', () => {
	it('macht aus dem Mittelpunkt einen Bindestrich statt eines Fragezeichens', () => {
		// renderTicket.ts setzt "#A3F2 · Christoph" zusammen -- ohne eigene Regel
		// stünde ausgerechnet auf unserem eigenen Bon ein Fehlerzeichen.
		expect(sanitizeForPrinter('#A3F2 · Christoph', ascii)).toBe('#A3F2 - Christoph');
		expect(sanitizeForPrinter('#A3F2 · Christoph', cp1252)).toBe('#A3F2 - Christoph');
	});
});
