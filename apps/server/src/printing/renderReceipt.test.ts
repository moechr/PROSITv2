import { describe, expect, it } from 'vitest';
import { renderReceipt, type ReceiptData } from './renderReceipt.js';
import { KLASSISCHE_BON_SETTINGS } from './renderTicket.js';
import { renderPreviewLines } from './escposPreview.js';
import type { EscPosOp } from './escpos.js';

/**
 * Abholschein seit Migration 0048 als eigenes Layout im Bon-Baukasten statt
 * fest verdrahtet (hands-on: "der dv bon soll ein eigenes layout bekommen",
 * auf Rückfrage ausdrücklich auch dieser Zettel). Der Standard soll
 * inhaltlich das liefern, was die alten Schalter vorher regelten -- nur mit
 * der Abholnummer groß.
 */

const baseData: ReceiptData = {
	ticketLabel: 'DV-9013',
	stationName: null,
	lines: [
		{ productName: 'Bier 0,5l', note: null, unitPrice: 4, qty: 2 },
		{ productName: 'Currywurst mit Pommes', note: 'ohne Zwiebeln', unitPrice: 7.5, qty: 1 }
	],
	total: 15.5,
	waiterName: 'Christoph',
	createdAt: new Date('2026-08-10T18:02:00'),
	shortOrderId: '7C1E'
};

/** Zeilen so, wie sie aufs Papier kommen -- ohne die Sperrung der Textvorschau bei großer Schrift. */
function zeilen(ops: EscPosOp[]) {
	return renderPreviewLines(ops, 32);
}
function text(ops: EscPosOp[]): string {
	return zeilen(ops)
		.map((z) => z.text)
		.join('\n');
}

describe('renderReceipt', () => {
	it('zeigt die Abholnummer sehr groß und alle Positionen mit Menge', () => {
		const ops = renderReceipt(baseData, KLASSISCHE_BON_SETTINGS);
		const nummer = zeilen(ops).find((z) => z.text === 'DV-9013');
		expect(nummer?.groesse).toBe(3);
		expect(text(ops)).toContain('2x Bier 0,5l');
		expect(text(ops)).toContain('1x Currywurst mit Pommes');
	});

	it('zeigt eine Anmerkung zur passenden Position', () => {
		expect(text(renderReceipt(baseData, KLASSISCHE_BON_SETTINGS))).toContain('Anmerkung: ohne Zwiebeln');
	});

	it('ohne Stationsname (Einzelbon-Modus): Hinweis "alle Positionen"', () => {
		expect(text(renderReceipt(baseData, KLASSISCHE_BON_SETTINGS))).toContain('alle Positionen');
	});

	it('mit Stationsname (Modus "pro Ausgabestelle"): zeigt den Stationsnamen statt "alle Positionen"', () => {
		const t = text(renderReceipt({ ...baseData, stationName: 'Theke' }, KLASSISCHE_BON_SETTINGS));
		expect(t).toContain('Abholung: Theke');
		expect(t).not.toContain('alle Positionen');
	});

	it('zeigt Einzelbeträge und Summe, wenn showPrices an ist -- sonst keinen Betrag', () => {
		const mit = text(renderReceipt(baseData, { ...KLASSISCHE_BON_SETTINGS, showPrices: true }));
		const ohne = text(renderReceipt(baseData, { ...KLASSISCHE_BON_SETTINGS, showPrices: false }));
		expect(mit).toContain('Summe: 15.50 EUR');
		expect(mit).toContain('8.00 EUR');
		expect(ohne).not.toContain('EUR');
		// Ohne Preise bleibt trotzdem die Liste mit Mengen stehen.
		expect(ohne).toContain('2x Bier 0,5l');
	});

	it('setzt den Betrag rechtsbündig ans Zeilenende', () => {
		const zeile = zeilen(renderReceipt(baseData, KLASSISCHE_BON_SETTINGS))
			.flatMap((z) => z.text.split('\n'))
			.find((z) => z.startsWith('2x Bier'));
		expect(zeile).toHaveLength(32);
		expect(zeile?.endsWith('8.00 EUR')).toBe(true);
	});

	it('showWaiter=false lässt den Kellnernamen weg', () => {
		const mit = text(renderReceipt(baseData, { ...KLASSISCHE_BON_SETTINGS, showWaiter: true }));
		const ohne = text(renderReceipt(baseData, { ...KLASSISCHE_BON_SETTINGS, showWaiter: false }));
		expect(mit).toContain('Christoph');
		expect(ohne).not.toContain('Christoph');
	});

	it('Kopf-/Fußtext aus den Einstellungen erscheinen, wenn gesetzt', () => {
		const t = text(
			renderReceipt(baseData, { ...KLASSISCHE_BON_SETTINGS, headerText: 'Vereinsfest 2026', footerText: 'Bis bald!' })
		);
		expect(t).toContain('Vereinsfest 2026');
		expect(t).toContain('Bis bald!');
	});

	it('nimmt ein im Editor bearbeitetes Layout statt des Standards', () => {
		const t = text(
			renderReceipt(baseData, {
				...KLASSISCHE_BON_SETTINGS,
				receiptBlocks: [
					{ typ: 'text', text: 'Bitte aufbewahren', groesse: 1, fett: false, ausrichtung: 'center' },
					{ typ: 'tisch', groesse: 1, fett: false, ausrichtung: 'left' },
					{ typ: 'summe', groesse: 1, fett: true, ausrichtung: 'left' }
				]
			})
		);
		expect(t).toContain('Bitte aufbewahren');
		expect(t).toContain('Summe: 15.50 EUR');
		// Was nicht im Layout steht, steht auch nicht auf dem Zettel.
		expect(t).not.toContain('Bier');
		expect(t).not.toContain('Abholnummer');
	});

	it('endet mit Vorschub und Schnitt', () => {
		expect(renderReceipt(baseData, KLASSISCHE_BON_SETTINGS).at(-1)).toEqual({ type: 'cut' });
	});

	it('funktioniert auch ohne Positionen (Grenzfall, sollte praktisch nie vorkommen)', () => {
		expect(text(renderReceipt({ ...baseData, lines: [], total: 0 }, KLASSISCHE_BON_SETTINGS))).toContain('DV-9013');
	});
});
