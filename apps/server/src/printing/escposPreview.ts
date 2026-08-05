import type { Align, EscPosOp } from './escpos.js';

const LINE_WIDTH = 32; // typische Zeichenbreite eines 58mm-Bondruckers, Praxiswert für die Vorschau.

/**
 * Software-Simulator (Ebene 8 "virtuelle Testumgebung"): rendert dieselbe
 * Befehlsliste, die `buildEscPosBytes()` in echte Bytes für einen realen
 * Epson-Drucker übersetzt, stattdessen als Klartext-Vorschau -- exakt was
 * gedruckt würde, ohne dafür Papier zu verbrauchen oder echte Hardware zu
 * brauchen. Zeigt Fett/Ausrichtung/Größe als einfache Textmarker (**fett**,
 * Einrückung für Zentrierung/Rechtsbündig) statt echtem Rendering -- reicht
 * für "stimmt der Inhalt/die Reihenfolge", ist kein Pixel-genauer Vorschau-
 * Renderer.
 */
export function renderPreviewText(ops: EscPosOp[]): string {
	const lines: string[] = [];
	let align: Align = 'left';
	let bold = false;
	let big = false;

	function pushLine(raw: string) {
		let text = raw;
		if (bold) text = `**${text}**`;
		if (big) text = text.toUpperCase();
		if (align === 'center') {
			const pad = Math.max(0, Math.floor((LINE_WIDTH - text.length) / 2));
			text = ' '.repeat(pad) + text;
		} else if (align === 'right') {
			const pad = Math.max(0, LINE_WIDTH - text.length);
			text = ' '.repeat(pad) + text;
		}
		lines.push(text);
	}

	for (const op of ops) {
		switch (op.type) {
			case 'align':
				align = op.value;
				break;
			case 'bold':
				bold = op.on;
				break;
			case 'doubleSize':
				big = op.on;
				break;
			case 'text':
				pushLine(op.value);
				break;
			case 'rule':
				lines.push('-'.repeat(LINE_WIDTH));
				break;
			case 'feed':
				for (let i = 0; i < op.lines; i++) lines.push('');
				break;
			case 'cut':
				lines.push('✂ - - - - - - - - - - - - - - -');
				break;
			case 'init':
				break;
		}
	}
	return lines.join('\n');
}
