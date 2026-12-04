import { describe, expect, it } from 'vitest';
import { bloeckeLesen, bloeckeZuOps, standardBloecke, type BlockDaten, type BonBlock } from './bonBlocks.js';
import { renderPreviewText } from './escposPreview.js';
import { KLASSISCHE_BON_SETTINGS, renderTicket, type TicketData } from './renderTicket.js';

/**
 * Der Bon als Bausteinliste (Migration 0029, hands-on gewünscht 2026-08-13:
 * "ein fenster bei dem ich die einzelnen bausteine zusammenklicken kann").
 *
 * Die Liste IST das Layout -- deshalb prüft das hier vor allem zwei Dinge:
 * dass die Reihenfolge wirklich zählt, und dass eine unbearbeitete
 * Einrichtung exakt den Bon von vorher bekommt.
 */

const daten: BlockDaten = {
	tisch: 'Tisch 7',
	artikel: 'Currywurst',
	anmerkung: 'Anmerkung: extra scharf',
	preis: '6.50 EUR',
	kennung: '#A3F2 · Christoph',
	bedienung: 'Christoph',
	bestellzeit: 'bestellt 13.08., 20:00',
	druckzeit: 'gedruckt 13.08., 20:05',
	code: 'A3F2',
	station: null,
	summe: 'Summe: 6.50 EUR',
	anzahl: null,
	kurzinfo: '#A3F2 · Anna · 19:42',
	posten: [{ name: 'Currywurst', zutaten: [], anmerkung: 'extra scharf', menge: 1, betrag: 6.5 }]
};

const ticket: TicketData = {
	productName: 'Currywurst',
	note: null,
	unitPrice: 6.5,
	tableLabel: 'Tisch 7',
	waiterName: 'Christoph',
	shortLineId: 'A3F2',
	orderedAt: new Date('2026-08-13T18:00:00Z'),
	printedAt: new Date('2026-08-13T18:05:00Z')
};

function block(typ: BonBlock['typ'], extra: Partial<BonBlock> = {}): BonBlock {
	return { typ, groesse: 1, fett: false, ausrichtung: 'left', ...extra };
}

describe('Bon-Bausteine', () => {
	it('druckt in der Reihenfolge der Liste -- nicht in einer fest verdrahteten', () => {
		// Der ganze Sinn des Baukastens: Preis vor Artikel ist eine
		// zulässige Entscheidung, keine Ausnahme.
		const umgedreht = renderPreviewText(bloeckeZuOps([block('preis'), block('artikel')], daten, 32));
		expect(umgedreht.indexOf('6.50')).toBeLessThan(umgedreht.indexOf('Currywurst'));
	});

	it('lässt einen Baustein mehrfach zu', () => {
		const zweimal = renderPreviewText(bloeckeZuOps([block('tisch'), block('linie'), block('tisch')], daten, 32));
		expect(zweimal.match(/Tisch 7/g)).toHaveLength(2);
	});

	it('überspringt Bausteine ohne Inhalt, statt eine Lücke zu drucken', () => {
		// Ohne Anmerkung soll da nichts stehen -- auch keine Leerzeile.
		const ohne = renderPreviewText(bloeckeZuOps([block('artikel'), block('anmerkung')], { ...daten, anmerkung: null }, 32));
		expect(ohne.trim().split('\n')).toHaveLength(1);
	});

	it('trägt Größe, Fettschrift und Ausrichtung je Baustein', () => {
		const ops = bloeckeZuOps([block('tisch', { groesse: 3, fett: true, ausrichtung: 'center' })], daten, 32);
		expect(ops).toContainEqual({ type: 'size', value: 3 });
		expect(ops).toContainEqual({ type: 'bold', on: true });
		expect(ops).toContainEqual({ type: 'align', value: 'center' });
	});

	describe('Die übrigen ESC/POS-Auszeichnungen', () => {
		// Hands-on gewünscht 2026-08-14: "es sollen sämtliche gängige escpos
		// formatierungen möglich sein".
		it('trägt Unterstreichung, Invers und Doppeldruck je Baustein', () => {
			const ops = bloeckeZuOps([block('artikel', { unterstrichen: 2, invers: true, doppelt: true })], daten, 32);
			expect(ops).toContainEqual({ type: 'underline', value: 2 });
			expect(ops).toContainEqual({ type: 'invert', on: true });
			expect(ops).toContainEqual({ type: 'doubleStrike', on: true });
		});

		it('schaltet jede Auszeichnung hinter der Zeile wieder ab', () => {
			// Der eigentliche Fallstrick: eine offen gelassene Auszeichnung färbt
			// auf alle folgenden Zeilen ab, und das sieht man erst am Papier.
			const ops = bloeckeZuOps(
				[block('artikel', { unterstrichen: 1, invers: true, doppelt: true }), block('preis')],
				daten,
				32
			);
			const preisIndex = ops.findIndex((o) => o.type === 'text' && o.value.includes('6.50'));
			const vorPreis = ops.slice(0, preisIndex);
			expect(vorPreis).toContainEqual({ type: 'underline', value: 0 });
			expect(vorPreis).toContainEqual({ type: 'invert', on: false });
			expect(vorPreis).toContainEqual({ type: 'doubleStrike', on: false });
		});

		it('setzt die Schriftart je Baustein und danach auf die des Bons zurück', () => {
			const ops = bloeckeZuOps([block('artikel', { schrift: 'b' }), block('preis')], daten, 32, 'a');
			expect(ops).toContainEqual({ type: 'font', value: 'b' });
			// Nach dem schmalen Baustein zurück auf A -- sonst schrumpft der Rest.
			const preisIndex = ops.findIndex((o) => o.type === 'text' && o.value.includes('6.50'));
			expect(ops.slice(0, preisIndex)).toContainEqual({ type: 'font', value: 'a' });
		});

		it('lässt eine gespeicherte Liste von vor der Erweiterung unverändert drucken', () => {
			// Ohne die neuen Felder darf sich am Bon nichts ändern.
			const alt = bloeckeLesen([{ typ: 'artikel', groesse: 1, fett: true, ausrichtung: 'left' }]);
			const ops = bloeckeZuOps(alt, daten, 32);
			expect(ops.some((o) => o.type === 'underline' || o.type === 'invert' || o.type === 'doubleStrike')).toBe(false);
		});
	});

	describe('Codes', () => {
		it('verschlüsselt ohne eigenen Text die Bon-Kennung', () => {
			// Der Sinn eines Codes auf dem Abholschein: einscannen statt abtippen.
			const ops = bloeckeZuOps([block('qr'), block('barcode')], daten, 32);
			expect(ops).toContainEqual({ type: 'qr', data: 'A3F2', modul: 4 });
			expect(ops).toContainEqual({ type: 'barcode', data: 'A3F2', hoehe: 40 });
		});

		it('nimmt stattdessen den eingetragenen Text -- etwa eine Adresse', () => {
			const ops = bloeckeZuOps([block('qr', { text: 'https://prosit.example/speisekarte' })], daten, 32);
			expect(ops).toContainEqual({ type: 'qr', data: 'https://prosit.example/speisekarte', modul: 4 });
		});
	});

	it('zieht die Trennlinie über die übergebene Breite', () => {
		expect(renderPreviewText(bloeckeZuOps([block('linie')], daten, 48), 48)).toContain('-'.repeat(48));
	});

	it('wirft Unbekanntes beim Einlesen weg, statt den Druck zu sprengen', () => {
		// Die Liste kommt als JSON aus der Datenbank -- ein alter oder kaputter
		// Eintrag darf keinen Bon verhindern.
		const gelesen = bloeckeLesen([
			{ typ: 'artikel', groesse: 2, fett: true, ausrichtung: 'center' },
			{ typ: 'gibtsnicht', groesse: 1, fett: false, ausrichtung: 'left' },
			'kaputt',
			null
		]);
		expect(gelesen).toHaveLength(1);
		expect(gelesen[0].typ).toBe('artikel');
	});

	it('klemmt unsinnige Größen auf das Erlaubte', () => {
		expect(bloeckeLesen([{ typ: 'artikel', groesse: 99, fett: false, ausrichtung: 'left' }])[0].groesse).toBe(1);
	});

	describe('Vorgabeliste', () => {
		it('bildet den Bon nach, wie er vor dem Baukasten aussah', () => {
			// Ein Update darf das Papier nicht verändern: dieselbe Reihenfolge,
			// dieselben Zeilen.
			const vorgabe = renderPreviewText(renderTicket(ticket, KLASSISCHE_BON_SETTINGS), 32);
			const zeilen = vorgabe
				.split('\n')
				.map((z) => z.trim())
				.filter(Boolean);
			expect(zeilen[0]).toContain('TISCH 7'); // groß gesetzt
			expect(zeilen[1]).toBe('-'.repeat(32));
			expect(zeilen[2]).toBe('**Currywurst**');
			expect(zeilen[3]).toBe('6.50 EUR');
			expect(zeilen[4]).toBe('#A3F2 · Christoph');
			expect(zeilen[5]).toContain('bestellt');
			expect(zeilen[6]).toContain('gedruckt');
		});

		it('übernimmt Kopf- und Fußtext als Textbausteine', () => {
			const mitTexten = standardBloecke('Vereinsfest', 'Danke!');
			expect(mitTexten[0]).toMatchObject({ typ: 'text', text: 'Vereinsfest' });
			expect(mitTexten.at(-1)).toMatchObject({ typ: 'text', text: 'Danke!' });
		});

		it('lässt leere Texte ganz weg, statt leere Bausteine anzulegen', () => {
			expect(standardBloecke('', '').some((b) => b.typ === 'text')).toBe(false);
		});
	});

	it('behält den Storno-Hinweis, egal was in der Liste steht', () => {
		// Nicht als Baustein gebaut, damit ihn niemand versehentlich entfernt:
		// ein Widerruf ohne Kennzeichnung sieht aus wie ein Arbeitsauftrag.
		const leer = renderPreviewText(renderTicket(ticket, { ...KLASSISCHE_BON_SETTINGS, blocks: [] }, true), 32);
		expect(leer).toContain('STORNO');
		expect(leer).toContain('STORNIERT');
	});
});
