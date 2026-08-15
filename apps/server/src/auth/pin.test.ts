import { describe, expect, it } from 'vitest';
import { hashPin, verifyPin } from './pin.js';

/**
 * PINs für die Zugriffssperre (Migration 0031).
 *
 * Die Sperre selbst ist kein echter Schutzmechanismus -- die API bleibt offen
 * erreichbar. Der Hash schützt trotzdem etwas Konkretes: Der PIN landet sonst
 * im Klartext in jeder Sicherung, in jedem Blick in die Datenbank, und
 * Menschen benutzen denselben PIN auch anderswo.
 */
describe('PIN', () => {
	it('erkennt den richtigen PIN wieder', async () => {
		const hash = await hashPin('1234');
		expect(await verifyPin('1234', hash)).toBe(true);
	});

	it('lehnt einen falschen ab', async () => {
		const hash = await hashPin('1234');
		expect(await verifyPin('1235', hash)).toBe(false);
		expect(await verifyPin('', hash)).toBe(false);
		expect(await verifyPin('12345', hash)).toBe(false);
	});

	it('speichert den PIN nirgends im Klartext', async () => {
		// Der eigentliche Zweck des Hashens -- prüfbar, nicht nur behauptet.
		const hash = await hashPin('1234');
		expect(hash).not.toContain('1234');
	});

	it('erzeugt für denselben PIN zwei verschiedene Hashes', async () => {
		// Eigener Zufallssalt je PIN: Sonst verrät die Datenbank auf einen
		// Blick, welche Personen denselben PIN benutzen -- und bei vier Ziffern
		// wären das schnell mehrere.
		expect(await hashPin('1234')).not.toBe(await hashPin('1234'));
	});

	it('sagt Nein statt zu werfen, wenn gar kein PIN gesetzt ist', async () => {
		// Der Normalfall: Wer keinen PIN hat, wird nicht gefragt -- aber wenn
		// doch jemand die Route direkt aufruft, darf sie nicht durchlassen und
		// nicht abstürzen.
		expect(await verifyPin('1234', null)).toBe(false);
	});

	it('verträgt einen kaputten Eintrag in der Datenbank', async () => {
		for (const kaputt of ['', 'plain1234', 'scrypt$nurzwei', 'scrypt$zz$zz', 'md5$aa$bb']) {
			expect(await verifyPin('1234', kaputt)).toBe(false);
		}
	});
});
