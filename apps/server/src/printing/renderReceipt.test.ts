import { describe, expect, it } from 'vitest';
import { renderReceipt, type ReceiptData } from './renderReceipt.js';
import { DEFAULT_BON_SETTINGS } from './renderTicket.js';
import { renderPreviewText } from './escposPreview.js';

const baseData: ReceiptData = {
	ticketLabel: 'Tisch 9013',
	stationName: null,
	lines: [
		{ productName: 'Bier 0,5l', note: null, unitPrice: 4, qty: 2 },
		{ productName: 'Currywurst mit Pommes', note: 'ohne Zwiebeln', unitPrice: 7.5, qty: 1 }
	],
	total: 15.5,
	waiterName: 'Christoph',
	createdAt: new Date('2026-08-10T18:02:00')
};

describe('renderReceipt', () => {
	it('enthält Ticketnummer und alle Positionen mit Menge', () => {
		const preview = renderPreviewText(renderReceipt(baseData, DEFAULT_BON_SETTINGS));
		expect(preview).toContain('TISCH 9013');
		expect(preview).toContain('2x Bier 0,5l');
		expect(preview).toContain('1x Currywurst mit Pommes');
	});

	it('zeigt eine Anmerkung zur passenden Position', () => {
		const preview = renderPreviewText(renderReceipt(baseData, DEFAULT_BON_SETTINGS));
		expect(preview).toContain('ohne Zwiebeln');
	});

	it('ohne Stationsname (Einzelbon-Modus): Hinweis "alle Positionen"', () => {
		const preview = renderPreviewText(renderReceipt(baseData, DEFAULT_BON_SETTINGS));
		expect(preview).toContain('alle Positionen');
	});

	it('mit Stationsname (Modus "pro Ausgabestelle"): zeigt den Stationsnamen statt "alle Positionen"', () => {
		const preview = renderPreviewText(renderReceipt({ ...baseData, stationName: 'Theke' }, DEFAULT_BON_SETTINGS));
		expect(preview).toContain('Abholung: Theke');
		expect(preview).not.toContain('alle Positionen');
	});

	it('zeigt die Summe, wenn showPrices an ist -- sonst nicht', () => {
		const withPrices = renderPreviewText(renderReceipt(baseData, { ...DEFAULT_BON_SETTINGS, showPrices: true }));
		const withoutPrices = renderPreviewText(renderReceipt(baseData, { ...DEFAULT_BON_SETTINGS, showPrices: false }));
		expect(withPrices).toContain('15.50');
		expect(withoutPrices).not.toContain('15.50');
	});

	it('showWaiter=false lässt den Kellnernamen weg', () => {
		const withWaiter = renderPreviewText(renderReceipt(baseData, { ...DEFAULT_BON_SETTINGS, showWaiter: true }));
		const withoutWaiter = renderPreviewText(renderReceipt(baseData, { ...DEFAULT_BON_SETTINGS, showWaiter: false }));
		expect(withWaiter).toContain('Christoph');
		expect(withoutWaiter).not.toContain('Christoph');
	});

	it('Kopf-/Fußtext aus den Einstellungen erscheinen, wenn gesetzt', () => {
		const preview = renderPreviewText(
			renderReceipt(baseData, { ...DEFAULT_BON_SETTINGS, headerText: 'Vereinsfest 2026', footerText: 'Bis bald!' })
		);
		expect(preview).toContain('Vereinsfest 2026');
		expect(preview).toContain('Bis bald!');
	});

	it('endet mit Vorschub und Schnitt', () => {
		const ops = renderReceipt(baseData, DEFAULT_BON_SETTINGS);
		expect(ops.at(-1)).toEqual({ type: 'cut' });
	});

	it('funktioniert auch ohne Positionen (Grenzfall, sollte praktisch nie vorkommen)', () => {
		const preview = renderPreviewText(renderReceipt({ ...baseData, lines: [], total: 0 }, DEFAULT_BON_SETTINGS));
		expect(preview).toContain('TISCH 9013');
	});
});
