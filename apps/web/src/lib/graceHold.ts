/**
 * Reine Positions-Logik fürs "kurz leeren Platz halten, dann erst
 * hochrutschen" (hands-on gemeldet, 2026-08-06): verschwindet eine Zeile/
 * Kachel aus der echten Datengrundlage (egal warum -- eigener Tap, fremde
 * Aktion, SSE-Update), soll sie NICHT sofort weichen und Nachbarn sofort
 * nachrücken lassen. Das birgt beim schnellen Hintereinander-Abhaken echte
 * Fehltipp-Gefahr: ein Finger, der schon Richtung nächstem Button unterwegs
 * ist, trifft sonst plötzlich einen Button, der gerade erst an diese Stelle
 * gerutscht ist. Stattdessen bleibt kurz eine leere Platzhalter-Fläche an
 * (ungefähr) derselben Stelle stehen, erst danach kollabiert sie sichtbar
 * (siehe `out:slide` an der Aufrufstelle).
 *
 * Getrennt von den DOM-/Timer-Aufrufern (siehe StationSummary.svelte), damit
 * sich die eigentliche "wo kommt der Platzhalter hin"-Logik ohne Timer/DOM
 * testen lässt -- dasselbe Muster wie schon bei `swipeTabs.ts`.
 */

export interface GraceHoldKeyed {
	key: string;
}

/**
 * Baut die tatsächlich anzuzeigende Liste: alle aktuell echten Einträge
 * (`real`, in ihrer aktuellen Reihenfolge -- Sortierwechsel/neue Einträge
 * wirken sich also weiterhin sofort aus) plus einen Platzhalter für jeden
 * Key, der gerade noch in seiner Halte-Frist ist (`holding`), eingefügt an
 * ungefähr der Position, die er in `previousOrder` (der Reihenfolge beim
 * letzten Durchlauf) hatte -- nicht einfach ans Ende angehängt.
 */
export function computeGraceDisplay<T extends GraceHoldKeyed>(
	real: T[],
	previousOrder: string[],
	holding: Map<string, T>
): T[] {
	const realKeys = new Set(real.map((item) => item.key));
	const next = [...real];

	for (const [key, item] of holding) {
		if (realKeys.has(key)) continue; // wieder da (z. B. Undo während der Halte-Frist) -- kein Platzhalter mehr nötig
		const oldIndex = previousOrder.indexOf(key);
		const insertAt = oldIndex < 0 ? next.length : Math.min(oldIndex, next.length);
		next.splice(insertAt, 0, item);
	}

	return next;
}

/** Welche Keys aus `previousOrder` in `real` neu fehlen -- die brauchen eine neue Halte-Frist. */
export function findNewlyVanishedKeys(real: GraceHoldKeyed[], previousOrder: string[]): string[] {
	const realKeys = new Set(real.map((item) => item.key));
	return previousOrder.filter((key) => !realKeys.has(key));
}
