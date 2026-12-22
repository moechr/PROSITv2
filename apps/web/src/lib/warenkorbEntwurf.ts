import type { CartLine } from './cart';

/**
 * Angefangener, noch nicht abgeschickter Warenkorb je Tisch im localStorage.
 *
 * Ursprünglicher Zweck (unverändert): Ein Neuladen mitten in der
 * Zusammenstellung (Absturz, App vom Betriebssystem beendet, versehentliches
 * Neuladen) soll den Warenkorb nicht wortlos verwerfen.
 *
 * **Warum es mehr als ein Array braucht** (Feedback Weihnachtsfeier
 * 2026-12-19: "Artikel im Warenkorb, die ich nicht bestellt habe"): Bis dahin
 * lag unter `prosit-cart-draft-<tischId>` nur die Zeilenliste, gelöscht erst,
 * wenn der Warenkorb leer wurde. Wer einen Tisch ohne Abschicken verließ,
 * ließ den Entwurf still auf dem Handy liegen -- ohne Ablaufdatum, ohne Bezug
 * zur Person und zum Fest. Öffnete später jemand denselben Tisch (Stunden
 * später, andere Person, sogar ein anderes Fest: die Tisch-IDs überleben
 * "Nächstes Fest vorbereiten"), standen die alten Artikel kommentarlos im
 * Warenkorb.
 *
 * Deshalb jetzt mit Person, Fest und Zeitpunkt der letzten Änderung:
 * - fremde Person oder anderes Fest -> verwerfen,
 * - frisch (bis `FRISCH_MS`) -> still laden wie bisher,
 * - älter -> NICHT still laden, sondern anbieten ("übernehmen/verwerfen").
 *
 * Bewusst reine Funktionen ohne Svelte-Zustand: die Tischseite, das
 * automatische App-Update (appUpdate.ts) und Abmelden/Personenwechsel teilen
 * sich dasselbe Format.
 */

export const ENTWURF_PRAEFIX = 'prosit-cart-draft-';

/** Bis hierher gilt ein Entwurf als "gerade eben" (Neuladen, App neu gestartet). */
export const FRISCH_MS = 15 * 60_000;

export interface Entwurf {
	v: 2;
	/** Angemeldete Person: `staffId`, sonst der frei eingegebene Name (Anmeldung ohne Personalliste). */
	person: string | null;
	/** Fest, zu dem der Entwurf gehört. `null`, wenn beim Speichern noch unbekannt. */
	eventId: string | null;
	/** Letzte Änderung, ms seit Epoch. */
	geaendertAm: number;
	zeilen: CartLine[];
}

export interface Kontext {
	person: string | null;
	eventId: string | null;
	jetzt: number;
}

export type Bewertung =
	| { art: 'keiner' }
	| { art: 'frisch'; zeilen: CartLine[] }
	| { art: 'alt'; zeilen: CartLine[]; geaendertAm: number }
	| { art: 'verwerfen' };

export function entwurfErstellen(zeilen: CartLine[], k: Kontext): Entwurf {
	return { v: 2, person: k.person, eventId: k.eventId, geaendertAm: k.jetzt, zeilen };
}

/** Wie geht die Tischseite mit dem gespeicherten Rohwert um? */
export function entwurfBewerten(roh: string | null, k: Kontext): Bewertung {
	if (!roh) return { art: 'keiner' };
	let daten: unknown;
	try {
		daten = JSON.parse(roh);
	} catch {
		return { art: 'verwerfen' };
	}
	// Altes Format (nur die Zeilen): Herkunft unbekannt -- genau die
	// liegengebliebenen Entwürfe, um die es geht. Ein noch laufender Entwurf
	// kann beim Umstieg nicht betroffen sein: das automatische Update wartet,
	// solange einer liegt (appUpdate.ts).
	if (!daten || typeof daten !== 'object' || Array.isArray(daten)) return { art: 'verwerfen' };
	const e = daten as Partial<Entwurf>;
	if (e.v !== 2 || !Array.isArray(e.zeilen) || typeof e.geaendertAm !== 'number') return { art: 'verwerfen' };
	if (e.zeilen.length === 0) return { art: 'verwerfen' };
	if ((e.person ?? null) !== k.person) return { art: 'verwerfen' };
	// Fest nur vergleichen, wenn beide Seiten es kennen -- ohne geladenen
	// Katalog (Kaltstart offline) soll ein frischer Entwurf nicht verloren gehen.
	if (e.eventId && k.eventId && e.eventId !== k.eventId) return { art: 'verwerfen' };
	if (k.jetzt - e.geaendertAm <= FRISCH_MS) return { art: 'frisch', zeilen: e.zeilen };
	return { art: 'alt', zeilen: e.zeilen, geaendertAm: e.geaendertAm };
}

/**
 * Hält ein Entwurf das automatische App-Update auf? Nur ein frischer mit
 * Inhalt -- ein liegengebliebener alter ist keine laufende Eingabe und darf
 * das Update nicht auf ewig blockieren.
 */
export function entwurfLaeuft(roh: string | null, jetzt: number): boolean {
	if (!roh) return false;
	try {
		const daten = JSON.parse(roh);
		if (Array.isArray(daten)) return false; // altes Format, siehe entwurfBewerten
		const e = daten as Partial<Entwurf>;
		return (
			e?.v === 2 &&
			Array.isArray(e.zeilen) &&
			e.zeilen.length > 0 &&
			typeof e.geaendertAm === 'number' &&
			jetzt - e.geaendertAm <= FRISCH_MS
		);
	} catch {
		return false;
	}
}

/** Alle Entwürfe weg -- beim Abmelden, Personenwechsel und bei einem neuen Fest. */
export function entwuerfeLoeschen(speicher: Storage | undefined = globalThis.localStorage): void {
	if (!speicher) return;
	try {
		const weg: string[] = [];
		for (let i = 0; i < speicher.length; i++) {
			const schluessel = speicher.key(i);
			if (schluessel?.startsWith(ENTWURF_PRAEFIX)) weg.push(schluessel);
		}
		for (const s of weg) speicher.removeItem(s);
	} catch {
		// Gesperrter Speicher -- dann bleibt es bei der Prüfung beim Laden.
	}
}
