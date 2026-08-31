import { beforeEach, describe, expect, it } from 'vitest';
import type { FastifyReply } from 'fastify';
import { beschreibePlattform, deviceRegistry, NACHLEUCHTEN_MS, parseRolle } from './registry.js';

/** Verbindungen sind hier nur Identitäten -- das Register schreibt nie auf sie. */
function verbindung(): FastifyReply {
	return {} as FastifyReply;
}

describe('Geräte-Register', () => {
	beforeEach(() => deviceRegistry.leeren());

	it('führt ein verbundenes Gerät mit Rolle und Namen', () => {
		deviceRegistry.verbinde(verbindung(), { id: 'tablet-1', name: 'Christoph', rolle: 'bedienung' });
		const [geraet] = deviceRegistry.liste();
		expect(geraet.id).toBe('tablet-1');
		expect(geraet.name).toBe('Christoph');
		expect(geraet.rolle).toBe('bedienung');
		expect(geraet.online).toBe(true);
	});

	it('zählt zwei Fenster desselben Geräts als EIN Gerät', () => {
		// Sonst stünde ein zweiter Tab in der Übersicht wie ein zweites Tablet.
		const a = verbindung();
		const b = verbindung();
		deviceRegistry.verbinde(a, { id: 'tablet-1', name: 'Christoph', rolle: 'bedienung' });
		deviceRegistry.verbinde(b, { id: 'tablet-1', name: 'Christoph', rolle: 'bedienung' });
		expect(deviceRegistry.liste()).toHaveLength(1);
		expect(deviceRegistry.liste()[0].verbindungen).toBe(2);
	});

	it('gilt erst als offline, wenn die LETZTE Verbindung weg ist', () => {
		const a = verbindung();
		const b = verbindung();
		deviceRegistry.verbinde(a, { id: 'tablet-1', name: null, rolle: 'station' });
		deviceRegistry.verbinde(b, { id: 'tablet-1', name: null, rolle: 'station' });

		deviceRegistry.trenne(a);
		expect(deviceRegistry.liste()[0].online, 'ein geschlossener Tab hat das Gerät abgemeldet').toBe(true);

		deviceRegistry.trenne(b);
		expect(deviceRegistry.liste()[0].online).toBe(false);
	});

	it('behält ein verschwundenes Gerät eine Weile mit Zeitstempel', () => {
		// "vor 2 Minuten weg" ist die eigentliche Information, wenn ein Tablet
		// ausfällt -- ein sofort verschwundener Eintrag sagt gar nichts.
		const a = verbindung();
		deviceRegistry.verbinde(a, { id: 'tablet-1', name: null, rolle: 'station' });
		deviceRegistry.trenne(a);

		const [geraet] = deviceRegistry.liste();
		expect(geraet.online).toBe(false);
		expect(geraet.zuletztGesehen).toBeGreaterThan(0);
		expect(geraet.verbundenSeit).toBeNull();
	});

	it('räumt lange verschwundene Geräte weg', () => {
		const a = verbindung();
		deviceRegistry.verbinde(a, { id: 'tablet-1', name: null, rolle: 'station' });
		deviceRegistry.trenne(a);
		expect(deviceRegistry.liste(Date.now() + NACHLEUCHTEN_MS + 1000)).toHaveLength(0);
	});

	it('sortiert Online zuerst', () => {
		const a = verbindung();
		deviceRegistry.verbinde(a, { id: 'weg', name: null, rolle: 'bedienung' });
		deviceRegistry.trenne(a);
		deviceRegistry.verbinde(verbindung(), { id: 'da', name: null, rolle: 'bedienung' });
		expect(deviceRegistry.liste().map((g) => g.id)).toEqual(['da', 'weg']);
	});

	it('kommt mit einer Trennung ohne vorherige Anmeldung zurecht', () => {
		// Verbindungen ohne Geräte-Angabe (ältere Clients) sind normal.
		expect(() => deviceRegistry.trenne(verbindung())).not.toThrow();
	});

	it('nimmt nur bekannte Rollen an -- der Wert kommt vom Client', () => {
		expect(parseRolle('bedienung')).toBe('bedienung');
		expect(parseRolle('<script>')).toBe('unbekannt');
		expect(parseRolle(undefined)).toBe('unbekannt');
	});
	describe('Plattform aus dem User-Agent', () => {
		it('erkennt die im Zelt üblichen Geräte', () => {
			expect(
				beschreibePlattform(
					'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
				)
			).toBe('iPhone · Safari');
			expect(
				beschreibePlattform(
					'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
				)
			).toBe('Android · Chrome');
			expect(
				beschreibePlattform(
					'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
				)
			).toBe('Windows · Chrome');
		});

		it('unterscheidet Edge von Chrome, obwohl beide "Chrome" tragen', () => {
			expect(
				beschreibePlattform(
					'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0'
				)
			).toBe('Windows · Edge');
		});

		it('rät nicht, wenn nichts Bekanntes drinsteht', () => {
			expect(beschreibePlattform(undefined)).toBeNull();
			expect(beschreibePlattform('curl/8.4.0')).toBeNull();
		});
	});
});
