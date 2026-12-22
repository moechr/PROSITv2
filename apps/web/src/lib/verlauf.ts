import type { VerlaufPosition, VerlaufTisch } from './admin/api';

/** Rechenteil von "Verlauf" und "Tische" in der Auswertung, ohne DOM und Texte. */

export const MINUTE = 60_000;
export const STUNDE = 60 * MINUTE;
export const VIERTELSTUNDE = 15 * MINUTE;

/** Ein Fest geht über Mitternacht: Bis 6 Uhr früh zählt alles zum Vorabend. */
const TAGESWECHSEL = 6 * STUNDE;

/** Beginn des Festtags (Ortszeit) als Schlüssel, z. B. für die Tagesauswahl. */
export function festtag(zeitpunkt: number): number {
	const d = new Date(zeitpunkt - TAGESWECHSEL);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function festtage(positionen: readonly VerlaufPosition[]): number[] {
	return [...new Set(positionen.map((p) => festtag(p.bestellt)))].sort((a, b) => a - b);
}

export interface Zeitraum {
	von: number;
	bis: number;
}

/** Volle Stunden um die erste und letzte Bestellung. */
export function zeitraum(positionen: readonly VerlaufPosition[]): Zeitraum {
	let erste = Infinity;
	let letzte = -Infinity;
	for (const p of positionen) {
		erste = Math.min(erste, p.bestellt);
		letzte = Math.max(letzte, p.bestellt);
	}
	return { von: Math.floor(erste / STUNDE) * STUNDE, bis: (Math.floor(letzte / STUNDE) + 1) * STUNDE };
}

/** Summe je Viertelstunde und Reihe: `ergebnis[viertelstunde][reihe]`. */
export function jeViertelstunde(
	positionen: readonly VerlaufPosition[],
	{ von, bis }: Zeitraum,
	reihen: number,
	reiheVon: (p: VerlaufPosition) => number,
	wertVon: (p: VerlaufPosition) => number
): number[][] {
	const ergebnis = Array.from({ length: Math.ceil((bis - von) / VIERTELSTUNDE) }, () => Array<number>(reihen).fill(0));
	for (const p of positionen) ergebnis[Math.floor((p.bestellt - von) / VIERTELSTUNDE)][reiheVon(p)] += wertVon(p);
	return ergebnis;
}

/** Bestellte, noch nicht fertige Artikel zu jedem der `zeitpunkte`. Was nie fertig gemeldet wurde, zählt bis `jetzt`. */
export function offeneArtikel(positionen: readonly VerlaufPosition[], zeitpunkte: readonly number[], jetzt: number): number[] {
	return zeitpunkte.map((z) => positionen.reduce((n, p) => (p.bestellt <= z && z < (p.fertig ?? jetzt) ? n + p.menge : n), 0));
}

/** Der Wert, unter dem `anteil` aller Werte liegen (0.5 = Median). */
export function quantil(werte: readonly number[], anteil: number): number | null {
	if (werte.length === 0) return null;
	const sortiert = [...werte].sort((a, b) => a - b);
	return sortiert[Math.min(sortiert.length - 1, Math.floor(anteil * sortiert.length))];
}

/** Wartezeiten in ms, nur Positionen mit Fertigmeldung. */
export function wartezeiten(positionen: readonly VerlaufPosition[]): number[] {
	return positionen.filter((p) => p.fertig !== null).map((p) => p.fertig! - p.bestellt);
}

export interface TischZeile {
	index: number;
	name: string;
	raum: string;
	/** Zeitpunkte der Bestellungen, aufsteigend. */
	bestellungen: number[];
	wert: number;
	/** Längster Abstand zwischen zwei Bestellungen in ms, null bei nur einer. */
	pause: number | null;
}

/**
 * Je Tisch mit Bestellungen eine Zeile, in der Reihenfolge der Tischliste.
 * Direktverkauf ist kein Tisch. Eine Verweildauer gibt es bewusst nicht: Bei
 * Sofortabrechnung ist ständig "alles bezahlt", ein Gästewechsel ist daran
 * nicht zu erkennen.
 */
export function tischZeilen(positionen: readonly VerlaufPosition[], tische: readonly VerlaufTisch[]): TischZeile[] {
	const nach = new Map<number, { zeiten: Map<number, number>; wert: number }>();
	for (const p of positionen) {
		const tisch = tische[p.tisch];
		if (!tisch || tisch.direktverkauf) continue;
		let eintrag = nach.get(p.tisch);
		if (!eintrag) nach.set(p.tisch, (eintrag = { zeiten: new Map(), wert: 0 }));
		eintrag.wert += p.wert;
		eintrag.zeiten.set(p.bestellung, Math.min(p.bestellt, eintrag.zeiten.get(p.bestellung) ?? Infinity));
	}
	return [...nach]
		.sort(([a], [b]) => a - b)
		.map(([index, { zeiten, wert }]) => {
			const bestellungen = [...zeiten.values()].sort((a, b) => a - b);
			const pausen = bestellungen.slice(1).map((z, i) => z - bestellungen[i]);
			return { index, name: tische[index].name, raum: tische[index].raum, bestellungen, wert, pause: pausen.length > 0 ? Math.max(...pausen) : null };
		});
}

/** Glatte Achsenwerte von 0 bis knapp über `max`. */
export function achsenwerte(max: number): number[] {
	const roh = Math.max(max, 1) / 4;
	const zehner = 10 ** Math.floor(Math.log10(roh));
	const stufe = Math.max(1, [1, 2, 5, 10].map((k) => k * zehner).find((s) => s >= roh) ?? 10 * zehner);
	return Array.from({ length: Math.ceil(Math.max(max, 1) / stufe) + 1 }, (_, i) => i * stufe);
}

/** Stundenmarken, ausgedünnt, damit jede Beschriftung `platz` Pixel bekommt. */
export function stundenmarken({ von, bis }: Zeitraum, breite: number, platz: number): number[] {
	const stunden = (bis - von) / STUNDE;
	const passend = Math.max(1, Math.floor(breite / platz));
	const schritt = [1, 2, 3, 4, 6, 12, 24].find((s) => stunden / s <= passend) ?? 24;
	return Array.from({ length: Math.floor(stunden / schritt) + 1 }, (_, i) => von + i * schritt * STUNDE);
}
