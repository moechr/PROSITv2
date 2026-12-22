import { describe, expect, it } from 'vitest';
import { berichtTage, STUNDE } from './berichtDaten.js';
import { berichtPdf, druckbar } from './berichtPdf.js';
import type { ReportSummary } from './buildReportSummary.js';
import type { Verlauf, VerlaufPosition } from './buildVerlauf.js';

const START = Date.parse('2026-06-05T17:00:00Z'); // 19 Uhr Ortszeit

function position(bestellung: number, stunden: number, rest: Partial<VerlaufPosition> = {}): VerlaufPosition {
	return { bestellung, tisch: 0, kategorie: 0, station: 0, bestellt: START + stunden * STUNDE, fertig: null, menge: 1, wert: 5, ...rest };
}

function verlauf(positionen: VerlaufPosition[], tische = 1): Verlauf {
	return {
		kategorien: ['Speisen', 'Bier'],
		stationen: [
			{ name: 'Küche', nurBon: false },
			{ name: 'Theke', nurBon: true }
		],
		tische: [
			...Array.from({ length: tische }, (_, i) => ({ name: `Tisch ${i + 1}`, raum: 'Saal', direktverkauf: false })),
			{ name: 'Direktverkauf', raum: 'Direktverkauf', direktverkauf: true }
		],
		positionen
	};
}

const LEER: ReportSummary = {
	revenue: { total: 0, outstanding: 0, byCategory: [], byProduct: [] },
	quantities: [],
	cashierTotals: [],
	throughput: [],
	stock: [],
	waitEstimateAccuracy: null
};
const OPTIONEN = { festname: 'Sommerfest', sprache: 'de' as const, mitBedienungen: false, erstellt: new Date('2026-06-06T10:00:00Z') };
const seiten = (pdf: Buffer) => pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g)?.length ?? 0;

describe('berichtTage', () => {
	it('zählt nach Mitternacht zum Vorabend und trennt den nächsten Abend', () => {
		const tage = berichtTage(verlauf([position(0, 0), position(1, 6), position(2, 24)]), START + 30 * STUNDE, 8);
		expect(tage.map((t) => [t.datum, t.bestellungen])).toEqual([
			['2026-06-05', 2],
			['2026-06-06', 1]
		]);
	});

	it('lässt Stationen mit Bon-Abschluss beim Stau und Direktverkauf bei den Tischen aus', () => {
		const [tag] = berichtTage(
			verlauf([position(0, 0, { fertig: START + STUNDE / 4 }), position(1, 0.1, { station: 1, tisch: 1, kategorie: null })]),
			START + STUNDE,
			8
		);
		expect(tag.stau.map((s) => [s.name, s.max, s.typisch])).toEqual([['Küche', 1, STUNDE / 4]]);
		expect(tag.ohneStau).toEqual(['Theke']);
		expect(tag.tische.map((t) => t.name)).toEqual(['Tisch 1']);
		expect(tag.reihen).toEqual([0, 2]);
	});

	it('gibt gleich starken Tischen denselben Rang', () => {
		const [tag] = berichtTage(verlauf([position(0, 0, { wert: 3 }), position(1, 0, { tisch: 1, wert: 9 }), position(2, 0, { tisch: 2, wert: 3 })], 3), START, 8);
		expect(tag.tische.map((t) => t.rang)).toEqual([2, 1, 2]);
	});
});

describe('Pausen und Stunden', () => {
	it('liefert die längste Pause je Tisch und die Wartezeit je Stunde', () => {
		const fertig = (stunden: number) => ({ fertig: START + stunden * STUNDE });
		const [tag] = berichtTage(verlauf([position(0, 0, fertig(0.1)), position(1, 0.5, fertig(1)), position(2, 2, fertig(2.2))]), START + 3 * STUNDE, 8);
		expect(tag.tische[0].pause).toBe(1.5 * STUNDE);
		expect(tag.stau[0].stunden.map((h) => [h.stunde, h.menge, h.laengste])).toEqual([
			[START, 2, STUNDE / 2],
			[START + 2 * STUNDE, 1, START + 2.2 * STUNDE - (START + 2 * STUNDE)]
		]);
	});
});

describe('druckbar', () => {
	it('behält Umlaute und Euro, ersetzt, was die Schrift nicht kennt', () => {
		expect(druckbar('Weißwürste 5 € – „süß“')).toBe('Weißwürste 5 € – „süß“');
		expect(druckbar('Łódź Dvořák 🍺')).toBe('?ódz Dvorák ?');
	});
});

describe('berichtPdf', () => {
	it('kommt mit einem Fest ohne Bestellungen zurecht', async () => {
		const pdf = await berichtPdf(LEER, verlauf([]), OPTIONEN);
		expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
		expect(seiten(pdf)).toBe(1);
	});

	it('bricht viele Tische um, ohne leere Seiten anzuhängen', async () => {
		const pdf = await berichtPdf(LEER, verlauf(Array.from({ length: 80 }, (_, i) => position(i, i / 40, { tisch: i })), 80), OPTIONEN);
		expect(seiten(pdf)).toBe(3);
	});

	it('lässt Kasseneingänge weg, wenn sie abgewählt sind', async () => {
		const summary = { ...LEER, cashierTotals: Array.from({ length: 60 }, (_, i) => ({ waiterName: `Person ${i}`, amount: 10, tipAmount: 1, paymentCount: 1 })) };
		expect(seiten(await berichtPdf(summary, verlauf([]), OPTIONEN))).toBe(1);
		expect(seiten(await berichtPdf(summary, verlauf([]), { ...OPTIONEN, mitBedienungen: true }))).toBe(2);
	});
});
