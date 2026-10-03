import type { TextSchluessel } from '$lib/i18n/de';

/**
 * Der geführte Rundgang durch eine Bestellung (hands-on gewünscht,
 * 2026-10-02: "für die bedienungen möchte ich die option einer geführten
 * rundtour zeigen, wie eine bestellung abläuft ... die bedienung soll dabei
 * selber die bestellungen auslösen können. das darf auch gerne live
 * passieren").
 *
 * **Er läuft über die echte Oberfläche, nicht über nachgebaute Bilder.** Es
 * gibt keinen Übungsmodus, keine Attrappen-Tische, keine zweite Speisekarte:
 * Der Rundgang legt sich als Scheinwerfer über die App, die ohnehin da ist,
 * und die Bedienung tippt selbst. Was sie dabei bestellt, ist eine echte
 * Bestellung -- sie erscheint an der Ausgabestelle, zieht Bestand ab und
 * druckt gegebenenfalls einen Bon.
 *
 * Das ist eine bewusste Entscheidung und kein Abkürzen: Ein nachgebauter
 * Übungsmodus müsste jede Ansicht ein zweites Mal beschreiben und wäre ab dem
 * ersten Umbau falsch, ohne dass es jemand merkt -- genau die Art stiller
 * Veralterung, an der Schulungsmaterial üblicherweise stirbt. Eine Lernrunde,
 * die nachweislich funktioniert hat, hat außerdem bewiesen, dass die KETTE
 * funktioniert (Gerät → Server → Ausgabestelle → Bon), nicht nur die
 * Bildschirmabfolge. Der Preis dafür -- eine Übungsbestellung im System --
 * wird an zwei Stellen bezahlt: Der Rundgang sagt im ersten Schritt klar, dass
 * es echt ist, und sein vorletzter Schritt räumt die Bestellung wieder auf.
 * Wer das am laufenden Fest trotzdem nicht will, schaltet ihn in der
 * Verwaltung → Event ab (Migration 0051).
 *
 * Diese Datei enthält nur die FOLGE und die Bedingungen, als reine Daten --
 * ohne DOM, ohne Svelte, damit sie prüfbar bleibt (siehe rundgang.test.ts).
 * Die Darstellung steckt in RundgangOverlay.svelte, der Lauf in
 * rundgang.svelte.ts.
 */

/** Welche der drei Bedienungs-Seiten ein Schritt braucht. */
export type Seite = 'tische' | 'tisch' | 'meine';

/**
 * Was der Rundgang über den Stand der App wissen muss, um zu erkennen, dass
 * die Bedienung einen Schritt selbst erledigt hat.
 *
 * Bewusst ein flacher Schnappschuss statt direkter Zugriffe auf die Stores:
 * Die Hälfte davon (Warenkorb, Status-Klappe) ist lokaler Zustand EINER
 * Seite und von außen gar nicht lesbar -- die Tischseite meldet ihn an den
 * Rundgang (`rundgang.beobachte()`), statt dass der Rundgang in ihr
 * herumgreift. Als reine Daten sind die Bedingungen unten damit ohne Browser
 * prüfbar.
 */
export interface RundgangZustand {
	/** `location.pathname` -- woraus sich die Seite ergibt, siehe `seiteVonPfad()`. */
	pfad: string;
	/** Einheiten im Warenkorb der offenen Tischseite. */
	warenkorbAnzahl: number;
	/** Warenkorb-Schublade offen? */
	warenkorbOffen: boolean;
	/** Status-Ansicht des Tisches aufgeklappt? */
	statusOffen: boolean;
	/**
	 * Wie oft auf DIESER Tischseite abgeschickt wurde. Zählt nur hoch, nie
	 * zurück, und beginnt mit jedem Öffnen eines Tisches wieder bei 0 --
	 * damit ist "hat sie gerade gesendet?" ohne Zeitfenster zu beantworten.
	 * Der Blick in die Outbox reicht dafür NICHT: eine bestätigte Bestellung
	 * räumt sich dort nach zwei Sekunden selbst weg (outbox.svelte.ts).
	 */
	sendungen: number;
	/** Offener Betrag des Tisches -- entscheidet, ob es den Bezahlen-Schritt überhaupt zu zeigen gibt. */
	offenerBetrag: number;
}

/** Was gilt, solange keine Tischseite offen ist -- siehe `Rundgang.zustand`. */
export const LEERER_SEITENZUSTAND: Omit<RundgangZustand, 'pfad'> = {
	warenkorbAnzahl: 0,
	warenkorbOffen: false,
	statusOffen: false,
	sendungen: 0,
	offenerBetrag: 0
};

export interface Schritt {
	id: string;
	/** Auf welcher Seite dieser Schritt steht. */
	seite: Seite;
	/**
	 * Wert eines `data-rundgang`-Attributs im Markup -- darauf zeigt der
	 * Scheinwerfer. `null` = freistehende Karte in der Bildschirmmitte, für
	 * Schritte, die etwas erklären statt auf etwas zu zeigen.
	 *
	 * Ein Attribut statt eines CSS-Selektors: Klassennamen sind Gestaltung
	 * und ändern sich beim nächsten Umbau, ein `data-rundgang` ist eine
	 * ausdrückliche Zusage ("hier zeigt der Rundgang hin") und fällt beim
	 * Umbauen auf.
	 */
	anker: string | null;
	titel: TextSchluessel;
	text: TextSchluessel;
	/**
	 * Was die Bedienung selbst tun soll. Nur gesetzt, wenn es auch ein
	 * `erledigt` dazu gibt -- Aufgabe ohne erkennbares Ergebnis wäre eine
	 * Anweisung ins Leere.
	 */
	aufgabe?: TextSchluessel;
	/**
	 * Erkennt, dass die Aufgabe getan ist. Ohne diese Angabe geht es per
	 * "Weiter" weiter -- reine Erklärschritte warten auf niemanden.
	 */
	erledigt?: (z: RundgangZustand) => boolean;
	/**
	 * Hat dieser Schritt gerade überhaupt einen Sinn? Wird NUR beim
	 * Weiterschalten geprüft, nie währenddessen: Ein Schritt, der einem unter
	 * dem Lesen wegspringt, weil sich im Hintergrund etwas geändert hat, wäre
	 * schlimmer als einer, der kurz stehen bleibt.
	 */
	gilt?: (z: RundgangZustand) => boolean;
}

export function seiteVonPfad(pfad: string): Seite | null {
	if (pfad === '/tables' || pfad === '/tables/') return 'tische';
	if (pfad.startsWith('/tables/')) return 'tisch';
	if (pfad.startsWith('/my-orders')) return 'meine';
	return null;
}

/**
 * Die Folge selbst. Reihenfolge = Reihenfolge einer echten Bestellung, vom
 * Tisch bis zum Aufräumen -- nicht die Reihenfolge der Bildschirme oder der
 * Menüpunkte. Was PROSIT sonst noch kann (Nachrichten, Restmengen, Ersatz
 * bei ausverkauft, Offline), steht jeweils dort im Text, wo es im Ablauf
 * zuerst wichtig wird, statt in einer eigenen Funktionsliste am Ende: Eine
 * Aufzählung von Funktionen merkt sich niemand, eine Stelle im Ablauf schon.
 */
export const SCHRITTE: readonly Schritt[] = [
	{
		id: 'willkommen',
		seite: 'tische',
		anker: null,
		titel: 'rundgang.willkommen.titel',
		text: 'rundgang.willkommen.text'
	},
	{
		id: 'tischwahl',
		seite: 'tische',
		anker: 'tischliste',
		titel: 'rundgang.tischwahl.titel',
		text: 'rundgang.tischwahl.text',
		aufgabe: 'rundgang.tischwahl.aufgabe',
		erledigt: (z) => seiteVonPfad(z.pfad) === 'tisch'
	},
	{
		id: 'artikel',
		seite: 'tisch',
		anker: 'produktliste',
		titel: 'rundgang.artikel.titel',
		text: 'rundgang.artikel.text',
		aufgabe: 'rundgang.artikel.aufgabe',
		erledigt: (z) => z.warenkorbAnzahl > 0
	},
	{
		id: 'warenkorb',
		seite: 'tisch',
		anker: 'warenkorb-knopf',
		titel: 'rundgang.warenkorb.titel',
		text: 'rundgang.warenkorb.text',
		aufgabe: 'rundgang.warenkorb.aufgabe',
		erledigt: (z) => z.warenkorbOffen
	},
	{
		id: 'zeile',
		seite: 'tisch',
		anker: 'warenkorb-liste',
		titel: 'rundgang.zeile.titel',
		text: 'rundgang.zeile.text',
		// Nur sinnvoll, solange die Schublade offen ist -- wer sie zwischen
		// zwei Schritten zuklappt, bekommt sonst einen Scheinwerfer auf nichts.
		gilt: (z) => z.warenkorbOffen
	},
	{
		id: 'senden',
		seite: 'tisch',
		anker: 'warenkorb-senden',
		titel: 'rundgang.senden.titel',
		text: 'rundgang.senden.text',
		aufgabe: 'rundgang.senden.aufgabe',
		erledigt: (z) => z.sendungen > 0
	},
	{
		id: 'unterwegs',
		seite: 'tisch',
		// Bewusst ohne Anker: Die Bestätigung "Gerade abgeschickt" räumt sich
		// zwei Sekunden nach der Bestätigung des Servers selbst weg
		// (outbox.svelte.ts) -- ein Scheinwerfer darauf zeigte beim normalen,
		// schnellen Fall auf eine leere Stelle. Der Schritt erklärt das
		// Prinzip dahinter, und das steht für sich.
		anker: null,
		titel: 'rundgang.unterwegs.titel',
		text: 'rundgang.unterwegs.text'
	},
	{
		id: 'status',
		seite: 'tisch',
		anker: 'status-knopf',
		titel: 'rundgang.status.titel',
		text: 'rundgang.status.text',
		aufgabe: 'rundgang.status.aufgabe',
		erledigt: (z) => z.statusOffen
	},
	{
		id: 'bezahlen',
		seite: 'tisch',
		anker: 'bezahlen-knopf',
		titel: 'rundgang.bezahlen.titel',
		text: 'rundgang.bezahlen.text',
		// Den Knopf gibt es nur, solange am Tisch etwas offen ist. Ohne
		// offenen Betrag (alles sofort abgerechnet, oder die Bestätigung des
		// Servers steht noch aus) wird der Schritt übersprungen, statt auf
		// einen Knopf zu zeigen, den es nicht gibt.
		gilt: (z) => z.offenerBetrag > 0
	},
	{
		id: 'wechsel',
		seite: 'tisch',
		anker: 'alle-bestellungen',
		titel: 'rundgang.wechsel.titel',
		text: 'rundgang.wechsel.text',
		aufgabe: 'rundgang.wechsel.aufgabe',
		erledigt: (z) => seiteVonPfad(z.pfad) === 'meine'
	},
	{
		id: 'aufraeumen',
		seite: 'meine',
		anker: 'meine-liste',
		titel: 'rundgang.aufraeumen.titel',
		text: 'rundgang.aufraeumen.text'
	},
	{
		id: 'fertig',
		seite: 'meine',
		anker: null,
		titel: 'rundgang.fertig.titel',
		text: 'rundgang.fertig.text'
	}
];

/**
 * Der nächste Schritt, der gerade einen Sinn hat -- übersprungene
 * (`gilt` = false) zählen nicht mit. `SCHRITTE.length` heißt "fertig".
 */
export function naechsterIndex(index: number, zustand: RundgangZustand, schritte: readonly Schritt[] = SCHRITTE): number {
	let i = index + 1;
	while (i < schritte.length && schritte[i].gilt && !schritte[i].gilt!(zustand)) i++;
	return Math.min(i, schritte.length);
}

/** Dasselbe rückwärts. Vor dem ersten Schritt bleibt es beim ersten. */
export function vorherigerIndex(index: number, zustand: RundgangZustand, schritte: readonly Schritt[] = SCHRITTE): number {
	let i = index - 1;
	while (i > 0 && schritte[i].gilt && !schritte[i].gilt!(zustand)) i--;
	return Math.max(i, 0);
}

/**
 * Wohin der Rundgang gehört, wenn die Bedienung woanders hinnavigiert, als
 * der laufende Schritt erwartet -- typisch: mitten in der Bestellung zurück
 * zur Tischliste.
 *
 * Dann springt der Rundgang auf den letzten Schritt ZURÜCK, der zu der Seite
 * passt, auf der sie jetzt steht (hier: "Tisch wählen"), statt stur stehen zu
 * bleiben und auf einen Anker auf einer anderen Seite zu zeigen. Nur
 * rückwärts, nie vorwärts: Vorwärts zu springen hieße, Schritte zu
 * überspringen, die sie noch nicht gesehen hat.
 *
 * Passt gar nichts (die Seite gehört nicht zur Bedienung -- Verwaltung,
 * Ausgabestelle, Anmeldung), bleibt der Index unverändert: Der Rundgang
 * pausiert sichtbar, statt sich selbst zu verstellen.
 */
export function passenderIndex(index: number, zustand: RundgangZustand, schritte: readonly Schritt[] = SCHRITTE): number {
	const seite = seiteVonPfad(zustand.pfad);
	if (seite === null || index >= schritte.length) return index;
	if (schritte[index].seite === seite) return index;
	for (let i = index - 1; i >= 0; i--) {
		if (schritte[i].seite === seite) return i;
	}
	return index;
}
