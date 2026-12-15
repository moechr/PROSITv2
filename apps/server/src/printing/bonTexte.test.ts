import { describe, expect, it } from 'vitest';
import { bonDatum, bonUhrzeit } from './bonTexte.js';

/**
 * Der Server läuft im Container in UTC. Die Zeitpunkte hier sind deshalb
 * bewusst in UTC ("Z") angegeben -- auf dem Bon muss trotzdem die Uhrzeit
 * am Fest stehen (Europe/Berlin), gleich in welcher Zeitzone der Prozess läuft.
 */
describe('Bon-Zeiten in der Zeitzone des Festes', () => {
	it('Winterzeit: 18:30 UTC steht als 19:30 auf dem Bon', () => {
		const ts = new Date('2026-12-11T18:30:00Z');
		expect(bonDatum('de', ts)).toBe('11.12., 19:30');
		expect(bonDatum('en', ts)).toBe('11/12, 19:30');
		expect(bonUhrzeit('de', ts, ts)).toBe('19:30');
	});

	it('Sommerzeit: 18:30 UTC steht als 20:30 auf dem Bon', () => {
		const ts = new Date('2026-07-12T18:30:00Z');
		expect(bonDatum('de', ts)).toBe('12.07., 20:30');
		expect(bonUhrzeit('de', ts, ts)).toBe('20:30');
	});

	it('nach Mitternacht am Fest ist ein neuer Tag, auch wenn es in UTC noch der alte ist', () => {
		const bestellt = new Date('2026-12-11T22:50:00Z'); // 23:50 am Fest
		const gedruckt = new Date('2026-12-11T23:10:00Z'); // 00:10 am Fest, Folgetag
		expect(bonUhrzeit('de', bestellt, gedruckt)).toBe('11.12., 23:50');
	});

	it('vor Mitternacht am Fest bleibt es ein Tag, auch wenn UTC schon wechselt', () => {
		const bestellt = new Date('2026-07-12T21:30:00Z'); // 23:30 am Fest
		const gedruckt = new Date('2026-07-12T21:45:00Z'); // 23:45 am Fest
		expect(bonUhrzeit('de', bestellt, gedruckt)).toBe('23:30');
	});
});
