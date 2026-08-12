/**
 * Erzeugt die App-Icons unter static/ -- einmalig ausgeführt, die Ergebnisse
 * liegen im Repo (`npx tsx tools/generate-icons.mts`).
 *
 * Warum selbst gezeichnet statt einer Bilddatei aus einem Grafikprogramm: das
 * Manifest verwies auf icon-192.png/icon-512.png, die es nie gab (im echten
 * Build aufgefallen, 2026-08-12 -- der Dev-Server liefert kein Manifest aus,
 * dort fällt so etwas nicht auf). Ohne ein Icon von mindestens 192 px bietet
 * Chrome "Zum Startbildschirm hinzufügen" gar nicht erst an, und genau das ist
 * der vorgesehene Weg auf die Geräte (Ebene 9). Ein nachvollziehbares Skript
 * ohne Bildbibliothek ist hier weniger Ballast als eine Binärdatei unbekannter
 * Herkunft -- und die Icons lassen sich jederzeit in einer anderen Größe neu
 * erzeugen.
 *
 * Motiv: heller Maßkrug auf dem Grün der App (theme_color).
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GRUEN = [15, 92, 79] as const;
const HELL = [246, 247, 242] as const;

/** CRC-32 nach PNG-Spezifikation (Anhang D). */
const crcTabelle = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();

function crc32(buf: Buffer): number {
	let c = 0xffffffff;
	for (const b of buf) c = crcTabelle[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(typ: string, daten: Buffer): Buffer {
	const laenge = Buffer.alloc(4);
	laenge.writeUInt32BE(daten.length);
	const koerper = Buffer.concat([Buffer.from(typ, 'ascii'), daten]);
	const pruef = Buffer.alloc(4);
	pruef.writeUInt32BE(crc32(koerper));
	return Buffer.concat([laenge, koerper, pruef]);
}

/** RGB-Pixel (ohne Alpha, die Icons sind vollflächig) als PNG kodieren. */
function pngSchreiben(breite: number, hoehe: number, pixel: Uint8Array): Buffer {
	const roh = Buffer.alloc(hoehe * (breite * 3 + 1));
	for (let y = 0; y < hoehe; y++) {
		roh[y * (breite * 3 + 1)] = 0; // Filter "None"
		pixel.subarray(y * breite * 3, (y + 1) * breite * 3).forEach((v, i) => {
			roh[y * (breite * 3 + 1) + 1 + i] = v;
		});
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(breite, 0);
	ihdr.writeUInt32BE(hoehe, 4);
	ihdr[8] = 8; // Bittiefe
	ihdr[9] = 2; // Farbtyp: Truecolor
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(roh, { level: 9 })),
		chunk('IEND', Buffer.alloc(0))
	]);
}

/**
 * Deckungsgrad des Motivs an einer Stelle, in Einheitskoordinaten (0..1).
 * `rand` ist die freizuhaltende Zone: Android beschneidet maskierbare Icons
 * kreisförmig, dort muss das Motiv kleiner sitzen.
 */
function motiv(x: number, y: number, rand: number): number {
	// Motiv in den nutzbaren Bereich einpassen.
	const s = 1 - 2 * rand;
	const mx = (x - rand) / s;
	const my = (y - rand) / s;
	if (mx < 0 || mx > 1 || my < 0 || my > 1) return 0;

	const inRundeck = (x0: number, y0: number, x1: number, y1: number, r: number) => {
		if (mx < x0 || mx > x1 || my < y0 || my > y1) return false;
		const dx = Math.max(x0 + r - mx, 0, mx - (x1 - r));
		const dy = Math.max(y0 + r - my, 0, my - (y1 - r));
		return dx * dx + dy * dy <= r * r;
	};

	// Krugkörper.
	if (inRundeck(0.17, 0.3, 0.63, 0.85, 0.07)) return 1;

	// Henkel: offener Ring rechts am Körper.
	const hx = mx - 0.63;
	const hy = my - 0.55;
	const abstand = Math.hypot(hx, hy);
	if (hx > -0.02 && abstand <= 0.21 && abstand >= 0.13) return 1;

	// Schaumkrone: drei Kuppen über dem Körper.
	for (const [cx, cy, r] of [
		[0.25, 0.28, 0.09],
		[0.4, 0.24, 0.11],
		[0.55, 0.28, 0.09]
	]) {
		if (Math.hypot(mx - cx, my - cy) <= r) return 1;
	}
	return 0;
}

/** 4x4-Überabtastung -- ohne sie werden Henkel und Schaum treppig. */
function iconZeichnen(groesse: number, rand: number): Uint8Array {
	const pixel = new Uint8Array(groesse * groesse * 3);
	const proben = 4;
	for (let y = 0; y < groesse; y++) {
		for (let x = 0; x < groesse; x++) {
			let treffer = 0;
			for (let sy = 0; sy < proben; sy++) {
				for (let sx = 0; sx < proben; sx++) {
					treffer += motiv((x + (sx + 0.5) / proben) / groesse, (y + (sy + 0.5) / proben) / groesse, rand);
				}
			}
			const anteil = treffer / (proben * proben);
			const i = (y * groesse + x) * 3;
			for (let k = 0; k < 3; k++) pixel[i + k] = Math.round(GRUEN[k] + (HELL[k] - GRUEN[k]) * anteil);
		}
	}
	return pixel;
}

const statisch = join(dirname(fileURLToPath(import.meta.url)), '..', 'static');
mkdirSync(statisch, { recursive: true });

for (const [datei, groesse, rand] of [
	['icon-192.png', 192, 0.06],
	['icon-512.png', 512, 0.06],
	// Maskierbar: Android schneidet frei zu (Kreis, Squircle, ...). Das Motiv
	// sitzt deshalb deutlich enger, damit nichts vom Krug abgeschnitten wird.
	['icon-512-maskable.png', 512, 0.18],
	// iOS liest kein Manifest-Icon, sondern ausschließlich apple-touch-icon.
	['apple-touch-icon.png', 180, 0.06]
] as const) {
	const pfad = join(statisch, datei);
	writeFileSync(pfad, pngSchreiben(groesse, groesse, iconZeichnen(groesse, rand)));
	console.log(`geschrieben: ${pfad}`);
}
