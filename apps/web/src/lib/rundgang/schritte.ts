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
 * **Der Rundgang folgt der Bedienung, nicht umgekehrt** (hands-on gemeldet,
 * 2026-10-03: "wenn man sich vertippt ist der rundgang auch asynchron").
 * Siehe `Lage` unten -- das ist der Kern dieser Datei.
 *
 * Sie enthält nur die FOLGE und die Bedingungen, als reine Daten -- ohne DOM,
 * ohne Svelte, damit sie prüfbar bleibt (siehe rundgang.test.ts). Die
 * Darstellung steckt in RundgangOverlay.svelte, der Lauf in
 * rundgang.svelte.ts.
 */

/**
 * **Wo in der Bedienung steht die Person gerade?**
 *
 * Der erste Anlauf verband jeden Schritt mit einer Bedingung ("erledigt,
 * sobald der Warenkorb nicht mehr leer ist") und ließ ihn sonst stehen. Beim
 * ersten echten Durchgehen fiel auf, woran das scheitert: Ein Fehltipp --
 * Status aufgeklappt statt Warenkorb, Warenkorb wieder zugeklappt, zurück zur
 * Tischliste -- und der Rundgang stand auf einem Schritt, den es auf dem
 * Bildschirm gar nicht mehr gab, inklusive Scheinwerfer auf einem Element,
 * das weg war (hands-on gemeldet, 2026-10-03: "wenn man sich vertippt ist der
 * rundgang auch asynchron").
 *
 * Deshalb hängt jetzt JEDER Schritt an einer Lage statt an einer eigenen
 * Bedingung, und der Rundgang fragt bei jeder Änderung nur noch: "In welcher
 * Lage ist die App -- und passt der laufende Schritt dazu?" Vorwärts geht es
 * dadurch von allein, sobald die Bedienung die nächste Lage herstellt (das
 * ersetzt die alten `erledigt`-Bedingungen vollständig), und rückwärts
 * ebenso, sobald sie eine frühere Lage wiederherstellt. Desynchronisieren
 * kann sich dabei nichts: Die Lage IST der Stand.
 */
export type Lage =
	/** Tischliste bzw. Zahlenfeld. */
	| 'tischliste'
	/** Ein Tisch ist offen, der Warenkorb leer, nichts aufgeklappt, noch nichts gesendet. */
	| 'tisch-frei'
	/** Etwas im Warenkorb, die Schublade aber zu. */
	| 'korb-voll'
	/** Die Warenkorb-Schublade ist offen. */
	| 'korb-auf'
	/**
	 * Der Zahldialog ist offen -- ein VOLLBILD-Sheet, das den Kopf mit allen
	 * Knöpfen darunter begräbt (hands-on gemeldet, 2026-10-04: "was macht die
	 * ausgabe ist je nach konfig nicht klickbar da das bezahlen fenster
	 * überlagert ist"). Mit "Sofortabrechnung" geht er nach jedem Absenden von
	 * allein auf; ohne diese Lage zeigte der Rundgang dann auf den Status-Knopf,
	 * den niemand mehr erreicht.
	 */
	| 'zahlen'
	/** An diesem Tisch wurde gesendet, und gerade ist nichts aufgeklappt. */
	| 'gesendet'
	/** Die Status-Ansicht des Tisches ist aufgeklappt. */
	| 'status'
	/** Meine Bestellungen. */
	| 'meine';

/**
 * Was der Rundgang über den Stand der App wissen muss, um die Lage zu
 * bestimmen.
 *
 * Bewusst ein flacher Schnappschuss statt direkter Zugriffe auf die Stores:
 * Die Hälfte davon (Warenkorb, Status-Klappe) ist lokaler Zustand EINER
 * Seite und von außen gar nicht lesbar -- die Tischseite meldet ihn an den
 * Rundgang (`rundgang.beobachte()`), statt dass der Rundgang in ihr
 * herumgreift. Als reine Daten ist die Lage damit ohne Browser prüfbar.
 */
export interface RundgangZustand {
	/** `location.pathname`. */
	pfad: string;
	/** Einheiten im Warenkorb der offenen Tischseite. */
	warenkorbAnzahl: number;
	/** Warenkorb-Schublade offen? */
	warenkorbOffen: boolean;
	/** Status-Ansicht des Tisches aufgeklappt? */
	statusOffen: boolean;
	/** Zahldialog offen? Liegt als Vollbild über allem -- siehe Lage `zahlen`. */
	zahlenOffen: boolean;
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
	zahlenOffen: false,
	sendungen: 0,
	offenerBetrag: 0
};

export interface Schritt {
	id: string;
	/** In welcher Lage dieser Schritt steht -- siehe `Lage`. */
	lage: Lage;
	/**
	 * Wert eines `data-rundgang`-Attributs im Markup -- darauf zeigt der
	 * Scheinwerfer. `null` = freistehende Karte, für Schritte, die etwas
	 * erklären statt auf etwas zu zeigen.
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
	 * Ein kleines Beispielbild IN der Sprechblase (hands-on gemeldet,
	 * 2026-10-04: "die beispiele wie viele artikel in arbeit sieht man bei
	 * einer blanko demo nicht -- und garantiert ists auch nicht, dass was drin
	 * ist. ggfs hier in der hilfe die symbole und eine zeile als demo
	 * anzeigen").
	 *
	 * Ein Rundgang, der auf Live-Daten verweist ("3 in Arbeit"), erklärt auf
	 * einem frisch aufgesetzten System ins Leere -- genau dort, wo er am
	 * meisten gebraucht wird. Das Beispiel steht deshalb fest in der Blase, mit
	 * denselben Zeichen und Farben wie das Original, und hängt von nichts ab,
	 * was auf dem Bildschirm gerade da sein müsste.
	 */
	demo?: 'tischzeile' | 'abgeschickt';
	/**
	 * Was die Bedienung selbst tun soll. Nur bei Schritten, nach denen eine
	 * ANDERE Lage kommt -- sonst gäbe es nichts zu tun, was der Rundgang
	 * bemerken könnte, und die Aufforderung liefe ins Leere.
	 */
	aufgabe?: TextSchluessel;
	/**
	 * Hat dieser Schritt gerade überhaupt einen Sinn? Wird NUR beim
	 * Weiterschalten geprüft, nie währenddessen: Ein Schritt, der einem unter
	 * dem Lesen wegspringt, weil sich im Hintergrund etwas geändert hat, wäre
	 * schlimmer als einer, der kurz stehen bleibt.
	 */
	gilt?: (z: RundgangZustand) => boolean;
}

/**
 * Die drei Seiten der Bedienung -- gröber als die Lage und nur dort
 * gebraucht, wo es ums Navigieren geht: "bin ich auf einer Tischseite?"
 * (dann gilt der gemeldete Seitenzustand) und "wohin muss ich springen?".
 */
export type Seite = 'tische' | 'tisch' | 'meine';

export function seiteVonPfad(pfad: string): Seite | null {
	if (pfad === '/tables' || pfad === '/tables/') return 'tische';
	if (pfad.startsWith('/tables/')) return 'tisch';
	if (pfad.startsWith('/my-orders')) return 'meine';
	return null;
}

export function seiteVonLage(lage: Lage): Seite {
	if (lage === 'tischliste') return 'tische';
	if (lage === 'meine') return 'meine';
	return 'tisch';
}

/**
 * Die Lage aus dem Zustand. `null` = außerhalb der Bedienung (Verwaltung,
 * Ausgabestelle, Anmeldung); dort pausiert der Rundgang sichtbar, statt sich
 * selbst zu verstellen.
 *
 * Die Reihenfolge der Abfragen ist die Reihenfolge der Sichtbarkeit auf dem
 * Bildschirm: Der Zahldialog füllt alles, die Warenkorb-Schublade liegt über
 * der Seite, die Status-Ansicht ersetzt die Speisekarte, und erst darunter kommt es darauf an, ob schon
 * etwas im Korb liegt oder schon gesendet wurde.
 */
export function lageVonZustand(z: RundgangZustand): Lage | null {
	if (z.pfad.startsWith('/my-orders')) return 'meine';
	if (z.pfad === '/tables' || z.pfad === '/tables/') return 'tischliste';
	if (!z.pfad.startsWith('/tables/')) return null;
	// Das Vollbild-Sheet liegt über ALLEM, auch über der Warenkorb-Schublade.
	if (z.zahlenOffen) return 'zahlen';
	if (z.warenkorbOffen) return 'korb-auf';
	if (z.statusOffen) return 'status';
	if (z.warenkorbAnzahl > 0) return 'korb-voll';
	if (z.sendungen > 0) return 'gesendet';
	return 'tisch-frei';
}

/**
 * Die Folge selbst. Reihenfolge = Reihenfolge einer echten Bestellung, vom
 * Tisch bis zum Aufräumen -- nicht die Reihenfolge der Bildschirme oder der
 * Menüpunkte. Was PROSIT sonst noch kann (Nachrichten, Restmengen, Ersatz
 * bei ausverkauft, Offline), steht jeweils dort im Text, wo es im Ablauf
 * zuerst wichtig wird, statt in einer eigenen Funktionsliste am Ende: Eine
 * Aufzählung von Funktionen merkt sich niemand, eine Stelle im Ablauf schon.
 *
 * Zwei aufeinanderfolgende Schritte mit DERSELBEN Lage sind zwei Seiten
 * desselben Bildschirms -- dazwischen führt der "Weiter"-Knopf. Wechselt die
 * Lage, führt die Bedienung selbst, und der Rundgang zieht nach.
 */
export const SCHRITTE: readonly Schritt[] = [
	{
		id: 'willkommen',
		lage: 'tischliste',
		anker: null,
		titel: 'rundgang.willkommen.titel',
		text: 'rundgang.willkommen.text'
	},
	{
		id: 'tischwahl',
		lage: 'tischliste',
		anker: 'tischliste',
		titel: 'rundgang.tischwahl.titel',
		text: 'rundgang.tischwahl.text',
		demo: 'tischzeile',
		aufgabe: 'rundgang.tischwahl.aufgabe'
	},
	{
		id: 'artikel',
		lage: 'tisch-frei',
		anker: 'produktliste',
		titel: 'rundgang.artikel.titel',
		text: 'rundgang.artikel.text',
		aufgabe: 'rundgang.artikel.aufgabe'
	},
	{
		id: 'warenkorb',
		lage: 'korb-voll',
		anker: 'warenkorb-knopf',
		titel: 'rundgang.warenkorb.titel',
		text: 'rundgang.warenkorb.text',
		aufgabe: 'rundgang.warenkorb.aufgabe'
	},
	{
		id: 'zeile',
		lage: 'korb-auf',
		anker: 'warenkorb-liste',
		titel: 'rundgang.zeile.titel',
		text: 'rundgang.zeile.text'
	},
	{
		id: 'senden',
		lage: 'korb-auf',
		anker: 'warenkorb-senden',
		titel: 'rundgang.senden.titel',
		text: 'rundgang.senden.text',
		aufgabe: 'rundgang.senden.aufgabe'
	},
	{
		// Mit "Sofortabrechnung" geht der Zahldialog nach dem Absenden von allein
		// auf und deckt alles zu -- auch den Status-Knopf des übernächsten
		// Schritts. Ohne die Einstellung gibt es diesen Schritt nicht
		// (`gilt`), und der Rundgang geht gleich zu "Unterwegs".
		id: 'zahlen',
		lage: 'zahlen',
		anker: 'zahldialog-schliessen',
		titel: 'rundgang.zahlen.titel',
		text: 'rundgang.zahlen.text',
		aufgabe: 'rundgang.zahlen.aufgabe',
		gilt: (z) => z.zahlenOffen
	},
	{
		id: 'unterwegs',
		lage: 'gesendet',
		// Zeigt auf den Kasten "Gerade abgeschickt" -- solange es ihn gibt. Er
		// räumt sich zwei Sekunden nach der Bestätigung des Servers selbst weg
		// (outbox.svelte.ts), im schnellen Normalfall ist er also gleich wieder
		// fort (hands-on gemeldet, 2026-10-04: "bei unterwegs sieht man nicht,
		// dass es abgeschickt wurde"). Deshalb steht dasselbe als festes Beispiel
		// in der Blase (`demo`); der Scheinwerfer ist nur der Bonus, wenn der
		// Kasten noch da ist. Fehlt er, passiert nichts -- kein Schleier, kein
		// Rahmen ins Leere.
		anker: 'gerade-abgeschickt',
		titel: 'rundgang.unterwegs.titel',
		text: 'rundgang.unterwegs.text',
		demo: 'abgeschickt'
	},
	{
		id: 'status',
		lage: 'gesendet',
		anker: 'status-knopf',
		titel: 'rundgang.status.titel',
		text: 'rundgang.status.text',
		aufgabe: 'rundgang.status.aufgabe'
	},
	{
		id: 'bezahlen',
		lage: 'status',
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
		lage: 'status',
		anker: 'alle-bestellungen',
		titel: 'rundgang.wechsel.titel',
		text: 'rundgang.wechsel.text',
		aufgabe: 'rundgang.wechsel.aufgabe'
	},
	{
		id: 'aufraeumen',
		lage: 'meine',
		anker: 'meine-liste',
		titel: 'rundgang.aufraeumen.titel',
		text: 'rundgang.aufraeumen.text'
	},
	{
		id: 'fertig',
		lage: 'meine',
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
 * Wartet dieser Schritt darauf, dass die Bedienung etwas tut? Genau dann,
 * wenn der nächste Schritt in einer ANDEREN Lage steht -- dann kann nur sie
 * ihn herbeiführen. Steht der nächste in derselben Lage, führt der
 * "Weiter"-Knopf.
 */
export function wartetAufBedienung(index: number, zustand: RundgangZustand, schritte: readonly Schritt[] = SCHRITTE): boolean {
	const naechster = naechsterIndex(index, zustand, schritte);
	if (naechster >= schritte.length) return false;
	return schritte[naechster].lage !== schritte[index].lage;
}

/**
 * Ist diese Lage nachweislich schon durchlaufen -- lässt der aktuelle Stand
 * also keinen Zweifel, dass es dort nichts mehr zu tun gibt?
 *
 * Gebraucht wird das nur für EINE Frage (siehe `folgeIndex()`): Darf der
 * Rundgang mehr als einen Schritt vorspringen? Er darf, wenn alles
 * Übersprungene ohnehin erledigt ist -- wer einen Tisch öffnet, in dem noch
 * ein nicht abgeschickter Warenkorb liegt (den hebt die Tischseite in
 * localStorage auf), hat "Artikel aufnehmen" längst hinter sich, auch wenn
 * der Rundgang es nicht gesehen hat.
 *
 * Er darf NICHT, wenn der Stand das nicht hergibt: Ein versehentlich
 * aufgeklappter Status mitten in der Artikelauswahl sieht von außen aus wie
 * die Lage des Bezahl-Schritts, beweist aber nichts -- bestellt und gesendet
 * wurde dort noch nichts. Deshalb zählt hier jedes Mal der Zustand, nicht
 * die Reihenfolge der Lagen.
 */
function lagePassiert(lage: Lage, z: RundgangZustand): boolean {
	switch (lage) {
		// Auf einer Tischseite ist die Tischliste zwangsläufig vorbei, und ein
		// offener Tisch ohne alles ist der Ausgangspunkt jeder Bestellung.
		case 'tischliste':
		case 'tisch-frei':
			return true;
		// Gesendet heißt: Der Korb war voll und offen, auch wenn er jetzt leer ist.
		case 'korb-voll':
			return z.warenkorbAnzahl > 0 || z.sendungen > 0;
		case 'korb-auf':
			return z.warenkorbOffen || z.sendungen > 0;
		// Den Zahldialog braucht nicht jede Bestellung (nur mit Sofortabrechnung
		// oder über den Bezahlen-Knopf) -- als "durchlaufen" gilt er, sobald
		// gesendet wurde, sonst blockierte er das Vorspringen für alle, die ihn
		// nie sehen.
		case 'zahlen':
			return z.zahlenOffen || z.sendungen > 0;
		case 'gesendet':
			return z.sendungen > 0;
		case 'status':
			return z.statusOffen;
		case 'meine':
			return z.pfad.startsWith('/my-orders');
	}
}

/**
 * **Der Kern: Welcher Schritt gehört zu dem, was gerade auf dem Bildschirm
 * ist?** Wird bei jeder Änderung gefragt (siehe `Rundgang.pruefe()`).
 *
 * Drei Regeln, in dieser Reihenfolge:
 *
 * 1. Passt der laufende Schritt zur Lage, bleibt alles, wie es ist. Das ist
 *    der Normalfall -- lesen, ohne dass etwas springt.
 * 2. Vorwärts zum ersten Schritt, der zur Lage passt -- aber nur, wenn alles
 *    dazwischen nachweislich erledigt ist (`lagePassiert()`). Sonst würde ein
 *    Fehltipp Schritte überspringen, die noch niemand gesehen hat.
 * 3. Sonst rückwärts zum nächstbesten Schritt, der zur Lage passt -- beliebig
 *    weit, und immer der am weitesten fortgeschrittene. Wer die
 *    Warenkorb-Schublade wieder zuklappt oder zur Tischliste zurückgeht,
 *    bekommt den Schritt, der dort hingehört, statt einen Scheinwerfer auf
 *    ein Element, das gar nicht mehr da ist.
 *
 * Passt gar nichts, bleibt der Index stehen: Der Rundgang wartet sichtbar,
 * statt vorzuspringen. Sobald die Lage wieder zu einem Schritt passt, zieht
 * er von selbst nach.
 */
export function folgeIndex(index: number, zustand: RundgangZustand, schritte: readonly Schritt[] = SCHRITTE): number {
	if (index >= schritte.length) return index;
	const lage = lageVonZustand(zustand);
	// Außerhalb der Bedienung (Verwaltung, Ausgabestelle, Anmeldung) wird
	// nichts verstellt -- der Rundgang pausiert und steht beim Zurückkommen
	// noch da, wo er war.
	if (lage === null) return index;
	if (schritte[index].lage === lage) return index;

	const anwendbar = (s: Schritt) => !s.gilt || s.gilt(zustand);
	for (let i = index + 1; i < schritte.length; i++) {
		if (!anwendbar(schritte[i])) continue;
		if (schritte[i].lage === lage) return i;
		// Dieser Schritt würde übersprungen -- nur erlaubt, wenn er ohnehin
		// erledigt ist.
		if (!lagePassiert(schritte[i].lage, zustand)) break;
	}

	for (let i = index - 1; i >= 0; i--) {
		if (schritte[i].lage === lage && anwendbar(schritte[i])) return i;
	}
	return index;
}
