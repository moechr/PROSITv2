/**
 * Was "ohne Verbindung" in der gerade geöffneten Ansicht konkret bedeutet
 * (hands-on gewünscht, 2026-08-13: "dem bediener ohne internet deutlich an
 * allen stellen gezeigt werden, was das bedeutet. also keine aktuellen werte,
 * etc. aber er dennoch weitermachen kann. das soll an allen stellen erklärt
 * werden").
 *
 * Bewusst pro Ansicht verschieden, nicht ein Satz für alles: an der Theke
 * heißt "keine Verbindung" etwas anderes als in der Verwaltung. Ein
 * allgemeiner Hinweis ("Verbindung gestört") sagt nur, was kaputt ist -- die
 * eigentliche Frage ist aber, was jetzt trotzdem geht und worauf man sich
 * gerade nicht verlassen darf.
 *
 * Drei feste Rubriken, immer in dieser Reihenfolge:
 * 1. was weiterläuft -- zuerst, weil Weiterarbeiten der Normalfall ist
 *    (Ebene 1: die Outbox ist genau dafür gebaut), nicht die Ausnahme,
 * 2. was veraltet sein kann -- die Zahlen, denen man sonst blind glaubt,
 * 3. was wirklich wartet, bis das Netz wieder da ist.
 *
 * Eine Rubrik darf leer bleiben; leere Rubriken werden nicht angezeigt.
 */
export interface OfflineErklaerung {
	/** Kurzfassung für die Kopfzeile -- muss allein schon beruhigen. */
	kurz: string;
	laeuftWeiter: string[];
	evtlVeraltet: string[];
	brauchtVerbindung: string[];
}

const BESTELLEN_LAEUFT = 'Bestellen: die Bestellung wird auf dem Gerät gespeichert und geht automatisch raus, sobald es wieder geht.';

export function erklaerungFuer(pfad: string): OfflineErklaerung {
	// Reihenfolge zählt: die spezielleren Pfade zuerst.
	if (pfad.startsWith('/station')) {
		return {
			kurz: 'Die Liste zeigt den letzten bekannten Stand.',
			laeuftWeiter: ['Ansehen, was zuletzt bekannt war -- die Liste bleibt stehen.'],
			evtlVeraltet: [
				'Neue Bestellungen fehlen, solange die Verbindung weg ist.',
				'Stornierte oder geänderte Positionen können hier noch als offen stehen.'
			],
			brauchtVerbindung: [
				'Fertig markieren und Bon drucken -- das läuft über den Server und wird gerade abgelehnt.'
			]
		};
	}

	if (pfad.startsWith('/kasse')) {
		return {
			kurz: 'Kassieren braucht die Verbindung.',
			laeuftWeiter: ['Artikel zusammenstellen -- die Auswahl bleibt erhalten.'],
			evtlVeraltet: ['Bestände und Preise sind der Stand vom letzten Abruf.'],
			brauchtVerbindung: [
				'Kassieren und Bon-Nummer vergeben. Ohne Verbindung entsteht kein Bon -- lieber warten, statt Ware ohne Beleg herauszugeben.'
			]
		};
	}

	if (pfad.startsWith('/verwaltung')) {
		return {
			kurz: 'Angezeigte Zahlen sind der Stand vom letzten Abruf.',
			laeuftWeiter: ['Ansehen und Nachschlagen.'],
			evtlVeraltet: [
				'Auswertung, Umsätze und Bestände: der Stand vom letzten erfolgreichen Abruf, nicht von jetzt.'
			],
			brauchtVerbindung: [
				'Speichern. Änderungen gehen ohne Verbindung verloren -- erst wieder verbinden, dann eintragen.'
			]
		};
	}

	if (pfad.startsWith('/my-orders')) {
		return {
			kurz: 'Der Status ist der letzte bekannte.',
			laeuftWeiter: ['Ansehen, was von hier aus abgeschickt wurde.'],
			evtlVeraltet: ['Ob etwas inzwischen fertig ist, kann hier gerade nicht ankommen.'],
			brauchtVerbindung: []
		};
	}

	if (pfad.startsWith('/tables/')) {
		return {
			kurz: 'Bestellen geht weiter, Zahlen können alt sein.',
			laeuftWeiter: [BESTELLEN_LAEUFT, 'Warenkorb ändern, Sonderwünsche eintragen.'],
			evtlVeraltet: [
				'Der Status der Positionen (in Arbeit/fertig) und der offene Betrag.',
				'Bestände: was hier noch verfügbar aussieht, kann anderswo schon weg sein.'
			],
			brauchtVerbindung: ['Bezahlen, Stornieren und Ändern bereits gesendeter Positionen.']
		};
	}

	// Tischliste und alles Übrige.
	return {
		kurz: 'Bestellen geht weiter, Zahlen können alt sein.',
		laeuftWeiter: [BESTELLEN_LAEUFT, 'Tische öffnen und Bestellungen aufnehmen.'],
		evtlVeraltet: ['Offene Beträge und die Anzahl offener Positionen je Tisch.'],
		brauchtVerbindung: ['Bezahlen.']
	};
}
