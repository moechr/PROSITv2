import { afterEach, describe, expect, it } from 'vitest';
import { auswertung, messwerteLeeren, messwerteMerken, perzentil } from './messwerte.js';
import { brauchtAnmeldung, brauchtVerwaltung, istGesperrtImOeffentlichenDemo } from '../auth/requireAuth.js';

afterEach(() => messwerteLeeren());

describe('perzentil', () => {
	it('nimmt den Wert, unter dem der Anteil liegt', () => {
		const werte = Array.from({ length: 100 }, (_, i) => i + 1);
		expect(perzentil(werte, 50)).toBe(50);
		expect(perzentil(werte, 95)).toBe(95);
		expect(perzentil(werte, 99)).toBe(99);
	});

	it('kommt mit leeren und kurzen Listen zurecht', () => {
		expect(perzentil([], 95)).toBe(0);
		expect(perzentil([7], 99)).toBe(7);
	});
});

describe('Messwerte', () => {
	it('fasst je Gerät und je Pfad zusammen', () => {
		messwerteMerken({
			deviceId: 'a',
			name: 'Hermine',
			rolle: 'bedienung',
			werte: [
				{ pfad: '/orders', methode: 'POST', status: 201, ms: 100 },
				{ pfad: '/orders', methode: 'POST', status: 0, ms: 20000 },
				{ pfad: '/menu', methode: 'GET', status: 200, ms: 40 }
			]
		});
		messwerteMerken({ deviceId: 'b', werte: [{ pfad: '/menu', methode: 'GET', status: 503, ms: 10 }] });

		const stand = auswertung();
		expect(stand.geraete).toHaveLength(2);
		const hermine = stand.geraete.find((g) => g.deviceId === 'a')!;
		expect(hermine).toMatchObject({ name: 'Hermine', anzahl: 3, fehler: 1, max: 20000 });
		expect(hermine.jePfad[0]).toMatchObject({ pfad: 'POST /orders', anzahl: 2, fehler: 1 });
		expect(stand.gesamt.find((p) => p.pfad === 'GET /menu')).toMatchObject({ anzahl: 2, fehler: 1 });
	});

	it('behält je Gerät nur die neuesten Werte', () => {
		const werte = Array.from({ length: 1000 }, () => ({ pfad: '/menu', methode: 'GET', status: 200, ms: 1 }));
		for (let i = 0; i < 8; i++) messwerteMerken({ deviceId: 'a', werte });
		expect(auswertung().geraete[0].anzahl).toBe(5000);
	});
});

describe('Zugriff', () => {
	it('Melden geht ohne Anmeldung, die Auswertung braucht die Verwaltung', () => {
		expect(brauchtAnmeldung('POST', '/messwerte')).toBe(false);
		expect(brauchtVerwaltung('/messwerte')).toBe(false);
		expect(brauchtAnmeldung('GET', '/messwerte/auswertung')).toBe(true);
		expect(brauchtVerwaltung('/messwerte/auswertung')).toBe(true);
	});

	it('ist in der öffentlichen Vorführung ganz zu', () => {
		expect(istGesperrtImOeffentlichenDemo('POST', '/messwerte')).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('GET', '/messwerte/auswertung')).toBe(true);
	});
});
