import { describe, expect, it } from 'vitest';
import { buildEscPosBytes } from './escpos.js';

describe('buildEscPosBytes', () => {
	it('wählt eine Zeichentabelle, damit Umlaute nicht der Geräte-Voreinstellung überlassen bleiben', () => {
		// Ohne ESC t bleibt es bei der Voreinstellung (bei Epson-TM meist
		// PC437), wo 0xFC kein "ü" ist -- deutsche Bons kämen dann je nach
		// Modell mit Buchstabensalat heraus.
		const bytes = buildEscPosBytes([{ type: 'init' }]);
		expect([...bytes]).toEqual([0x1b, 0x40, 0x1b, 0x74, 16]);
	});

	it('kodiert Umlaute passend zur gewählten Tabelle (WPC1252 = latin1)', () => {
		// Nur ohne asciiOnly -- sonst werden die Umlaute umgeschrieben, statt
		// als CP1252-Bytes zu gehen (siehe escposText.ts).
		const bytes = buildEscPosBytes([{ type: 'text', value: 'Grüße' }], false);
		// ü = 0xFC, ß = 0xDF in Windows-1252/latin1.
		expect(bytes.includes(0xfc)).toBe(true);
		expect(bytes.includes(0xdf)).toBe(true);
	});

	it('schreibt Umlaute standardmäßig um -- der sichere Weg auf jedem Gerät', () => {
		const bytes = buildEscPosBytes([{ type: 'text', value: 'Grüße' }]);
		expect(bytes.toString('latin1')).toContain('Gruesse');
		expect(bytes.includes(0xfc)).toBe(false);
	});

	it('init sendet ESC @', () => {
		const bytes = buildEscPosBytes([{ type: 'init' }]);
		// ESC @ steht vorn; die Zeichentabelle folgt danach, weil ESC @ eine
		// zuvor gewählte wieder verwerfen würde (siehe eigener Test oben).
		expect([...bytes].slice(0, 2)).toEqual([0x1b, 0x40]);
	});

	it('bold an/aus sendet ESC E 1 / ESC E 0', () => {
		const on = buildEscPosBytes([{ type: 'bold', on: true }]);
		const off = buildEscPosBytes([{ type: 'bold', on: false }]);
		expect([...on]).toEqual([0x1b, 0x45, 1]);
		expect([...off]).toEqual([0x1b, 0x45, 0]);
	});

	it('align center/right/left sendet ESC a 1/2/0', () => {
		expect([...buildEscPosBytes([{ type: 'align', value: 'center' }])]).toEqual([0x1b, 0x61, 1]);
		expect([...buildEscPosBytes([{ type: 'align', value: 'right' }])]).toEqual([0x1b, 0x61, 2]);
		expect([...buildEscPosBytes([{ type: 'align', value: 'left' }])]).toEqual([0x1b, 0x61, 0]);
	});

	it('text hängt einen Zeilenumbruch an', () => {
		const bytes = buildEscPosBytes([{ type: 'text', value: 'Hallo' }]);
		expect(bytes.toString('latin1')).toBe('Hallo\n');
	});

	it('cut sendet GS V 1 (partial cut)', () => {
		expect([...buildEscPosBytes([{ type: 'cut' }])]).toEqual([0x1d, 0x56, 1]);
	});

	it('underline sendet ESC - n mit der Stärke', () => {
		expect([...buildEscPosBytes([{ type: 'underline', value: 1 }])]).toEqual([0x1b, 0x2d, 1]);
		expect([...buildEscPosBytes([{ type: 'underline', value: 2 }])]).toEqual([0x1b, 0x2d, 2]);
		expect([...buildEscPosBytes([{ type: 'underline', value: 0 }])]).toEqual([0x1b, 0x2d, 0]);
	});

	it('invert sendet GS B (weiß auf schwarz)', () => {
		expect([...buildEscPosBytes([{ type: 'invert', on: true }])]).toEqual([0x1d, 0x42, 1]);
		expect([...buildEscPosBytes([{ type: 'invert', on: false }])]).toEqual([0x1d, 0x42, 0]);
	});

	it('doubleStrike sendet ESC G', () => {
		expect([...buildEscPosBytes([{ type: 'doubleStrike', on: true }])]).toEqual([0x1b, 0x47, 1]);
	});

	it('rule richtet sich nach der übergebenen Breite', () => {
		// Vorher stand hier fest 32: auf 80-mm-Papier zeigte die Vorschau eine
		// 48 Zeichen lange Linie und der Drucker machte 32.
		expect(buildEscPosBytes([{ type: 'rule', breite: 48 }]).toString('latin1')).toBe('-'.repeat(48) + '\n');
		expect(buildEscPosBytes([{ type: 'rule' }]).toString('latin1')).toBe('-'.repeat(32) + '\n');
	});

	describe('QR-Code (GS ( k)', () => {
		it('folgt der vom Standard verlangten Abfolge: Modell, Größe, Fehlerkorrektur, Daten, Druck', () => {
			// Ein einzelner Befehl reicht nicht -- fehlt einer der fünf, druckt
			// das Gerät nichts oder einen leeren Rahmen.
			const bytes = [...buildEscPosBytes([{ type: 'qr', data: 'AB', modul: 5 }])];
			expect(bytes).toEqual([
				0x1d, 0x28, 0x6b, 4, 0, 49, 65, 50, 0, // Modell 2
				0x1d, 0x28, 0x6b, 3, 0, 49, 67, 5, // Modulgröße
				0x1d, 0x28, 0x6b, 3, 0, 49, 69, 49, // Fehlerkorrektur M
				0x1d, 0x28, 0x6b, 5, 0, 49, 80, 48, 0x41, 0x42, // Daten "AB"
				0x1d, 0x28, 0x6b, 3, 0, 49, 81, 48 // drucken
			]);
		});

		it('rechnet die Längenangabe aus den Daten, nicht aus einer festen Zahl', () => {
			// pL/pH zählt cn, fn, m und die Nutzdaten -- bei falscher Länge liest
			// das Gerät den Rest des Bons als Bilddaten.
			const lang = 'https://prosit.example/bon/A3F2';
			const bytes = buildEscPosBytes([{ type: 'qr', data: lang, modul: 4 }]);
			const daten = bytes.indexOf(Buffer.from([49, 80, 48]));
			expect(bytes[daten - 2]).toBe(lang.length + 3);
		});

		it('klemmt die Modulgröße auf das, was Geräte annehmen', () => {
			expect([...buildEscPosBytes([{ type: 'qr', data: 'X', modul: 99 }])].slice(16, 17)).toEqual([16]);
		});
	});

	describe('Strichcode (GS k)', () => {
		it('sendet Höhe, Breite, Klartextlage und dann CODE39 mit Längenangabe', () => {
			const bytes = [...buildEscPosBytes([{ type: 'barcode', data: 'A3F2', hoehe: 60 }])];
			expect(bytes).toEqual([
				0x1d, 0x68, 60, // Höhe
				0x1d, 0x77, 2, // Modulbreite
				0x1d, 0x48, 2, // Klartext unter den Code
				0x1d, 0x6b, 69, 4, 0x41, 0x33, 0x46, 0x32
			]);
		});

		it('wirft Zeichen weg, die CODE39 nicht kann', () => {
			// Sonst druckt das Gerät je nach Modell Unsinn oder gar nichts.
			const bytes = buildEscPosBytes([{ type: 'barcode', data: 'a3-f2!', hoehe: 40 }]);
			expect(bytes.subarray(-5).toString('latin1')).toBe('A3-F2');
		});

		it('druckt gar nichts, wenn nichts Verwertbares übrig bleibt', () => {
			// Ein leerer Strichcode sieht nach Defekt aus.
			expect(buildEscPosBytes([{ type: 'barcode', data: '!!!', hoehe: 40 }]).length).toBe(0);
		});
	});

	it('mehrere Anweisungen werden in Reihenfolge zusammengefügt', () => {
		const bytes = buildEscPosBytes([{ type: 'init' }, { type: 'text', value: 'X' }, { type: 'cut' }]);
		expect([...bytes]).toEqual([0x1b, 0x40, 0x1b, 0x74, 16, ...Buffer.from('X\n', 'latin1'), 0x1d, 0x56, 1]);
	});
});
