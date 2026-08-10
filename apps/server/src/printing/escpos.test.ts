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

	it('mehrere Anweisungen werden in Reihenfolge zusammengefügt', () => {
		const bytes = buildEscPosBytes([{ type: 'init' }, { type: 'text', value: 'X' }, { type: 'cut' }]);
		expect([...bytes]).toEqual([0x1b, 0x40, 0x1b, 0x74, 16, ...Buffer.from('X\n', 'latin1'), 0x1d, 0x56, 1]);
	});
});
