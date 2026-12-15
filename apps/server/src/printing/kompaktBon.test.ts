import { describe, expect, it } from 'vitest';
import { buildEscPosBytes, type EscPosOp } from './escpos.js';
import { renderPreviewLines } from './escposPreview.js';
import {
	bonBloecke,
	DEFAULT_BON_SETTINGS,
	KLASSISCHE_BON_SETTINGS,
	postenZusammenfassen,
	renderSammel,
	renderTicket,
	type TicketData
} from './renderTicket.js';

/**
 * Arbeitsbon "kompakt" (Migration 0053, hands-on 2026-12-04: "die
 * arbeitsbons papiersparend und wichtiges groß"). Vorgabe für neue Feste;
 * bestehende behalten den klassischen Bon -- das prüfen die älteren Tests
 * mit KLASSISCHE_BON_SETTINGS.
 */

const bon: TicketData = {
	productName: 'Cuba Libre',
	components: [
		{ name: 'Rum', qty: 2 },
		{ name: 'Cola', qty: 1 }
	],
	note: 'ohne Eis',
	unitPrice: 6.5,
	tableLabel: 'Tisch 12',
	waiterName: 'Anna',
	shortLineId: 'A3F2',
	orderedAt: new Date('2026-07-12T19:42:00+02:00'),
	printedAt: new Date('2026-07-12T19:42:30+02:00')
};

function zeilen(ops: EscPosOp[]) {
	return renderPreviewLines(ops, 32);
}

describe('Kompakt-Vorlage', () => {
	it('ist die Vorgabe für ein neues Fest', () => {
		expect(DEFAULT_BON_SETTINGS.vorgabe).toBe('kompakt');
		expect(bonBloecke(DEFAULT_BON_SETTINGS).map((b) => b.typ)).toEqual(['tisch', 'artikel', 'anmerkung', 'kurzinfo']);
	});

	it('lässt weg, was in der Küche niemand liest: Preis, Fußtext, zweiten Zeitstempel, Trennlinien', () => {
		const text = zeilen(renderTicket(bon, DEFAULT_BON_SETTINGS))
			.map((z) => z.text)
			.join('\n');
		expect(text).not.toContain('6.50');
		expect(text).not.toContain('Danke');
		expect(text).not.toContain('bestellt');
		expect(text).not.toContain('gedruckt');
		expect(text).not.toContain('----');
		expect(text).toContain('#A3F2 · Anna · 19:42');
	});

	it('setzt Tisch sehr groß, Artikel und Anmerkung hoch -- die Anmerkung zusätzlich invers', () => {
		const z = zeilen(renderTicket(bon, DEFAULT_BON_SETTINGS));
		const tisch = z.find((x) => x.text === 'Tisch 12')!;
		expect(tisch.groesse).toBe(3);
		expect(tisch.nurHoch).toBe(false);
		const artikel = z.find((x) => x.text.startsWith('Cuba Libre'))!;
		expect(artikel).toMatchObject({ groesse: 2, nurHoch: true, fett: true });
		// Zutaten stehen im selben Baustein und damit genauso groß.
		expect(artikel.text).toContain('+ 2x Rum');
		const anmerkung = z.find((x) => x.text.includes('ohne Eis'))!;
		expect(anmerkung).toMatchObject({ groesse: 2, nurHoch: true, invers: true });
		const kurz = z.find((x) => x.text.startsWith('#A3F2'))!;
		expect(kurz.schrift).toBe('b');
	});

	it('nennt das Datum in der Kurzinfo nur, wenn der Bon nicht vom selben Tag ist', () => {
		const nachdruck = { ...bon, printedAt: new Date('2026-07-13T11:00:00+02:00') };
		const text = zeilen(renderTicket(nachdruck, DEFAULT_BON_SETTINGS))
			.map((z) => z.text)
			.join('\n');
		expect(text).toContain('12.07., 19:42');
	});

	it('übernimmt die Kopfzeile des Festes, wenn eine gesetzt ist', () => {
		const text = zeilen(renderTicket(bon, { ...DEFAULT_BON_SETTINGS, headerText: 'Sommerfest' }))
			.map((z) => z.text)
			.join('\n');
		expect(text.startsWith('Sommerfest')).toBe(true);
	});

	it('ein bestehendes Fest ("klassisch") behält seinen Bon', () => {
		expect(bonBloecke(KLASSISCHE_BON_SETTINGS).map((b) => b.typ)).toContain('preis');
		const ops = renderTicket(bon, KLASSISCHE_BON_SETTINGS);
		expect(ops.slice(-2)).toEqual([{ type: 'feed', lines: 3 }, { type: 'cut' }]);
	});
});

describe('Größe "hoch"', () => {
	it('verdoppelt nur die Höhe: GS ! 0x10 statt 0x11', () => {
		const hoch = buildEscPosBytes([{ type: 'size', value: 2, nurHoehe: true }]);
		const voll = buildEscPosBytes([{ type: 'size', value: 2 }]);
		expect([...hoch]).toEqual([0x1d, 0x21, 0x10]);
		expect([...voll]).toEqual([0x1d, 0x21, 0x11]);
		expect([...buildEscPosBytes([{ type: 'size', value: 3, nurHoehe: true }])]).toEqual([0x1d, 0x21, 0x20]);
	});
});

describe('Knapper Abriss', () => {
	it('schneidet ohne eigenen Vorschub mit GS V 66 0', () => {
		const ops = renderTicket(bon, DEFAULT_BON_SETTINGS);
		expect(ops.at(-1)).toEqual({ type: 'cut', knapp: true });
		expect(ops.at(-2)?.type).not.toBe('feed');
		expect([...buildEscPosBytes([{ type: 'cut', knapp: true }])]).toEqual([0x1d, 0x56, 66, 0]);
	});

	it('lässt sich abschalten -- für Drucker, die GS V 66 nicht kennen', () => {
		const ops = renderTicket(bon, { ...DEFAULT_BON_SETTINGS, knapperAbriss: false });
		expect(ops.slice(-2)).toEqual([{ type: 'feed', lines: 3 }, { type: 'cut' }]);
	});
});

describe('Sammelzettel für Tische', () => {
	it('nimmt das Tischbon-Layout und listet gleiche Teile zusammengefasst', () => {
		const ops = renderSammel(
			{
				tableLabel: 'Tisch 12',
				isDirektverkauf: false,
				stationName: 'Ausschank',
				posten: postenZusammenfassen([
					{ name: 'Helles', note: null, preis: 4.2, menge: 6, zutaten: [] },
					{ name: 'Radler', note: 'extra kalt', preis: 4.2, menge: 1, zutaten: [] }
				]),
				waiterName: 'Anna',
				shortOrderId: '7C1E',
				orderedAt: bon.orderedAt,
				printedAt: bon.printedAt
			},
			DEFAULT_BON_SETTINGS
		);
		const z = zeilen(ops);
		const text = z.map((x) => x.text).join('\n');
		expect(text).not.toContain('DIREKTVERKAUF');
		expect(text).toContain('6x Helles');
		expect(text).toContain('1x Radler');
		expect(text).toContain('extra kalt');
		expect(z.find((x) => x.text.includes('6x Helles'))).toMatchObject({ groesse: 2, nurHoch: true });
		expect(text).toContain('#7C1E · Anna');
	});
});
