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
	| { type: 'size'; value: Groesse }
	| { type: 'font'; value: Schriftart }
	| { type: 'text'; value: string }
	| { type: 'feed'; lines: number }
	| { type: 'rule'; breite?: number }
	| { type: 'cut' };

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
				const n = ((op.value - 1) << 4) | (op.value - 1);
				chunks.push(Buffer.from([GS, 0x21, n]));
				break;
			}
			case 'font':
				// ESC M n -- 0 = Schrift A, 1 = Schrift B.
				chunks.push(Buffer.from([ESC, 0x4d, op.value === 'b' ? 1 : 0]));
				break;
			case 'text':
				chunks.push(Buffer.from(sanitizeForPrinter(op.value, { asciiOnly }) + '\n', 'latin1'));
				break;
			case 'feed':
				chunks.push(Buffer.from([ESC, 0x64, op.lines]));
				break;
			case 'rule':
				chunks.push(Buffer.from('-'.repeat(32) + '\n', 'latin1'));
				break;
			case 'cut':
				// GS V 1 -- Partial Cut, gängigster Wert bei Epson-TM-Geräten.
				chunks.push(Buffer.from([GS, 0x56, 1]));
				break;
		}
	}
	return Buffer.concat(chunks);
}
