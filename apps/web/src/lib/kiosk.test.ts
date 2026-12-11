import { afterEach, describe, expect, it, vi } from 'vitest';
import { kiosk, kioskAusAdresse, MAUS_RUHE_MS } from './kiosk.svelte';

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

/**
 * Zeiger am Kiosk: nicht das Gerät entscheidet, sondern die Eingabe (Küchen-PC
 * mit Maus, 2026-12-11). Ein reines Touch-Display darf nie einen Zeiger zeigen.
 */
describe('Mauszeiger am Kiosk', () => {
	afterEach(() => {
		kiosk.zeiger('touch');
		vi.useRealTimers();
	});

	it('zeigt den Zeiger, sobald sich eine echte Maus bewegt', () => {
		kiosk.zeiger('mouse');
		expect(kiosk.maus).toBe(true);
	});

	it('blendet ihn nach einer Fingerberührung sofort wieder aus', () => {
		kiosk.zeiger('mouse');
		kiosk.zeiger('touch');
		expect(kiosk.maus).toBe(false);
	});

	it('blendet ihn nach der Ruhezeit aus, und jede Bewegung verlängert sie', () => {
		vi.useFakeTimers();
		kiosk.zeiger('mouse');
		vi.advanceTimersByTime(MAUS_RUHE_MS - 1000);
		kiosk.zeiger('mouse');
		vi.advanceTimersByTime(MAUS_RUHE_MS - 1000);
		expect(kiosk.maus, 'Bewegung hat die Ruhezeit nicht verlängert').toBe(true);
		vi.advanceTimersByTime(1000);
		expect(kiosk.maus).toBe(false);
	});

	it('zeigt bei Stift oder Finger keinen Zeiger', () => {
		kiosk.zeiger('pen');
		expect(kiosk.maus).toBe(false);
		kiosk.zeiger('touch');
		expect(kiosk.maus).toBe(false);
	});
});
