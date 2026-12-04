import { code39Tauglich, type Align, type EscPosOp, type Groesse, type Schriftart, type Unterstrichen } from './escpos.js';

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
	/**
	 * Codes sind keine Textzeilen: der Client zeichnet ein Feld in der Größe,
	 * die der Code auf dem Papier einnimmt, mit den verschlüsselten Daten
	 * darunter. Ein echtes QR-Bild wäre eine Genauigkeit, die die Vorschau
	 * nicht halten kann -- was zählt, ist "steht da einer, wie groß, mit
	 * welchem Inhalt".
	 */
	art: 'text' | 'linie' | 'leer' | 'qr' | 'barcode';
	unterstrichen: Unterstrichen;
	invers: boolean;
	doppelt: boolean;
	schrift: Schriftart;
	/** Nur die Höhe ist vergrößert, die Breite nicht (Bausteinoption "hoch"). */
	nurHoch: boolean;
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
	let unterstrichen: Unterstrichen = 0;
	let invers = false;
	let doppelt = false;
	let schrift: Schriftart = 'a';
	let nurHoch = false;

	/** Eine Zeile mit dem gerade gültigen Zustand -- Abweichungen als Argument. */
	function zeile(text: string, art: VorschauZeile['art'], abweichung: Partial<VorschauZeile> = {}): VorschauZeile {
		return {
			text,
			groesse,
			fett: bold,
			ausrichtung: align,
			art,
			unterstrichen,
			invers,
			doppelt,
			schrift,
			nurHoch,
			...abweichung
		};
	}

	for (const op of ops) {
		switch (op.type) {
			case 'init':
				// ESC @ setzt alles zurück -- sonst schleppt die Vorschau eine
				// Auszeichnung über den Bon-Anfang hinweg mit.
				align = 'left';
				bold = false;
				groesse = 1;
				unterstrichen = 0;
				invers = false;
				doppelt = false;
				schrift = 'a';
				nurHoch = false;
				break;
			case 'align':
				align = op.value;
				break;
			case 'bold':
				bold = op.on;
				break;
			case 'doubleSize':
				groesse = op.on ? 2 : 1;
				nurHoch = false;
				break;
			case 'size':
				groesse = op.value;
				nurHoch = op.value > 1 && op.nurHoehe === true;
				break;
			case 'font':
				schrift = op.value;
				break;
			case 'underline':
				unterstrichen = op.value;
				break;
			case 'invert':
				invers = op.on;
				break;
			case 'doubleStrike':
				doppelt = op.on;
				break;
			case 'text':
				zeilen.push(zeile(op.value, 'text'));
				break;
			case 'qr':
				// Die Modulgröße bestimmt die Kantenlänge auf dem Papier -- als
				// Größe 1-3 zurückgerechnet, damit die Darstellung sie zeigen kann.
				zeilen.push(zeile(op.data, 'qr', { groesse: klemme(Math.round(op.modul / 4)) }));
				break;
			case 'barcode': {
				// Denselben Filter wie der Druck anwenden: was das Gerät wegwirft,
				// darf die Vorschau nicht zeigen.
				const nutz = code39Tauglich(op.data);
				if (nutz) zeilen.push(zeile(nutz, 'barcode', { groesse: klemme(Math.round(op.hoehe / 40)) }));
				break;
			}
			case 'rule':
				zeilen.push(
					zeile('-'.repeat(op.breite ?? zeilenbreite), 'linie', {
						groesse: 1,
						fett: false,
						ausrichtung: 'left',
						unterstrichen: 0,
						invers: false,
						doppelt: false
					})
				);
				break;
			case 'feed':
				for (let i = 0; i < op.lines; i++) {
					zeilen.push(
						zeile('', 'leer', {
							groesse: 1,
							fett: false,
							ausrichtung: 'left',
							unterstrichen: 0,
							invers: false,
							doppelt: false
						})
					);
				}
				break;
		}
	}
	return zeilen;
}

function klemme(wert: number): Groesse {
	return wert >= 3 ? 3 : wert === 2 ? 2 : 1;
}

export function renderPreviewText(ops: EscPosOp[], zeilenbreite = STANDARD_BREITE): string {
	const lines: string[] = [];
	let align: Align = 'left';
	let bold = false;
	let groesse: Groesse = 1;
	let unterstrichen: Unterstrichen = 0;
	let invers = false;
	// "hoch" macht die Zeile nicht breiter -- in der Klartext-Skizze bleibt sie
	// deshalb wie in Grundgröße, nur fett/invers zeigen sich.
	let nurHoch = false;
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
		if (groesse === 2 && !nurHoch) text = text.toUpperCase();
		if (groesse >= 3 && !nurHoch) text = text.toUpperCase().split('').join(' ');
		if (bold) text = `**${text}**`;
		// Auszeichnungen, die es im Klartext nicht gibt, als Marker -- wie schon
		// bei fett. Diese Vorschau bleibt eine Skizze; die tatsächliche
		// Darstellung liefert renderPreviewLines().
		if (unterstrichen) text = `_${text}_`;
		if (invers) text = `[${text}]`;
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
				nurHoch = false;
				break;
			case 'size':
				groesse = op.value;
				nurHoch = op.value > 1 && op.nurHoehe === true;
				break;
			case 'font':
				// Für die Klartext-Vorschau ohne Belang -- die Breite steckt in
				// `zeilenbreite`, die der Aufrufer aus Papier und Schrift bildet.
				break;
			case 'underline':
				unterstrichen = op.value;
				break;
			case 'invert':
				invers = op.on;
				break;
			case 'doubleStrike':
				// Im Klartext nicht von fett zu unterscheiden -- ein eigener Marker
				// würde mehr Genauigkeit vortäuschen als die Skizze hat.
				break;
			case 'text':
				pushLine(op.value);
				break;
			case 'qr':
				lines.push(`[QR: ${op.data}]`);
				break;
			case 'barcode': {
				const nutz = code39Tauglich(op.data);
				if (nutz) lines.push(`[Strichcode: ${nutz}]`);
				break;
			}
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
