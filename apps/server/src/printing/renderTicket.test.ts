import { describe, expect, it } from 'vitest';
import { KLASSISCHE_BON_SETTINGS, renderTicket, type TicketData } from './renderTicket.js';
import { renderPreviewText } from './escposPreview.js';
import { buildEscPosBytes } from './escpos.js';

const baseData: TicketData = {
	productName: 'Currywurst mit Pommes',
	note: null,
	unitPrice: 6.5,
	tableLabel: 'Tisch 4',
	waiterName: 'Christoph',
	shortLineId: 'A3F2',
	orderedAt: new Date('2026-08-05T20:02:00+02:00'),
	printedAt: new Date('2026-08-05T20:15:00+02:00')
};

describe('renderTicket', () => {
	it('enthält Tisch, Produktname, Kurzkennung', () => {
		const ops = renderTicket(baseData, KLASSISCHE_BON_SETTINGS);
		const preview = renderPreviewText(ops);
		expect(preview).toContain('TISCH 4');
		expect(preview).toContain('Currywurst mit Pommes');
		expect(preview).toContain('#A3F2');
	});

	it('zeigt eine Anmerkung, wenn vorhanden', () => {
		const ops = renderTicket({ ...baseData, note: 'ohne Zwiebeln' }, KLASSISCHE_BON_SETTINGS);
		expect(renderPreviewText(ops)).toContain('ohne Zwiebeln');
	});

	it('zeigt keine Anmerkungszeile, wenn keine gesetzt ist', () => {
		const ops = renderTicket(baseData, KLASSISCHE_BON_SETTINGS);
		expect(renderPreviewText(ops)).not.toContain('Anmerkung');
	});

	it('showPrices=false lässt den Preis weg', () => {
		const withPrice = renderPreviewText(renderTicket(baseData, { ...KLASSISCHE_BON_SETTINGS, showPrices: true }));
		const withoutPrice = renderPreviewText(renderTicket(baseData, { ...KLASSISCHE_BON_SETTINGS, showPrices: false }));
		expect(withPrice).toContain('6.50');
		expect(withoutPrice).not.toContain('6.50');
	});

	it('showWaiter=false lässt den Kellnernamen in der Metazeile weg', () => {
		const withWaiter = renderPreviewText(renderTicket(baseData, { ...KLASSISCHE_BON_SETTINGS, showWaiter: true }));
		const withoutWaiter = renderPreviewText(renderTicket(baseData, { ...KLASSISCHE_BON_SETTINGS, showWaiter: false }));
		expect(withWaiter).toContain('Christoph');
		expect(withoutWaiter).not.toContain('Christoph');
	});

	it('Kopf-/Fußtext aus den Einstellungen erscheinen, wenn gesetzt', () => {
		const ops = renderTicket(baseData, { ...KLASSISCHE_BON_SETTINGS, headerText: 'Vereinsfest 2026', footerText: 'Bis bald!' });
		const preview = renderPreviewText(ops);
		expect(preview).toContain('Vereinsfest 2026');
		expect(preview).toContain('Bis bald!');
	});

	it('endet mit Vorschub und Schnitt', () => {
		const ops = renderTicket(baseData, KLASSISCHE_BON_SETTINGS);
		expect(ops.at(-1)).toEqual({ type: 'cut' });
	});

	it('zeigt Bestell- und Druckzeitstempel getrennt', () => {
		const preview = renderPreviewText(renderTicket(baseData, KLASSISCHE_BON_SETTINGS));
		expect(preview).toContain('bestellt 05.08., 20:02');
		expect(preview).toContain('gedruckt 05.08., 20:15');
	});

	it('zeigt "gedruckt" ohne Zeit, wenn printedAt fehlt (z. B. noch nicht abgeschlossen)', () => {
		const preview = renderPreviewText(renderTicket({ ...baseData, printedAt: null }, KLASSISCHE_BON_SETTINGS));
		expect(preview).toContain('gedruckt');
		expect(preview).not.toContain('gedruckt 05.08.');
	});
	describe('Bon-Layout (Migration 0028)', () => {
		it('setzt die Zeichengröße der Kopfzeile auf den eingestellten Faktor', () => {
			// GS ! n -- der Faktor steckt als (Faktor-1) in beiden Nibbles.
			const bytes = buildEscPosBytes(
				renderTicket(baseData, { ...KLASSISCHE_BON_SETTINGS, titleSize: 3 }),
				true
			);
			expect([...bytes]).toContain(0x22); // 3-fach: ((3-1)<<4)|(3-1)
		});

		it('lässt den Artikelnamen groß setzen -- das ist die eigentliche Bitte', () => {
			const gross = renderTicket(baseData, { ...KLASSISCHE_BON_SETTINGS, productSize: 3 });
			// Die Vorschau macht Größe sichtbar (Großbuchstaben/Sperrung), damit
			// man beim Einstellen sieht, wie breit die Zeile wird.
			// Das Beispielprodukt heisst "Currywurst mit Pommes" -- bei Faktor 3
			// stellt die Vorschau gesperrt dar, damit die Breitenwirkung sichtbar
			// wird.
			expect(renderPreviewText(gross)).toContain('C U R R Y W U R S T');
		});

		it('wählt die Schriftart am Gerät (ESC M)', () => {
			const schmal = buildEscPosBytes(renderTicket(baseData, { ...KLASSISCHE_BON_SETTINGS, font: 'b' }), true);
			const folge = [...schmal];
			const i = folge.findIndex((b, k) => b === 0x1b && folge[k + 1] === 0x4d);
			expect(i, 'ESC M fehlt').toBeGreaterThanOrEqual(0);
			expect(folge[i + 2]).toBe(1); // Schrift B
		});

		it('zieht die Trennlinie über die eingestellte Papierbreite', () => {
			// Fest verdrahtete 32 Zeichen waren auf einem 80-mm-Drucker eine
			// halbe Linie.
			const schmal = renderPreviewText(
				renderTicket(baseData, { ...KLASSISCHE_BON_SETTINGS, paperWidthMm: 58 }),
				32
			);
			const breit = renderPreviewText(
				renderTicket(baseData, { ...KLASSISCHE_BON_SETTINGS, paperWidthMm: 80 }),
				48
			);
			expect(schmal).toContain('-'.repeat(32));
			expect(schmal).not.toContain('-'.repeat(33));
			expect(breit).toContain('-'.repeat(48));
		});

		it('lässt die Zeitangaben einzeln abschalten', () => {
			// Auf einem Arbeitsbon, der sofort in die Küche geht, sind zwei
			// Zeitstempel Ballast.
			const ohne = renderPreviewText(
				renderTicket(baseData, { ...KLASSISCHE_BON_SETTINGS, showOrderedAt: false, showPrintedAt: false })
			);
			expect(ohne).not.toContain('bestellt');
			expect(ohne).not.toContain('gedruckt');

			const nurBestellt = renderPreviewText(
				renderTicket(baseData, { ...KLASSISCHE_BON_SETTINGS, showOrderedAt: true, showPrintedAt: false })
			);
			expect(nurBestellt).toContain('bestellt');
			expect(nurBestellt).not.toContain('gedruckt');
		});

		it('bleibt beim bisherigen Aussehen, solange niemand etwas umstellt', () => {
			// Die Vorgabewerte bilden exakt den Bon nach, wie er vor dem Editor
			// fest verdrahtet war -- ein Update darf keinen Betrieb überraschen.
			expect(KLASSISCHE_BON_SETTINGS.titleSize).toBe(2);
			expect(KLASSISCHE_BON_SETTINGS.productSize).toBe(1);
			expect(KLASSISCHE_BON_SETTINGS.paperWidthMm).toBe(58);
			expect(KLASSISCHE_BON_SETTINGS.font).toBe('a');
		});
	});
});

describe('Bon-Sprache (Migration 0050)', () => {
	const englisch = { ...KLASSISCHE_BON_SETTINGS, language: 'en' as const };

	it('bleibt ohne Einstellung beim bisherigen deutschen Zettel', () => {
		const preview = renderPreviewText(renderTicket({ ...baseData, note: 'ohne Zwiebeln' }, KLASSISCHE_BON_SETTINGS));
		expect(preview).toContain('TISCH 4');
		expect(preview).toContain('Anmerkung: ohne Zwiebeln');
		expect(preview).toContain('bestellt 05.08., 20:02');
	});

	it('übersetzt auf Englisch nur die festen Teile -- Produkt und Anmerkung bleiben, wie eingetippt', () => {
		const preview = renderPreviewText(renderTicket({ ...baseData, note: 'ohne Zwiebeln' }, englisch));
		expect(preview).toContain('TABLE 4');
		expect(preview).toContain('Note: ohne Zwiebeln');
		expect(preview).toContain('Currywurst mit Pommes');
		expect(preview).toContain('ordered 05/08, 20:02');
		expect(preview).not.toMatch(/Tisch|Anmerkung|bestellt/i);
	});

	it('kennzeichnet einen Storno in der Bon-Sprache', () => {
		const preview = renderPreviewText(renderTicket(baseData, englisch, true));
		expect(preview).toContain('*** VOID ***');
		expect(preview).toContain('Do NOT prepare this item');
		expect(preview).toContain('*** VOIDED ***');
	});
});
