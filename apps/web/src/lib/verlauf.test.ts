import { describe, expect, it } from 'vitest';
import type { VerlaufPosition, VerlaufTisch } from './admin/api';
import { achsenwerte, festtage, jeViertelstunde, MINUTE, offeneArtikel, quantil, STUNDE, stundenmarken, tischZeilen, wartezeiten, zeitraum } from './verlauf';

// Ortszeit, damit der Test in jeder Zeitzone dasselbe prüft.
const um = (stunde: number, minute = 0, tag = 5) => new Date(2026, 5, tag, stunde, minute).getTime();

function position(bestellt: number, rest: Partial<VerlaufPosition> = {}): VerlaufPosition {
	return { bestellung: 0, tisch: 0, kategorie: 0, station: 0, bestellt, fertig: null, menge: 1, wert: 3, ...rest };
}

describe('festtage', () => {
	it('zählt die Stunden nach Mitternacht zum Vorabend', () => {
		expect(festtage([position(um(19)), position(um(1, 30, 6))])).toEqual([um(0)]);
	});

	it('trennt zwei Abende', () => {
		expect(festtage([position(um(18, 0, 6)), position(um(19))])).toEqual([um(0), um(0, 0, 6)]);
	});
});

describe('jeViertelstunde', () => {
	it('verteilt auf volle Stunden, die Grenze gehört zur späteren Viertelstunde', () => {
		const positionen = [position(um(18, 14)), position(um(18, 15), { kategorie: 1 }), position(um(19, 0))];
		const raum = zeitraum(positionen);
		expect(raum).toEqual({ von: um(18), bis: um(20) });
		const summen = jeViertelstunde(positionen, raum, 2, (p) => p.kategorie!, (p) => p.wert);
		expect(summen).toHaveLength(8);
		expect(summen[0]).toEqual([3, 0]);
		expect(summen[1]).toEqual([0, 3]);
		expect(summen[4]).toEqual([3, 0]);
	});
});

describe('offeneArtikel', () => {
	it('zählt von der Bestellung bis zur Fertigmeldung, nie Fertiges bis jetzt', () => {
		const positionen = [position(um(19), { fertig: um(19, 10), menge: 2 }), position(um(19, 5))];
		const zeitpunkte = [um(18, 55), um(19), um(19, 5), um(19, 10), um(19, 30)];
		expect(offeneArtikel(positionen, zeitpunkte, um(19, 20))).toEqual([0, 2, 3, 1, 0]);
	});
});

describe('Wartezeit', () => {
	it('lässt Positionen ohne Fertigmeldung aus', () => {
		const w = wartezeiten([position(um(19), { fertig: um(19, 4) }), position(um(19)), position(um(19), { fertig: um(19, 9) })]);
		expect(w).toEqual([4 * MINUTE, 9 * MINUTE]);
		expect(quantil(w, 0.5)).toBe(9 * MINUTE);
		expect(quantil([], 0.5)).toBeNull();
	});
});

describe('tischZeilen', () => {
	const tische: VerlaufTisch[] = [
		{ name: 'Tisch 1', raum: 'Saal', direktverkauf: false },
		{ name: 'Tisch 2', raum: 'Saal', direktverkauf: false },
		{ name: 'Direktverkauf', raum: 'Direktverkauf', direktverkauf: true }
	];

	it('fasst Positionen einer Bestellung zusammen und lässt Direktverkauf und leere Tische aus', () => {
		const zeilen = tischZeilen(
			[
				position(um(19), { bestellung: 1 }),
				position(um(19), { bestellung: 1, wert: 5 }),
				position(um(20, 10), { bestellung: 2 }),
				position(um(20, 30), { bestellung: 3 }),
				position(um(19), { bestellung: 4, tisch: 2 })
			],
			tische
		);
		expect(zeilen).toEqual([{ index: 0, name: 'Tisch 1', raum: 'Saal', bestellungen: [um(19), um(20, 10), um(20, 30)], wert: 14, pause: 70 * MINUTE }]);
	});

	it('kennt bei nur einer Bestellung keine Pause', () => {
		expect(tischZeilen([position(um(19), { tisch: 1 })], tische)[0].pause).toBeNull();
	});
});

describe('Achsen', () => {
	it('wählt glatte Werte bis über das Maximum', () => {
		expect(achsenwerte(609)).toEqual([0, 200, 400, 600, 800]);
		expect(achsenwerte(3)).toEqual([0, 1, 2, 3]);
		expect(achsenwerte(0)).toEqual([0, 1]);
	});

	it('dünnt Stundenmarken aus, wenn der Platz nicht reicht', () => {
		const raum = { von: 0, bis: 12 * STUNDE };
		expect(stundenmarken(raum, 1200, 60)).toHaveLength(13);
		expect(stundenmarken(raum, 300, 60)).toEqual([0, 3, 6, 9, 12].map((h) => h * STUNDE));
	});
});
