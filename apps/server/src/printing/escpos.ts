/**
 * Minimaler ESC/POS-Befehlsbaukasten (Ebene 8). Kein fertiges Paket
 * eingebunden -- der tatsächlich benötigte Befehlssatz für einen einfachen
 * Küchen-/Ausschank-Bon ist klein genug, um ihn selbst zu bauen, statt eine
 * Abhängigkeit für ein paar Byte-Sequenzen zu ziehen. Epson-TM-Reihe
 * (Praxisnotiz aus docs/architecture.md: "meist Epson-POS-Drucker im
 * Einsatz") folgt dem ESC/POS-Standard eng genug, dass diese Befehle dort
 * unverändert funktionieren.
 *
 * Referenz: Epson ESC/POS Command Reference (öffentlich dokumentiert,
 * https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/).
 */

import { sanitizeForPrinter } from './escposText.js';

const ESC = 0x1b;
const GS = 0x1d;

/**
 * Zeichentabelle, die der Drucker verwenden soll (`ESC t n`). 16 = WPC1252
 * (Windows-1252), deckungsgleich mit dem `latin1`, in dem der Text unten
 * kodiert wird -- Umlaute und ß liegen dort auf denselben Bytes.
 *
 * Ohne diesen Befehl bleibt es bei der Voreinstellung des Geräts, und die
 * ist bei Epson-TM-Modellen üblicherweise PC437: dort ist 0xFC KEIN "ü",
 * sondern ein hochgestelltes n. Deutsche Bons kämen also je nach Modell und
 * DIP-Schalterstellung mit Buchstabensalat statt Umlauten heraus -- und das
 * fiele erst am echten Papier auf. Aufgefallen beim Gegentest mit einem
 * ESC/POS-Emulator (2026-08-10), der den Textstrom mitschreibt.
 */
const CODE_PAGE_WPC1252 = 16;

export type Align = 'left' | 'center' | 'right';

/**
 * Zeichengröße als Vielfaches der Grundgröße. ESC/POS kann laut Standard bis
 * 8, aber schon ab 4 passen auf 58 mm keine acht Zeichen mehr in eine Zeile
 * -- die Auswahl endet deshalb bei 3, damit niemand einen Bon einstellen
 * kann, der im Betrieb unbrauchbar ist.
 */
export type Groesse = 1 | 2 | 3;

/**
 * Schriftart des Druckers: 'a' ist die Standardschrift (bei Epson 12x24
 * Punkte), 'b' die schmale (9x17) -- damit passen rund ein Drittel mehr
 * Zeichen in die Zeile, dafür wird es kleiner. Mehr als diese zwei kennt
 * kaum ein Gerät.
 */
export type Schriftart = 'a' | 'b';

/**
 * Unterstreichung: 0 = aus, 1 = ein Punkt stark, 2 = zwei Punkte stark
 * (`ESC - n`). Mehr Stufen kennt der Standard nicht.
 */
export type Unterstrichen = 0 | 1 | 2;

/** Zeichen pro Zeile, je nach Papier und Schriftart -- Grundlage für Trennlinien. */
export function zeichenProZeile(papierbreiteMm: 58 | 80, schrift: Schriftart): number {
	// Praxiswerte der Epson-TM-Reihe: 58mm/Schrift A = 32, Schrift B = 42;
	// 80mm/A = 48, B = 64.
	if (papierbreiteMm === 80) return schrift === 'b' ? 64 : 48;
	return schrift === 'b' ? 42 : 32;
}

/**
 * Baut eine ESC/POS-Byte-Sequenz aus einzelnen Anweisungen zusammen --
 * bewusst als kleine Befehlsliste statt direkter String-Konkatenation, damit
 * `renderPreviewText()` (escposPreview.ts) dieselbe Liste ohne echte Bytes
 * interpretieren kann (siehe dort, der Kern des Software-Simulators).
 */
export type EscPosOp =
	| { type: 'init' }
	| { type: 'align'; value: Align }
	| { type: 'bold'; on: boolean }
	/**
	 * Zeichengröße. `doubleSize` von früher entspricht `{ size: 2 }` und
	 * bleibt als Kurzform bestehen, damit vorhandene Aufrufe unverändert
	 * weiterlaufen.
	 */
	| { type: 'doubleSize'; on: boolean }
	/**
	 * `nurHoehe`: nur die Höhe wächst, die Breite bleibt (Bausteinoption
	 * "hoch", hands-on 2026-12-04: "wichtiges groß"). So bleibt ein Artikel
	 * gut lesbar, ohne dass auf 58 mm schon nach 16 Zeichen umgebrochen wird.
	 */
	| { type: 'size'; value: Groesse; nurHoehe?: boolean }
	| { type: 'font'; value: Schriftart }
	| { type: 'underline'; value: Unterstrichen }
	/** Weiß auf Schwarz (`GS B`) -- auf Thermopapier die kräftigste Hervorhebung überhaupt. */
	| { type: 'invert'; on: boolean }
	/** Doppelanschlag (`ESC G`): etwas kräftiger als fett, auf manchen Geräten der einzige sichtbare Unterschied. */
	| { type: 'doubleStrike'; on: boolean }
	| { type: 'text'; value: string }
	| { type: 'feed'; lines: number }
	| { type: 'rule'; breite?: number }
	/** QR-Code (`GS ( k`). `modul` ist die Punktgröße je Modul, 1-16. */
	| { type: 'qr'; data: string; modul: number }
	/** Strichcode CODE39 (`GS k`). `hoehe` in Punkten. */
	| { type: 'barcode'; data: string; hoehe: number }
	/**
	 * `knapp`: `GS V 66 0` -- der Drucker schiebt selbst genau so weit vor,
	 * dass die letzte Zeile hinter dem Messer liegt, statt pauschal drei
	 * Zeilen Vorschub vor dem Schnitt (hands-on 2026-12-04: "papiersparend").
	 */
	| { type: 'cut'; knapp?: boolean };

/**
 * CODE39 kann nur Großbuchstaben, Ziffern und ein paar Sonderzeichen. Alles
 * andere wird entfernt, statt es dem Drucker zu überlassen -- der druckt sonst
 * je nach Modell einen unlesbaren oder gar keinen Code, und beides fällt erst
 * am Papier auf.
 */
export function code39Tauglich(data: string): string {
	return data
		.toUpperCase()
		.split('')
		.filter((z) => /[0-9A-Z $%+\-./]/.test(z))
		.join('');
}

/** `GS ( k`-Rahmen: pL/pH ist die Länge von (cn fn + Nutzdaten). */
function gsK(cn: number, fn: number, rest: number[]): Buffer {
	const len = rest.length + 2;
	return Buffer.from([GS, 0x28, 0x6b, len & 0xff, (len >> 8) & 0xff, cn, fn, ...rest]);
}

/**
 * QR-Code als Byte-Folge: Modell wählen, Modulgröße setzen, Fehlerkorrektur
 * setzen, Daten in den Symbolspeicher legen, drucken. Genau diese fünf
 * Schritte in dieser Reihenfolge verlangt der Standard -- ein einzelner
 * Befehl reicht nicht.
 */
function qrBytes(data: string, modul: number): Buffer {
	const nutz = Buffer.from(data, 'latin1');
	const groesse = Math.min(16, Math.max(1, Math.round(modul)));
	return Buffer.concat([
		gsK(49, 65, [50, 0]), // Modell 2
		gsK(49, 67, [groesse]), // Modulgröße
		// Fehlerkorrektur M (48=L, 49=M, 50=Q, 51=H): ein Bon wird nass, geknickt
		// und schräg gescannt -- L wäre zu wenig, H kostet unnötig Fläche.
		gsK(49, 69, [49]),
		gsK(49, 80, [48, ...nutz]), // Daten ablegen
		gsK(49, 81, [48]) // drucken
	]);
}


/**
 * `asciiOnly` schreibt Umlaute um (ä -> ae) statt sich auf die Zeichentabelle
 * des Geräts zu verlassen -- siehe escposText.ts. Zeichen, die in gar keiner
 * Tabelle existieren, werden unabhängig davon immer ersetzt.
 */
export function buildEscPosBytes(ops: EscPosOp[], asciiOnly = true): Buffer {
	const chunks: Buffer[] = [];
	for (const op of ops) {
		switch (op.type) {
			case 'init':
				// ESC @ setzt zurück -- und verwirft dabei auch eine zuvor
				// gewählte Zeichentabelle, deshalb muss ESC t danach kommen,
				// nicht davor.
				chunks.push(Buffer.from([ESC, 0x40, ESC, 0x74, CODE_PAGE_WPC1252]));
				break;
			case 'align': {
				const n = op.value === 'center' ? 1 : op.value === 'right' ? 2 : 0;
				chunks.push(Buffer.from([ESC, 0x61, n]));
				break;
			}
			case 'bold':
				chunks.push(Buffer.from([ESC, 0x45, op.on ? 1 : 0]));
				break;
			case 'doubleSize':
				// GS ! n -- Bit 0-3 Breite, Bit 4-7 Höhe; 0x11 = doppelte Breite+Höhe.
				chunks.push(Buffer.from([GS, 0x21, op.on ? 0x11 : 0x00]));
				break;
			case 'size': {
				// Dieselbe GS !-Anweisung, nur mit frei gewähltem Faktor: der Wert
				// ist (Faktor-1) in beiden Nibbles, 1 heißt also 0x00 (Grundgröße).
				// Mit `nurHoehe` bleibt das Breiten-Nibble auf 0.
				const n = op.nurHoehe ? (op.value - 1) << 4 : ((op.value - 1) << 4) | (op.value - 1);
				chunks.push(Buffer.from([GS, 0x21, n]));
				break;
			}
			case 'font':
				// ESC M n -- 0 = Schrift A, 1 = Schrift B.
				chunks.push(Buffer.from([ESC, 0x4d, op.value === 'b' ? 1 : 0]));
				break;
			case 'underline':
				// ESC - n -- 0 aus, 1 einfach, 2 doppelt stark.
				chunks.push(Buffer.from([ESC, 0x2d, op.value]));
				break;
			case 'invert':
				// GS B n -- Schwarz/Weiß getauscht.
				chunks.push(Buffer.from([GS, 0x42, op.on ? 1 : 0]));
				break;
			case 'doubleStrike':
				// ESC G n -- derselbe Text zweimal angeschlagen.
				chunks.push(Buffer.from([ESC, 0x47, op.on ? 1 : 0]));
				break;
			case 'qr':
				chunks.push(qrBytes(op.data, op.modul));
				break;
			case 'barcode': {
				const nutz = code39Tauglich(op.data);
				// Ohne verwertbare Zeichen gar nichts drucken -- ein leerer
				// Strichcode ist schlimmer als keiner: er sieht nach Fehler aus.
				if (!nutz) break;
				chunks.push(
					Buffer.from([GS, 0x68, Math.min(255, Math.max(1, Math.round(op.hoehe)))]), // GS h: Höhe
					Buffer.from([GS, 0x77, 2]), // GS w: Modulbreite
					Buffer.from([GS, 0x48, 2]), // GS H: Klartext unter den Code
					// GS k m n d1..dn, m=69 -> CODE39 mit Längenangabe. Start-/
					// Stoppzeichen (*) setzt das Gerät selbst.
					Buffer.from([GS, 0x6b, 69, nutz.length]),
					Buffer.from(nutz, 'latin1')
				);
				break;
			}
			case 'text':
				chunks.push(Buffer.from(sanitizeForPrinter(op.value, { asciiOnly }) + '\n', 'latin1'));
				break;
			case 'feed':
				chunks.push(Buffer.from([ESC, 0x64, op.lines]));
				break;
			case 'rule':
				// Die Breite kommt vom Aufrufer (Papier + Schriftart). Vorher stand
				// hier fest 32 -- auf 80-mm-Papier zeigte die Vorschau damit eine
				// 48 Zeichen lange Linie, gedruckt wurden 32. Beide Vorschau-
				// Funktionen rechneten von Anfang an mit `breite`, nur der echte
				// Druck nicht.
				chunks.push(Buffer.from('-'.repeat(op.breite ?? 32) + '\n', 'latin1'));
				break;
			case 'cut':
				// GS V 1 -- Partial Cut, gängigster Wert bei Epson-TM-Geräten.
				// GS V 66 n -- vorschieben bis zur Schnittkante (+ n Punkte), dann
				// Partial Cut. Der Vorschub davor entfällt dann (siehe renderBon).
				chunks.push(op.knapp ? Buffer.from([GS, 0x56, 66, 0]) : Buffer.from([GS, 0x56, 1]));
				break;
		}
	}
	return Buffer.concat(chunks);
}
