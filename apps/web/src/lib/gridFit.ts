/**
 * Reine Layout-Berechnung fürs Kachel-Raster der Kiosk-"Gesamt"-Ansicht
 * (hands-on gemeldet, 2026-08-06: "warum werden die Kacheln nicht so
 * umgelegt, dass diese maximiert die gesamte Darstellungsfläche einnehmen?").
 * Die feste `minmax(20rem, 1fr)`-Spaltenbreite (vorheriger Stand) nutzte bei
 * wenigen Kacheln nur einen Bruchteil der Fläche, der Rest blieb schlicht
 * leer -- diese Funktion sucht stattdessen die Spaltenzahl, die die
 * verfügbare Breite×Höhe für die tatsächliche Kachelanzahl am besten
 * ausfüllt (maximale Kachelfläche), ohne dabei extrem schmale/hohe Kacheln
 * zuzulassen (Straf-Term gegen ein Ziel-Seitenverhältnis).
 *
 * Getrennt von DOM/ResizeObserver (siehe StationSummary.svelte), damit sich
 * die eigentliche Rechenlogik ohne echtes Layout testen lässt -- dasselbe
 * Muster wie schon bei `graceHold.ts`/`swipeTabs.ts`.
 */

export interface GridFitResult {
	columns: number;
	rows: number;
	tileWidth: number;
	tileHeight: number;
	/**
	 * Faktor für die Schriftgröße von Menge/Name/Wartezeit IN der Kachel
	 * (hands-on gemeldet, 2026-09-01, per Screenshot: "die
	 * schriftgrößenaussnutzung der gesamtansicht ist immer noch nicht
	 * maximiert" -- wenige Positionen auf einem breiten Monitor ergaben zwar
	 * schon vorher große, flächenmaximierte Kacheln, der TEXT darin blieb
	 * aber auf einer festen rem-Größe stehen und ließ oberhalb des
	 * Abhak-Knopfs viel Kachel ungenutzt leer). `1` entspricht der bisherigen
	 * festen Größe bei einer Kachel von `BASELINE_TILE_HEIGHT`/
	 * `BASELINE_TILE_WIDTH` -- also genau dem Wert, für den die bisherigen
	 * `rem`-Zahlen in StationSummary.svelte ursprünglich gewählt wurden
	 * (11rem Mindesthöhe, minTileWidth × targetAspectRatio als Breite dazu).
	 * Über BEIDE Kachelmaße berechnet (nicht nur die Höhe), sonst bekäme eine
	 * zwar hohe, aber schmale Kachel Text, der seitlich nicht mehr passt.
	 */
	contentScale: number;
}

export interface GridFitOptions {
	/** Kacheln sollen nie schmaler als das werden, sonst wird Text/der Abhak-Button unbrauchbar eng. */
	minTileWidth?: number;
	/** Breite/Höhe-Zielverhältnis pro Kachel -- die bisherige Kartenoptik war deutlich breiter als hoch. */
	targetAspectRatio?: number;
}

const DEFAULT_MIN_TILE_WIDTH = 200;
const DEFAULT_TARGET_ASPECT_RATIO = 1.6;
/** Referenzhöhe, für die die bisherigen festen `rem`-Schriftgrößen passten -- der alte `11rem`-Fallback-Wert. */
const BASELINE_TILE_HEIGHT = 176;
/** Nie kleiner als das (auch bei sehr vielen Positionen bleibt der Text lesbar) und nie größer als das (sonst wirkt eine einzelne Position auf einem großen Monitor lächerlich überdimensioniert). */
const MIN_CONTENT_SCALE = 0.75;
const MAX_CONTENT_SCALE = 2.2;

function computeContentScale(tileWidth: number, tileHeight: number, minTileWidth: number, targetAspectRatio: number): number {
	const baselineWidth = minTileWidth * targetAspectRatio;
	// Kleinere der beiden Achsen entscheidet -- eine Kachel, die nur in EINER
	// Richtung wächst, soll den Text nicht über die andere, unveränderte
	// Richtung hinausschießen lassen.
	const scale = Math.min(tileHeight / BASELINE_TILE_HEIGHT, tileWidth / baselineWidth);
	return Math.min(MAX_CONTENT_SCALE, Math.max(MIN_CONTENT_SCALE, scale));
}

export function computeGridFit(
	itemCount: number,
	containerWidth: number,
	containerHeight: number,
	options: GridFitOptions = {}
): GridFitResult {
	const minTileWidth = options.minTileWidth ?? DEFAULT_MIN_TILE_WIDTH;
	const targetAspectRatio = options.targetAspectRatio ?? DEFAULT_TARGET_ASPECT_RATIO;

	if (itemCount <= 0 || containerWidth <= 0 || containerHeight <= 0) {
		return {
			columns: 1,
			rows: Math.max(itemCount, 0),
			tileWidth: containerWidth,
			tileHeight: containerHeight,
			contentScale: 1
		};
	}

	const maxColumns = Math.max(1, Math.min(itemCount, Math.floor(containerWidth / minTileWidth)));

	let best: GridFitResult = {
		columns: 1,
		rows: itemCount,
		tileWidth: containerWidth,
		tileHeight: containerHeight / itemCount,
		contentScale: computeContentScale(containerWidth, containerHeight / itemCount, minTileWidth, targetAspectRatio)
	};
	let bestScore = -Infinity;

	for (let columns = 1; columns <= maxColumns; columns++) {
		const rows = Math.ceil(itemCount / columns);
		const tileWidth = containerWidth / columns;
		const tileHeight = containerHeight / rows;
		const ratio = tileWidth / tileHeight;
		// Je weiter das tatsächliche Verhältnis vom Ziel abweicht, desto mehr
		// wird die reine Flächen-Maximierung bestraft -- verhindert z. B. eine
		// einzelne, bildschirmbreite aber hauchdünne Kachel bei wenigen
		// Einträgen auf einem sehr breiten Monitor.
		const ratioPenalty = Math.abs(Math.log(ratio / targetAspectRatio));
		const area = tileWidth * tileHeight;
		const score = area - ratioPenalty * area * 0.35;
		if (score > bestScore) {
			bestScore = score;
			best = {
				columns,
				rows,
				tileWidth,
				tileHeight,
				contentScale: computeContentScale(tileWidth, tileHeight, minTileWidth, targetAspectRatio)
			};
		}
	}

	return best;
}
