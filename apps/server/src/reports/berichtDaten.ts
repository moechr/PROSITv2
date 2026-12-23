import { ortsDatum } from '../zeit.js';
import type { Verlauf, VerlaufPosition } from './buildVerlauf.js';

/**
 * Rechenteil des PDF-Berichts: derselbe Zuschnitt wie im Browser
 * (apps/web/src/lib/verlauf.ts -- Festtag bis 6 Uhr früh, Viertelstunden,
 * offene Artikel). Die beiden Pakete teilen keinen Code; wer hier eine Regel
 * ändert, ändert sie dort mit, sonst widersprechen sich Bildschirm und PDF.
 */
export const MINUTE = 60_000;
export const STUNDE = 60 * MINUTE;
export const VIERTELSTUNDE = 15 * MINUTE;
const TAGESWECHSEL = 6 * STUNDE;
const FEIN = 5 * MINUTE;

export interface StauStation {
	name: string;
	/** Platz der Station in der Liste, bestimmt die Farbe. */
	platz: number;
	werte: number[];
	max: number;
	maxUm: number;
	typisch: number | null;
	langsam: number | null;
	/** Nach Bestellzeit, nur Stunden mit Bestellungen. */
	stunden: { stunde: number; menge: number; typisch: number | null; laengste: number | null }[];
}

export interface BerichtTisch {
	name: string;
	raum: string;
	bestellungen: number[];
	wert: number;
	rang: number;
	/** Längster Abstand zwischen zwei Bestellungen, null bei nur einer. */
	pause: number | null;
}

export interface BerichtTag {
	/** Ortsdatum des Abends, "2026-06-05". */
	datum: string;
	von: number;
	bis: number;
	bestellungen: number;
	artikel: number;
	wert: number;
	/** `saeulen[viertelstunde][reihe]`, Reihe = Platz in `reihen`. */
	saeulen: number[][];
	/** Platz der Kategorie in der Speisekarte, der Reihe nach; letzter Platz = ohne Kategorie. */
	reihen: number[];
	spitze: number;
	zeitpunkte: number[];
	stau: StauStation[];
	ohneStau: string[];
	tische: BerichtTisch[];
}

export function quantil(werte: readonly number[], anteil: number): number | null {
	if (werte.length === 0) return null;
	const sortiert = [...werte].sort((a, b) => a - b);
	return sortiert[Math.min(sortiert.length - 1, Math.floor(anteil * sortiert.length))];
}

/** Glatte Achsenwerte von 0 bis knapp über `max`. */
export function achsenwerte(max: number): number[] {
	const ziel = Math.max(max, 1);
	const roh = ziel / 4;
	const zehner = 10 ** Math.floor(Math.log10(roh));
	const stufe = Math.max(1, [1, 2, 5, 10].map((k) => k * zehner).find((s) => s >= roh) ?? 10 * zehner);
	return Array.from({ length: Math.ceil(ziel / stufe) + 1 }, (_, i) => i * stufe);
}

/** Je Festtag ein Abschnitt; leer, wenn noch nichts bestellt wurde. `farben` = so viele Reihen sind unterscheidbar. */
export function berichtTage(verlauf: Verlauf, jetzt: number, farben: number): BerichtTag[] {
	const nachTag = new Map<string, VerlaufPosition[]>();
	for (const p of verlauf.positionen) {
		const datum = ortsDatum(new Date(p.bestellt - TAGESWECHSEL));
		const liste = nachTag.get(datum);
		if (liste) liste.push(p);
		else nachTag.set(datum, [p]);
	}
	return [...nachTag].sort(([a], [b]) => a.localeCompare(b)).map(([datum, positionen]) => tag(verlauf, datum, positionen, jetzt, farben));
}

function wartezeiten(positionen: VerlaufPosition[]): number[] {
	return positionen.flatMap((p) => (p.fertig === null ? [] : [p.fertig - p.bestellt]));
}

function tag(verlauf: Verlauf, datum: string, positionen: VerlaufPosition[], jetzt: number, farben: number): BerichtTag {
	const zeiten = positionen.map((p) => p.bestellt).sort((a, b) => a - b);
	const von = Math.floor(zeiten[0] / STUNDE) * STUNDE;
	const bis = (Math.floor(zeiten[zeiten.length - 1] / STUNDE) + 1) * STUNDE;

	const platz = (p: VerlaufPosition) => Math.min(p.kategorie ?? verlauf.kategorien.length, farben - 1);
	const reihen = [...new Set(positionen.map(platz))].sort((a, b) => a - b);
	const saeulen = Array.from({ length: (bis - von) / VIERTELSTUNDE }, () => reihen.map(() => 0));
	for (const p of positionen) saeulen[Math.floor((p.bestellt - von) / VIERTELSTUNDE)][reihen.indexOf(platz(p))] += p.wert;
	const summen = saeulen.map((s) => s.reduce((a, b) => a + b, 0));

	const zeitpunkte = Array.from({ length: (bis - von) / FEIN + 1 }, (_, i) => von + i * FEIN);
	const stau: StauStation[] = [];
	const ohneStau: string[] = [];
	verlauf.stationen.forEach((s, i) => {
		const eigene = positionen.filter((p) => p.station === i);
		if (eigene.length === 0) return;
		if (s.nurBon) {
			ohneStau.push(s.name);
			return;
		}
		const werte = zeitpunkte.map((z) => eigene.reduce((n, p) => (p.bestellt <= z && z < (p.fertig ?? jetzt) ? n + p.menge : n), 0));
		const max = Math.max(...werte);
		const wartet = wartezeiten(eigene);
		stau.push({
			name: s.name,
			platz: Math.min(i, farben - 1),
			werte,
			max,
			maxUm: zeitpunkte[werte.indexOf(max)],
			typisch: quantil(wartet, 0.5),
			langsam: quantil(wartet, 0.9),
			stunden: [...new Set(eigene.map((p) => Math.floor(p.bestellt / STUNDE) * STUNDE))].map((stunde) => {
				const ps = eigene.filter((p) => p.bestellt >= stunde && p.bestellt < stunde + STUNDE);
				const w = wartezeiten(ps);
				return { stunde, menge: ps.reduce((n, p) => n + p.menge, 0), typisch: quantil(w, 0.5), laengste: quantil(w, 1) };
			})
		});
	});

	return {
		datum,
		von,
		bis,
		bestellungen: new Set(positionen.map((p) => p.bestellung)).size,
		artikel: positionen.reduce((n, p) => n + p.menge, 0),
		wert: positionen.reduce((n, p) => n + p.wert, 0),
		saeulen,
		reihen,
		spitze: summen.indexOf(Math.max(...summen)),
		zeitpunkte,
		stau,
		ohneStau,
		tische: tische(verlauf, positionen)
	};
}

function tische(verlauf: Verlauf, positionen: VerlaufPosition[]): BerichtTisch[] {
	const nach = new Map<number, { zeiten: Map<number, number>; wert: number }>();
	for (const p of positionen) {
		const t = verlauf.tische[p.tisch];
		if (!t || t.direktverkauf) continue;
		let eintrag = nach.get(p.tisch);
		if (!eintrag) {
			eintrag = { zeiten: new Map(), wert: 0 };
			nach.set(p.tisch, eintrag);
		}
		eintrag.wert += p.wert;
		eintrag.zeiten.set(p.bestellung, Math.min(p.bestellt, eintrag.zeiten.get(p.bestellung) ?? Infinity));
	}
	const werte = [...nach.values()].map((e) => e.wert);
	return [...nach]
		.sort(([a], [b]) => a - b)
		.map(([i, e]) => {
			const bestellungen = [...e.zeiten.values()].sort((a, b) => a - b);
			const pausen = bestellungen.slice(1).map((z, k) => z - bestellungen[k]);
			return {
				name: verlauf.tische[i].name,
				raum: verlauf.tische[i].raum,
				bestellungen,
				wert: e.wert,
				rang: 1 + werte.filter((w) => w > e.wert).length,
				pause: pausen.length > 0 ? Math.max(...pausen) : null
			};
		});
}
