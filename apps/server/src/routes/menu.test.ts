import { describe, expect, it } from 'vitest';
import { effectiveStock } from './menu.js';

/**
 * Deckt einen hands-on gemeldeten Punkt ab (2026-08-12): "Schnitzel mit
 * Pommes hat Bestand 12, obwohl es ein Gericht mit Zutaten ist".
 *
 * Ein Produkt mit Zutaten hat keinen eigenen Bestand -- gebucht und
 * zurückgebucht wird über die Blatt-Zutaten. Ein Zahlenwert an so einem
 * Gericht wird nie gelesen und täuscht eine Absicherung vor, die es nicht
 * gibt. Deshalb schon beim Speichern verwerfen, nicht erst in der Anzeige
 * ausblenden -- die API ist auch ohne Oberfläche erreichbar.
 */
describe('effectiveStock', () => {
	it('verwirft einen Bestand, sobald das Produkt Zutaten hat', () => {
		expect(effectiveStock(12, ['zutat-a', 'zutat-b'])).toBeNull();
	});

	it('behält den Bestand bei einem Produkt ohne Zutaten', () => {
		expect(effectiveStock(12, [])).toBe(12);
	});

	it('lässt "unbegrenzt" unangetastet', () => {
		expect(effectiveStock(null, [])).toBeNull();
		expect(effectiveStock(null, ['zutat-a'])).toBeNull();
	});

	it('verwirft auch eine 0 -- sie sähe sonst wie "ausverkauft" aus, ohne es zu bewirken', () => {
		expect(effectiveStock(0, ['zutat-a'])).toBeNull();
	});
});
