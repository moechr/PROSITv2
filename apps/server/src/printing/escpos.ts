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

const ESC = 0x1b;
const GS = 0x1d;

export type Align = 'left' | 'center' | 'right';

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
	| { type: 'doubleSize'; on: boolean }
	| { type: 'text'; value: string }
	| { type: 'feed'; lines: number }
	| { type: 'rule' }
	| { type: 'cut' };

export function buildEscPosBytes(ops: EscPosOp[]): Buffer {
	const chunks: Buffer[] = [];
	for (const op of ops) {
		switch (op.type) {
			case 'init':
				chunks.push(Buffer.from([ESC, 0x40]));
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
			case 'text':
				chunks.push(Buffer.from(op.value + '\n', 'latin1'));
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
