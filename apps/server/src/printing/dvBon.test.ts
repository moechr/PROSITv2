import { describe, expect, it } from 'vitest';
import { renderPreviewLines } from './escposPreview.js';
import type { EscPosOp } from './escpos.js';
import {
	KLASSISCHE_BON_SETTINGS,
	postenZusammenfassen,
	renderSammel,
	renderTicket,
	type SammelData,
	type TicketData
} from './renderTicket.js';

/**
 * Eigenes Layout für den Direktverkauf (Migration 0048, hands-on: "der dv bon
 * soll ein eigenes layout bekommen. ist auch ein ganz anderer bon typ" --
 * auf Rückfrage: Arbeitsbon UND Abholschein, Sammelzettel konfigurierbar).
 * Der Abholschein hat seine eigenen Tests in renderReceipt.test.ts.
 */

function text(ops: EscPosOp[]): string {
	return renderPreviewLines(ops, 32)
		.map((z) => z.text)
		.join('\n');
}

const tischbon: TicketData = {
	productName: 'Bratwurst',
	note: 'ohne Senf',
	unitPrice: 3.5,
	tableLabel: 'Tisch 7',
	waiterName: 'Christoph',
	shortLineId: 'A3F2',
	orderedAt: new Date('2026-09-11T18:00:00'),
	printedAt: new Date('2026-09-11T18:04:00')
};
const dvBon: TicketData = { ...tischbon, tableLabel: 'DV-9013', isDirektverkauf: true, stationName: 'Küche' };

const sammel: SammelData = {
	tableLabel: 'DV-9013',
	stationName: 'Küche',
	posten: postenZusammenfassen([
		{ name: 'Bratwurst', note: 'ohne Senf', preis: 3.5, menge: 1, zutaten: [] },
		{ name: 'Bratwurst', note: 'ohne Senf', preis: 3.5, menge: 1, zutaten: [] },
		{ name: 'Pommes', note: null, preis: 3, menge: 1, zutaten: [] }
	]),
	waiterName: 'Kasse 1',
	shortOrderId: '7C1E',
	orderedAt: new Date('2026-09-11T18:00:00'),
	printedAt: null
};

describe('Arbeitsbon eines Direktverkaufs', () => {
	it('bekommt das DV-Layout statt des Tischbons', () => {
		const t = text(renderTicket(dvBon, KLASSISCHE_BON_SETTINGS));
		expect(t).toContain('DIREKTVERKAUF');
		expect(t).toContain('Abholung: Küche');
		expect(t).toContain('Anmerkung: ohne Senf');
		// Kein Preis und kein "Danke für den Besuch" -- der Zettel ist für die Küche.
		expect(t).not.toContain('EUR');
		expect(t).not.toContain('Danke');
	});

	it('lässt den Tischbon unverändert', () => {
		const t = text(renderTicket(tischbon, KLASSISCHE_BON_SETTINGS));
		expect(t).not.toContain('DIREKTVERKAUF');
		expect(t).toContain('3.50 EUR');
		expect(t).toContain('Danke für den Besuch!');
	});

	it('zeigt die Abholnummer sehr groß', () => {
		const zeile = renderPreviewLines(renderTicket(dvBon, KLASSISCHE_BON_SETTINGS), 32).find((z) => z.text === 'DV-9013');
		expect(zeile?.groesse).toBe(3);
	});

	it('kennzeichnet auch den Storno-Bon im DV-Layout', () => {
		const t = text(renderTicket(dvBon, KLASSISCHE_BON_SETTINGS, true));
		expect(t).toContain('*** STORNO ***');
		expect(t).toContain('DIREKTVERKAUF');
	});

	it('nimmt ein im Editor bearbeitetes DV-Layout', () => {
		const t = text(
			renderTicket(dvBon, {
				...KLASSISCHE_BON_SETTINGS,
				dvBlocks: [{ typ: 'text', text: 'SOFORT', groesse: 2, fett: true, ausrichtung: 'center' }]
			})
		);
		expect(t).toContain('SOFORT');
		expect(t).not.toContain('DIREKTVERKAUF');
	});
});

describe('Sammelzettel', () => {
	it('listet alle Teile mit Menge, gleiche zusammengefasst, Anmerkung eingerückt', () => {
		const t = text(renderSammel(sammel, KLASSISCHE_BON_SETTINGS));
		expect(t).toContain('2x Bratwurst');
		expect(t).toContain('  Anmerkung: ohne Senf');
		expect(t).toContain('1x Pommes');
		expect(t).toContain('3 Teile');
		// Die Anmerkung steht nur eingerückt unter ihrem Teil, nicht zusätzlich
		// als eigene Zeile, die keinem Teil mehr zuzuordnen wäre.
		expect(t.split('\n').filter((z) => z.includes('ohne Senf'))).toHaveLength(1);
	});

	it('sieht bei genau einem Teil aus wie ein Zettel je Teil', () => {
		const t = text(
			renderSammel(
				{ ...sammel, posten: postenZusammenfassen([{ name: 'Pommes', note: null, preis: 3, menge: 1, zutaten: [] }]) },
				KLASSISCHE_BON_SETTINGS
			)
		);
		expect(t).toContain('Pommes');
		expect(t).not.toContain('1x Pommes');
		expect(t).not.toContain('Teile');
	});

	it('trägt die Kennung der Bestellung, nicht die einer Position', () => {
		expect(text(renderSammel(sammel, KLASSISCHE_BON_SETTINGS))).toContain('#7C1E');
	});
});

describe('postenZusammenfassen', () => {
	it('fasst nur wirklich gleiche Teile zusammen -- unterschiedlich gemischte Getränke bleiben getrennt', () => {
		const posten = postenZusammenfassen([
			{ name: 'Cuba Libre', note: null, preis: 6, menge: 1, zutaten: [{ name: 'Rum', qty: 1 }] },
			{ name: 'Cuba Libre', note: null, preis: 6, menge: 1, zutaten: [{ name: 'Rum', qty: 2 }] },
			{ name: 'Cuba Libre', note: null, preis: 6, menge: 1, zutaten: [{ name: 'Rum', qty: 1 }] }
		]);
		expect(posten).toHaveLength(2);
		expect(posten.map((p) => p.menge).sort()).toEqual([1, 2]);
		expect(posten.find((p) => p.menge === 2)?.betrag).toBe(12);
	});
});
