/**
 * Anordnung der Demo-Fenster auf dem Bildschirm.
 *
 * Eigenes Modul, weil es der einzige Teil des Demo-Betriebs ist, der sich
 * ohne echte Fenster prüfen lässt (siehe layout.test.ts) -- und der einzige,
 * bei dem ein Fehler still bleibt: dass sich Fenster überlappen, sieht man
 * erst, wenn schon acht Stück offen sind.
 */
import type { WindowSpec } from './config.js';

/** Fensterrahmen eines Browserfensters (Titelleiste, Adressleiste). */
export const CHROME_H = 120;
/** Titelleiste des Emulatorfensters -- deutlich schmaler, kein Browser. */
export const EMULATOR_CHROME_H = 40;
/**
 * Luft zwischen den Fenstern. 16 px, weil Windows ein Browserfenster um rund
 * 8 px je Seite breiter macht, als angefordert wurde (unsichtbarer
 * Anfass-Rahmen; nachgemessen: 844 px statt 828). Mit weniger Abstand
 * berühren sich die Fenster tatsächlich.
 */
const GAP = 16;

/**
 * Schmaler macht Chrome ein Fenster nicht -- alles darunter wird stillschweigend
 * auf diesen Wert aufgezogen. Ohne diese Grenze rechnete die Anordnung mit
 * 301 px für die Bestellansicht, tatsächlich wurden 516 px daraus, und das
 * Fenster schob sich über seinen Nachbarn (nachgemessen 2026-08-11).
 */
const MIN_BROWSER_WIDTH = 520;
/** Der Emulator ist kein Browser und darf kleiner werden. */
const MIN_EMULATOR_WIDTH = 300;
/** Unter dieser Höhe wird jedes Fenster unbrauchbar. */
const MIN_HEIGHT = 320;

/** Größe eines Fensters bei gegebener Skalierung -- inklusive der Untergrenzen. */
function sizeOf(spec: WindowSpec, scale: number): { width: number; height: number } {
	const minWidth = spec.role === 'emulator' ? MIN_EMULATOR_WIDTH : MIN_BROWSER_WIDTH;
	return {
		// Abrunden, nicht runden: aufgerundet ragte das letzte Fenster einer
		// Zeile um ein paar Pixel über den Bildschirmrand hinaus.
		width: Math.max(minWidth, Math.floor(spec.width * scale)),
		height: Math.max(MIN_HEIGHT, Math.floor((spec.height + chromeHeight(spec)) * scale))
	};
}

/** Ein fertig berechnetes Fenster: Position und Außenmaß auf dem Bildschirm. */
export interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}

export function chromeHeight(spec: WindowSpec): number {
	return spec.role === 'emulator' ? EMULATOR_CHROME_H : CHROME_H;
}

/** Verteilt die Fenster auf `rowCount` Zeilen, möglichst gleich breit. */
function packRows(specs: WindowSpec[], rowCount: number): WindowSpec[][] {
	const totalWidth = specs.reduce((sum, s) => sum + s.width, 0);
	const target = totalWidth / rowCount;
	const rows: WindowSpec[][] = [[]];
	let acc = 0;
	for (const spec of specs) {
		// Umbrechen, sobald die halbe Fensterbreite über das Zeilenziel
		// hinausragt -- so landet ein Fenster dort, wo es am wenigsten stört.
		if (rows.length < rowCount && acc > 0 && acc + spec.width / 2 > target) {
			rows.push([]);
			acc = 0;
		}
		rows[rows.length - 1].push(spec);
		acc += spec.width;
	}
	return rows;
}

/** Passt die Aufteilung bei dieser Skalierung auf den Bildschirm? */
function fits(rows: WindowSpec[][], scale: number, screen: { width: number; height: number }): boolean {
	let totalHeight = 0;
	for (const row of rows) {
		const sizes = row.map((s) => sizeOf(s, scale));
		const rowWidth = sizes.reduce((sum, s) => sum + s.width + GAP, 0);
		if (rowWidth > screen.width) return false;
		totalHeight += Math.max(...sizes.map((s) => s.height)) + GAP;
	}
	return totalHeight <= screen.height;
}

/**
 * Größte Skalierung, bei der noch alles passt -- per Intervallhalbierung
 * gesucht statt direkt gerechnet.
 *
 * Direkt ausrechnen ginge nicht mehr, seit es Untergrenzen gibt (Chrome macht
 * ein Fenster nicht schmaler als ~500 px): ein Fenster an seiner Grenze
 * schrumpft beim Verkleinern der Skalierung nicht mehr mit, die Zeilenbreite
 * ist also keine einfache Funktion der Skalierung mehr. Monoton fallend ist
 * sie aber weiterhin -- und mehr braucht die Suche nicht.
 */
function largestFittingScale(rows: WindowSpec[][], screen: { width: number; height: number }): number {
	let lo = 0.05;
	let hi = 4;
	// 40 Halbierungen sind weit genauer als ein Bildschirmpixel.
	for (let i = 0; i < 40; i++) {
		const mid = (lo + hi) / 2;
		if (fits(rows, mid, screen)) lo = mid;
		else hi = mid;
	}
	return lo;
}

/**
 * Ordnet ALLE Fenster überschneidungsfrei auf dem Bildschirm an.
 *
 * Vorher wurden die Wunschgrößen unverändert übernommen und, wenn der Platz
 * nicht reichte, überlappend gestapelt -- bei acht Fenstern sah man dadurch
 * nie alles gleichzeitig (hands-on gemeldet, 2026-08-11: "über den gesamten
 * bildschirm angeordnet damit man alles auf einmal sieht und nicht
 * überlappend").
 *
 * Stattdessen: die Zeilenzahl durchprobieren und die nehmen, bei der die
 * Fenster am größten werden. Skaliert wird danach **einheitlich** -- so
 * bleibt das Verhältnis erhalten, das die Rollen brauchen (eine
 * Ausgabestelle rund dreimal so breit wie eine Bestellansicht). Vergrößert
 * wird dabei genauso wie verkleinert: bei wenigen Fenstern soll der
 * Bildschirm nicht halb leer bleiben.
 */
export interface Layout {
	boxes: Box[];
	/**
	 * false = auch bei kleinstmöglicher Skalierung passt es nicht. Dann sind
	 * die Untergrenzen schuld (Chrome geht nicht unter ~500 px Breite), und
	 * es hilft nur ein größerer Bildschirm oder weniger Fenster. Der Aufrufer
	 * soll das sagen, statt Fenster stillschweigend aus dem Bild zu schieben.
	 */
	fits: boolean;
}

export function layout(specs: WindowSpec[], screen: { width: number; height: number }): Layout {
	if (specs.length === 0) return { boxes: [], fits: true };

	let best: { rows: WindowSpec[][]; scale: number } | null = null;
	for (let rowCount = 1; rowCount <= specs.length; rowCount++) {
		const rows = packRows(specs, rowCount);
		// Weniger Zeilen als angefragt -- diese Aufteilung gab es schon.
		if (rows.length !== rowCount) continue;
		const scale = largestFittingScale(rows, screen);
		if (!best || scale > best.scale) best = { rows, scale };
	}

	const { rows, scale } = best!;
	const boxes = new Map<WindowSpec, Box>();
	let y = 0;
	for (const row of rows) {
		let x = 0;
		for (const spec of row) {
			const size = sizeOf(spec, scale);
			boxes.set(spec, { x, y, ...size });
			x += size.width + GAP;
		}
		y += Math.max(...row.map((s) => sizeOf(s, scale).height)) + GAP;
	}

	// In der ursprünglichen Reihenfolge zurückgeben, nicht zeilenweise -- die
	// Zuordnung Fenster/Größe läuft beim Aufrufer über den Index.
	return { boxes: specs.map((spec) => boxes.get(spec)!), fits: fits(rows, scale, screen) };
}
