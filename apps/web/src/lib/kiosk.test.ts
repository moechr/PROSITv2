import { describe, expect, it } from 'vitest';
import { kioskAusAdresse } from './kiosk.svelte';

/**
 * Wann gilt ein Gerät als Stationsdisplay? (siehe kiosk.svelte.ts)
 *
 * Die Entscheidung ist klein, aber folgenreich: Ein Tablet, das sich fälschlich
 * für einen Kiosk hält, verliert seinen Mauszeiger und bekommt eine zweite
 * Tastatur über die eigene gelegt.
 */
describe('kioskAusAdresse', () => {
	it('erkennt die Kiosk-Adresse aus dem Einrichtungsskript', () => {
		expect(kioskAusAdresse('?geraet=prosit-a')).toBe(true);
	});

	it('sagt ohne Hinweis in der Adresse nichts -- dann gilt der gemerkte Stand', () => {
		// Nach der Anmeldung springt die App zur Station, die Startadresse ist
		// weg. Hier "kein Kiosk" zu melden, würde den Modus beim ersten
		// Seitenwechsel wieder abschalten.
		expect(kioskAusAdresse('')).toBeNull();
		expect(kioskAusAdresse('?foo=1')).toBeNull();
	});

	it('lässt sich per ?kiosk=0 abschalten, auch zusammen mit ?geraet', () => {
		expect(kioskAusAdresse('?kiosk=0')).toBe(false);
		expect(kioskAusAdresse('?geraet=prosit-a&kiosk=0')).toBe(false);
	});

	it('lässt sich per ?kiosk=1 ausdrücklich einschalten', () => {
		expect(kioskAusAdresse('?kiosk=1')).toBe(true);
	});
});
