import { describe, expect, it } from 'vitest';
import { DEFAULT_BON_SETTINGS, renderTicket, type TicketData } from './renderTicket.js';
import { renderPreviewText } from './escposPreview.js';

const baseData: TicketData = {
	productName: 'Currywurst mit Pommes',
	note: null,
	unitPrice: 6.5,
	tableLabel: 'Tisch 4',
	waiterName: 'Manuel',
	shortLineId: 'A3F2',
	orderedAt: new Date('2026-08-05T20:02:00'),
	printedAt: new Date('2026-08-05T20:15:00')
};

describe('renderTicket', () => {
	it('enthält Tisch, Produktname, Kurzkennung', () => {
		const ops = renderTicket(baseData, DEFAULT_BON_SETTINGS);
		const preview = renderPreviewText(ops);
		expect(preview).toContain('TISCH 4');
		expect(preview).toContain('Currywurst mit Pommes');
		expect(preview).toContain('#A3F2');
	});

	it('zeigt eine Anmerkung, wenn vorhanden', () => {
		const ops = renderTicket({ ...baseData, note: 'ohne Zwiebeln' }, DEFAULT_BON_SETTINGS);
		expect(renderPreviewText(ops)).toContain('ohne Zwiebeln');
	});

	it('zeigt keine Anmerkungszeile, wenn keine gesetzt ist', () => {
		const ops = renderTicket(baseData, DEFAULT_BON_SETTINGS);
		expect(renderPreviewText(ops)).not.toContain('Anmerkung');
	});

	it('showPrices=false lässt den Preis weg', () => {
		const withPrice = renderPreviewText(renderTicket(baseData, { ...DEFAULT_BON_SETTINGS, showPrices: true }));
		const withoutPrice = renderPreviewText(renderTicket(baseData, { ...DEFAULT_BON_SETTINGS, showPrices: false }));
		expect(withPrice).toContain('6.50');
		expect(withoutPrice).not.toContain('6.50');
	});

	it('showWaiter=false lässt den Kellnernamen in der Metazeile weg', () => {
		const withWaiter = renderPreviewText(renderTicket(baseData, { ...DEFAULT_BON_SETTINGS, showWaiter: true }));
		const withoutWaiter = renderPreviewText(renderTicket(baseData, { ...DEFAULT_BON_SETTINGS, showWaiter: false }));
		expect(withWaiter).toContain('Manuel');
		expect(withoutWaiter).not.toContain('Manuel');
	});

	it('Kopf-/Fußtext aus den Einstellungen erscheinen, wenn gesetzt', () => {
		const ops = renderTicket(baseData, { ...DEFAULT_BON_SETTINGS, headerText: 'Vereinsfest 2026', footerText: 'Bis bald!' });
		const preview = renderPreviewText(ops);
		expect(preview).toContain('Vereinsfest 2026');
		expect(preview).toContain('Bis bald!');
	});

	it('endet mit Vorschub und Schnitt', () => {
		const ops = renderTicket(baseData, DEFAULT_BON_SETTINGS);
		expect(ops.at(-1)).toEqual({ type: 'cut' });
	});

	it('zeigt Bestell- und Druckzeitstempel getrennt', () => {
		const preview = renderPreviewText(renderTicket(baseData, DEFAULT_BON_SETTINGS));
		expect(preview).toContain('bestellt 05.08., 20:02');
		expect(preview).toContain('gedruckt 05.08., 20:15');
	});

	it('zeigt "gedruckt" ohne Zeit, wenn printedAt fehlt (z. B. noch nicht abgeschlossen)', () => {
		const preview = renderPreviewText(renderTicket({ ...baseData, printedAt: null }, DEFAULT_BON_SETTINGS));
		expect(preview).toContain('gedruckt');
		expect(preview).not.toContain('gedruckt 05.08.');
	});
});
