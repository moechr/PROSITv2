import { describe, expect, it } from 'vitest';
import { ALPHABET, QWERTZ_ROWS, aktivePraefixe, passtZuPraefix, segmente, vorkommendeBuchstaben, woerter } from './produktsuche';

/**
 * Aus dem Mockup übertragene Wort-/Buchstabenlogik (Migration 0045) --
 * echte Artikelnamen aus apps/server/src/admin/seedDemo.ts als Grundlage,
 * dieselben, mit denen das Mockup getestet wurde.
 */
const PRODUKTNAMEN = [
	'Bier 0,5l',
	'Radler 0,5l',
	'Weizen 0,5l',
	'Spezi 0,5l',
	'Wasser 0,5l',
	'Portion Pommes',
	'Semmel',
	'Beilagen-Teller nach Wahl',
	'Currywurst mit Pommes',
	'Currywurst mit Semmel',
	'Schnitzel mit Pommes',
	'Currywurst-Teller (Semmel + Pommes)',
	'Pizza Salami',
	'Pizza Margherita',
	'Pizza Schinken',
	'Cocktail nach Wahl',
	'Longdrink nach Wahl',
	'Alkoholfreier Cocktail'
];

describe('woerter()', () => {
	it('zerlegt einen Namen in seine Wörter, auf Nicht-Buchstaben gesplittet', () => {
		expect(woerter('Currywurst-Teller (Semmel + Pommes)')).toEqual(['CURRYWURST', 'TELLER', 'SEMMEL', 'POMMES']);
	});

	it('regression: "0,5l" liefert KEIN eigenes Wort "L" -- die Literangabe ist keine eigene Bestellmöglichkeit', () => {
		// Realer Fund im Mockup: "L" fand vorher fälschlich alle 0,5-Liter-
		// Getränke, weil das L nach der Zahl als eigener Buchstabenlauf zählte.
		expect(woerter('Bier 0,5l')).toEqual(['BIER']);
		expect(woerter('Wasser 0,5l')).toEqual(['WASSER']);
	});

	it('ein Buchstabe direkt nach einem Trennzeichen (kein Digit davor) zählt weiterhin als eigenes Wort', () => {
		// Unterscheidungskraft des Fixes: nicht jeder kurze Rest fliegt raus,
		// nur einer, dem eine Ziffer unmittelbar vorausgeht.
		expect(woerter('Beilagen-Teller nach Wahl')).toEqual(['BEILAGEN', 'TELLER', 'NACH', 'WAHL']);
	});
});

describe('passtZuPraefix()', () => {
	it('trifft ein Wort mitten im Namen, nicht nur den Namensanfang', () => {
		expect(passtZuPraefix(woerter('Currywurst mit Semmel'), 'SEM')).toBe(true);
		expect(passtZuPraefix(woerter('Semmel'), 'SEM')).toBe(true);
	});

	it('leerer Präfix passt immer', () => {
		expect(passtZuPraefix(woerter('Bier 0,5l'), '')).toBe(true);
	});

	it('regression: "L" allein passt NICHT mehr auf die 0,5l-Getränke', () => {
		expect(passtZuPraefix(woerter('Bier 0,5l'), 'L')).toBe(false);
		expect(passtZuPraefix(woerter('Longdrink nach Wahl'), 'L')).toBe(true);
	});
});

describe('vorkommendeBuchstaben()', () => {
	const woerterListen = PRODUKTNAMEN.map(woerter);

	it('enthält nur Buchstaben, die tatsächlich in einem Wort vorkommen', () => {
		const vorkommend = vorkommendeBuchstaben(woerterListen);
		expect(vorkommend.has('B')).toBe(true); // Bier, Beilagen
		expect(vorkommend.has('L')).toBe(true); // Longdrink
	});

	it('Buchstaben, die in KEINEM Wort vorkommen (Q/X/V/Umlaute in dieser Speisekarte), fehlen', () => {
		const vorkommend = vorkommendeBuchstaben(woerterListen);
		for (const fehlend of ['Q', 'X', 'V', 'Ä', 'Ö', 'Ü']) {
			expect(vorkommend.has(fehlend), `${fehlend} sollte nicht vorkommen`).toBe(false);
		}
	});

	it('ist eine ECHTE Teilmenge des Alphabets für diese Speisekarte, nicht das ganze Alphabet', () => {
		const vorkommend = vorkommendeBuchstaben(woerterListen);
		expect(vorkommend.size).toBeLessThan(ALPHABET.length);
		expect(vorkommend.size).toBeGreaterThan(0);
	});
});

describe('aktivePraefixe()', () => {
	const woerterListen = PRODUKTNAMEN.map(woerter);

	it('beim leeren Präfix sind alle vorkommenden Anfangsbuchstaben aktiv', () => {
		const aktiv = aktivePraefixe(woerterListen, '');
		expect(aktiv.has('B')).toBe(true); // Bier
		expect(aktiv.has('P')).toBe(true); // Portion, Pizza
		expect(aktiv.has('L')).toBe(true); // Longdrink
	});

	it('regression: nach "L" ist NICHT mehr jeder Buchstabe eines 0,5l-Getränks aktiv -- nur die von "Longdrink"', () => {
		const aktivNachL = aktivePraefixe(woerterListen, 'L');
		// "Longdrink" ist LO... -- als nächstes ist "O" aktiv.
		expect(aktivNachL.has('O')).toBe(true);
		// Kein Getränk hat ein Wort, das mit "LI" oder "LB" (aus "0,5l" + einem
		// zweiten Buchstaben eines anderen Getränkenamens) beginnt.
		expect(aktivNachL.has('I')).toBe(false);
	});

	it('führt nie in eine Sackgasse -- jeder aktive Buchstabe hat mindestens einen echten Treffer', () => {
		let praefix = '';
		while (praefix.length < 5) {
			const aktiv = aktivePraefixe(woerterListen, praefix);
			if (aktiv.size === 0) break;
			const naechster = [...aktiv][0];
			praefix += naechster;
			expect(woerterListen.some((woerter) => woerter.some((wort) => wort.startsWith(praefix)))).toBe(true);
		}
	});
});

describe('segmente()', () => {
	it('markiert genau das Wort, das trifft, nicht den ganzen Namen', () => {
		const teile = segmente('Currywurst mit Semmel', 'SEM');
		expect(teile.find((t) => t.text === 'Semmel')?.treffer).toBe(true);
		expect(teile.find((t) => t.text === 'Currywurst')?.treffer).toBe(false);
	});

	it('ohne Präfix bleibt der ganze Name unmarkiert in einem Segment', () => {
		expect(segmente('Bier 0,5l', '')).toEqual([{ text: 'Bier 0,5l', treffer: false }]);
	});
});

describe('Umlaute ohne eigene Tasten', () => {
	it('Ä, Ö, Ü zählen als A, O, U, ß als SS', () => {
		expect(passtZuPraefix(woerter('Würstchen'), 'WU')).toBe(true);
		expect(passtZuPraefix(woerter('Öl-Brezel'), 'OL')).toBe(true);
		expect(passtZuPraefix(woerter('Käsespätzle'), 'KAS')).toBe(true);
		expect(passtZuPraefix(woerter('Weißbier'), 'WEISS')).toBe(true);
	});

	it('ausgeschriebene Umlaute werden genauso gefunden', () => {
		expect(passtZuPraefix(woerter('Wuerstchen'), 'WUR')).toBe(true);
		expect(passtZuPraefix(woerter('Wuerstchen'), 'WUE')).toBe(true);
		expect(passtZuPraefix(woerter('Bauer-Brot'), 'BAUE')).toBe(true);
	});

	it('das Alphabet und die QWERTZ-Reihen haben keine Umlaute mehr, keine Reihe hat mehr als zehn Tasten', () => {
		expect(ALPHABET.some((b) => 'ÄÖÜ'.includes(b))).toBe(false);
		expect(Math.max(...QWERTZ_ROWS.map((r) => r.length))).toBe(10);
		expect(vorkommendeBuchstaben([woerter('Würstchen mit Öl')]).has('Ü')).toBe(false);
	});

	it('die Hervorhebung kennt dieselbe Umwandlung', () => {
		const teile = segmente('Currywurst mit Würstchen', 'WUR');
		expect(teile.find((t) => t.text === 'Würstchen')?.treffer).toBe(true);
		expect(teile.find((t) => t.text === 'Currywurst')?.treffer).toBe(false);
	});
});
