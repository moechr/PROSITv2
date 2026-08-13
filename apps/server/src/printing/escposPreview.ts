import type { Align, EscPosOp, Groesse } from './escpos.js';

const STANDARD_BREITE = 32; // 58mm, Schrift A -- Vorgabe, wenn der Aufrufer nichts sagt.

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
/** Eine Zeile der Vorschau, so wie sie gedruckt würde -- Grundlage für die Darstellung im Browser. */
export interface VorschauZeile {
	text: string;
	groesse: Groesse;
	fett: boolean;
	ausrichtung: Align;
	/** Trennlinien und Leerzeilen sind keine Textzeilen -- der Client stellt sie anders dar. */
	art: 'text' | 'linie' | 'leer';
}

/**
 * Dieselbe Befehlsliste, aber als STRUKTUR statt als Text: Größe, Fettschrift
 * und Ausrichtung bleiben erhalten, statt in Sternchen und Großbuchstaben
 * übersetzt zu werden.
 *
 * Der Grund (hands-on gemeldet, 2026-08-13: "warum wird die bon vorschau im
 * browser ... nicht korrekt gerendert?"): die Klartext-Vorschau war nie eine
 * Darstellung des Bons, sondern eine Skizze seines Inhalts. Für "stimmt die
 * Reihenfolge" reichte das; für einen Editor, in dem man Größen einstellt,
 * nicht -- dort will man sehen, wie das Papier aussieht.
 */
export function renderPreviewLines(ops: EscPosOp[], zeilenbreite = STANDARD_BREITE): VorschauZeile[] {
	const zeilen: VorschauZeile[] = [];
	let align: Align = 'left';
	let bold = false;
	let groesse: Groesse = 1;

	for (const op of ops) {
		switch (op.type) {
			case 'align':
				align = op.value;
				break;
			case 'bold':
				bold = op.on;
				break;
			case 'doubleSize':
				groesse = op.on ? 2 : 1;
				break;
			case 'size':
				groesse = op.value;
				break;
			case 'text':
				zeilen.push({ text: op.value, groesse, fett: bold, ausrichtung: align, art: 'text' });
				break;
			case 'rule':
				zeilen.push({
					text: '-'.repeat(op.breite ?? zeilenbreite),
					groesse: 1,
					fett: false,
					ausrichtung: 'left',
					art: 'linie'
				});
				break;
			case 'feed':
				for (let i = 0; i < op.lines; i++) {
					zeilen.push({ text: '', groesse: 1, fett: false, ausrichtung: 'left', art: 'leer' });
				}
				break;
		}
	}
	return zeilen;
}

export function renderPreviewText(ops: EscPosOp[], zeilenbreite = STANDARD_BREITE): string {
	const lines: string[] = [];
	let align: Align = 'left';
	let bold = false;
	let groesse: Groesse = 1;
	const LINE_WIDTH = zeilenbreite;

	function pushLine(raw: string) {
		// Erst die Größe, dann die Fett-Markierung: andersherum wanderten die
		// Sternchen mit in die Sperrung ("* * T I S C H") und die Zeile war
		// nicht mehr lesbar.
		let text = raw;
		// Größere Schrift heißt: weniger Zeichen passen in dieselbe Zeile.
		// Die Vorschau zeigt das, indem sie den Text in Großbuchstaben und mit
		// Sperrung darstellt -- kein pixelgenaues Abbild, aber die Zeile wird
		// sichtbar breiter, und genau darum geht es beim Einstellen.
		if (groesse === 2) text = text.toUpperCase();
		if (groesse >= 3) text = text.toUpperCase().split('').join(' ');
		if (bold) text = `**${text}**`;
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
				groesse = op.on ? 2 : 1;
				break;
			case 'size':
				groesse = op.value;
				break;
			case 'font':
				// Für die Klartext-Vorschau ohne Belang -- die Breite steckt in
				// `zeilenbreite`, die der Aufrufer aus Papier und Schrift bildet.
				break;
			case 'text':
				pushLine(op.value);
				break;
			case 'rule':
				lines.push('-'.repeat(op.breite ?? LINE_WIDTH));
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
