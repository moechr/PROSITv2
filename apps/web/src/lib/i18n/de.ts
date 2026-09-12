/**
 * Deutsche Texte der Oberfläche -- die QUELLE aller Übersetzungen.
 *
 * Wer einen Text hinzufügt, fügt ihn hier hinzu; `en.ts` ist mit dem Typ
 * `Texte` an diese Datei gebunden, und TypeScript meldet beim Bauen jeden
 * Schlüssel, der dort fehlt oder zu viel ist. Ein vergessener englischer Text
 * fällt damit beim Bauen auf, nicht erst, wenn eine Aushilfe davorsteht.
 *
 * Aufbau: flache Schlüssel, nach Bereich gegliedert ("anmeldung.…",
 * "station.…"). Ein Text mit Platzhaltern ist eine Funktion; ihre Parameter
 * sind damit ebenfalls typgeprüft, auch in der Übersetzung.
 */
export const de = {
	// ---------------------------------------------------------- Allgemein
	'allgemein.sprache': 'Sprache',

	// ------------------------------------------------ Persönliche Einstellungen
	'einstellungen.sprache.hinweis': 'Gilt für dich auf jedem Gerät, auf dem du dich anmeldest.',

	// ---------------------------------------------------- Bildschirmtastatur
	'tastatur.bezeichnung': 'Bildschirmtastatur',
	'tastatur.grossbuchstabe': 'Großbuchstabe',
	'tastatur.loeschen': 'Zeichen löschen',
	'tastatur.leerzeichen': 'Leerzeichen',
	'tastatur.fertig': 'Fertig',
	'tastatur.ausblenden': 'Tastatur ausblenden',

	// --------------------------------------------------- Ansichten
	'ansicht.bedienung': 'Bedienung',
	'ansicht.kasse': 'POS-Kasse',
	'ansicht.station': 'Ausgabestelle',
	'ansicht.verwaltung': 'Verwaltung',

	// ------------------------------------------------------ Fehler
	'fehler.unbekannt': 'Unbekannter Fehler',
	'fehler.keineVerbindung': 'Keine Verbindung zum Server.',

	// --------------------------------------------------- Anmeldung
	'anmeldung.untertitel': 'Bestellsystem für Vereinsfeste',
	'anmeldung.personal': 'Personal',
	'anmeldung.ohneVerbindungListe': 'Ohne Verbindung -- zuletzt bekannte Liste.',
	'anmeldung.namePlatzhalter': 'Name eingeben',
	'anmeldung.keinPersonal': 'Noch kein Personal angelegt -- Name frei eingeben, oder in der Verwaltung → Personal fest anlegen.',
	'anmeldung.ansicht': 'Ansicht',
	'anmeldung.keineAnsicht': 'Für diese Person ist keine Ansicht freigegeben — in der Verwaltung → Personal ändern.',
	'anmeldung.pin': 'PIN',
	'anmeldung.pinPlatzhalter': 'PIN eingeben',
	'anmeldung.wirdAngemeldet': 'Wird angemeldet …',
	'anmeldung.einloggen': 'Einloggen',
	'anmeldung.server': 'Server:',
	'anmeldung.personalFehler': 'Personal konnte nicht geladen werden',
	'anmeldung.fehlgeschlagen': 'Anmeldung fehlgeschlagen',
	'anmeldung.fehlgeschlagenPunkt': 'Anmeldung fehlgeschlagen.',
	'anmeldung.fehlgeschlagenStatus': (p: { status: number }) => `Anmeldung fehlgeschlagen (${p.status}).`,
	'anmeldung.pinNoetig': 'Für diese Person ist ein PIN hinterlegt.',
	'anmeldung.pinFalsch': 'PIN stimmt nicht.',
	'anmeldung.offlineOhneToken': 'Ohne Verbindung und ohne zuvor auf diesem Gerät gespeicherte Anmeldung -- einmalig Netz nötig.',

	// ---------------------------------------- Allgemeine Bausteine
	'allgemein.laedt': 'Lädt…',
	'allgemein.laedtAria': 'Lädt',
	'allgemein.menue': 'Menü',
	'nachrichten.anzeigen': 'Nachrichten anzeigen',

	// ------------------------------------------- Redundanz-Hinweis
	'ha.schreibgeschuetzt.lage': '⚠ Dieser Server kann gerade nichts speichern —',
	'ha.schreibgeschuetzt.aktion': 'bitte sofort den Admin holen.',
	'ha.schreibgeschuetzt.folge': 'Bestellungen bleiben so lange auf dem Gerät gespeichert.',
	'ha.ohneReserve.lage': '⚠ Notbetrieb: Der Ersatzserver fehlt —',
	'ha.ohneReserve.aktion': 'bitte den Admin holen.',
	'ha.ohneReserve.folge': 'Bestellen, Kassieren und Drucken laufen ganz normal weiter.',

	// -------------------------------------------------- Verbindung
	'verbindung.haengtSeit': (p: { minuten: number }) => `⚠ Eine Bestellung hängt seit ${p.minuten} Min. fest und ist noch nicht raus — Verbindung prüfen.`,
	'verbindung.gestoertSeit': (p: { minuten: number }) => `⚠ Verbindung seit ${p.minuten} Min. gestört — Verbindung prüfen.`,
	'verbindung.instabilTitel': 'Verbindung gerade instabil, wird automatisch weiterversucht',
	'verbindung.instabilPraefix': '! Verbindung instabil —',
	'verbindung.erklaerungAusblenden': 'Erklärung ausblenden',
	'verbindung.wasHeisstDas': 'Was heißt das gerade?',
	'verbindung.laeuftWeiter': 'Läuft weiter',
	'verbindung.kannVeraltetSein': 'Kann veraltet sein',
	'verbindung.brauchtVerbindung': 'Geht erst wieder mit Verbindung',
	'verbindung.schluss': 'Sobald die Verbindung wieder steht, holt sich die App den aktuellen Stand von selbst.',
	'verbindung.speisekarteVeraltetTitel': 'Speisekarte/Sitzplan konnten beim Start nicht neu geladen werden, letzter bekannter Stand wird angezeigt',
	'verbindung.speisekarteVeraltet': '! Speisekarte evtl. veraltet — wird automatisch aktualisiert',
	'verbindung.titel.ok': 'Verbindung zum Server steht',
	'verbindung.titel.instabil': 'Verbindung wackelt gerade -- wird automatisch weiterversucht',
	'verbindung.titel.gestoert': 'Keine Verbindung zum Server',
	'verbindung.wort.ok': 'Online',
	'verbindung.wort.instabil': 'Verbinde …',
	'verbindung.wort.gestoert': 'Offline',
	'verbindung.aria.ok': 'Verbindung zum Server: online',
	'verbindung.aria.instabil': 'Verbindung zum Server: instabil',
	'verbindung.aria.gestoert': 'Verbindung zum Server: offline',

	// ----------------------------------------- Offline-Erklärungen
	'offline.bestellenLaeuft': 'Bestellen: die Bestellung wird auf dem Gerät gespeichert und geht automatisch raus, sobald es wieder geht.',
	'offline.bestellenGehtWeiter': 'Bestellen geht weiter, Zahlen können alt sein.',
	'offline.station.kurz': 'Die Liste zeigt den letzten bekannten Stand.',
	'offline.station.laeuft': 'Ansehen, was zuletzt bekannt war -- die Liste bleibt stehen.',
	'offline.station.alt1': 'Neue Bestellungen fehlen, solange die Verbindung weg ist.',
	'offline.station.alt2': 'Stornierte oder geänderte Positionen können hier noch als offen stehen.',
	'offline.station.braucht': 'Fertig markieren und Bon drucken -- das läuft über den Server und wird gerade abgelehnt.',
	'offline.kasse.kurz': 'Kassieren braucht die Verbindung.',
	'offline.kasse.laeuft': 'Artikel zusammenstellen -- die Auswahl bleibt erhalten.',
	'offline.kasse.alt': 'Bestände und Preise sind der Stand vom letzten Abruf.',
	'offline.kasse.braucht': 'Kassieren und Bon-Nummer vergeben. Ohne Verbindung entsteht kein Bon -- lieber warten, statt Ware ohne Beleg herauszugeben.',
	'offline.verwaltung.kurz': 'Angezeigte Zahlen sind der Stand vom letzten Abruf.',
	'offline.verwaltung.laeuft': 'Ansehen und Nachschlagen.',
	'offline.verwaltung.alt': 'Auswertung, Umsätze und Bestände: der Stand vom letzten erfolgreichen Abruf, nicht von jetzt.',
	'offline.verwaltung.braucht': 'Speichern. Änderungen gehen ohne Verbindung verloren -- erst wieder verbinden, dann eintragen.',
	'offline.meine.kurz': 'Der Status ist der letzte bekannte.',
	'offline.meine.laeuft': 'Ansehen, was von hier aus abgeschickt wurde.',
	'offline.meine.alt': 'Ob etwas inzwischen fertig ist, kann hier gerade nicht ankommen.',
	'offline.tisch.laeuft': 'Warenkorb ändern, Sonderwünsche eintragen.',
	'offline.tisch.alt1': 'Der Status der Positionen (in Arbeit/fertig) und der offene Betrag.',
	'offline.tisch.alt2': 'Bestände: was hier noch verfügbar aussieht, kann anderswo schon weg sein.',
	'offline.tisch.braucht': 'Bezahlen, Stornieren und Ändern bereits gesendeter Positionen.',
	'offline.liste.laeuft': 'Tische öffnen und Bestellungen aufnehmen.',
	'offline.liste.alt': 'Offene Beträge und die Anzahl offener Positionen je Tisch.',
	'offline.liste.braucht': 'Bezahlen.',

	// ------------------------------------------ Allgemein (Knöpfe)
	'allgemein.schliessen': 'Schließen',
	'allgemein.ok': 'OK',
	'allgemein.loeschen': 'Löschen',
	'allgemein.unbekannt': 'Unbekannt',

	// ------------------------------------------------- Nachrichten
	'nachrichten.titel': 'Nachrichten',
	'nachrichten.schliessen': 'Nachrichten schließen',
	'nachrichten.keine': 'Noch keine Nachrichten.',
	'nachrichten.platzhalter': 'Nachricht an alle…',
	'nachrichten.feld': 'Nachricht',
	'nachrichten.senden': 'Senden',
	'nachrichten.ausblenden': 'Nachricht ausblenden',
	'nachrichten.sendenFehler': 'Nachricht konnte nicht gesendet werden',
	'nachrichten.sendenFehlerStatus': (p: { status: number }) => `Nachricht konnte nicht gesendet werden (${p.status})`,
	'nachrichten.ladenFehler': 'Nachrichten konnten nicht geladen werden',

	// ------------------------------------------------- Ausverkauft
	'ausverkauft.titel': 'Leider ausverkauft',
	'ausverkauft.ersatzWaehlen': 'Ersatz wählen',
	'ausverkauft.ersatzlos': 'Ersatzlos, erledigt',
	'ausverkauft.spaeter': 'Später entscheiden',
	'ausverkauft.fussnote': 'Ungelöste Fälle stehen weiter unter „Bestellungen“.',
	'ausverkauft.ersatzFehler': 'Ersatz konnte nicht gebucht werden',

	// -------------------------------------------------- Restmengen
	'restmengen.titel': 'Restmengen',
	'restmengen.hinweis': 'Nur Artikel mit Bestandsführung. Bei Gerichten ist die Zahl schon über die Zutaten gerechnet — sie sagt, wie viele davon noch machbar sind.',
	'restmengen.keine': 'Für keinen Artikel wird ein Bestand geführt.',
	'restmengen.aus': 'aus',
	'restmengen.ausverkauft': (p: { anzahl: number }) => `${p.anzahl} ${p.anzahl === 1 ? 'Artikel ist' : 'Artikel sind'} ausverkauft.`,

	// ------------------------------------------ Allgemein (an/aus)
	'allgemein.an': 'an',
	'allgemein.aus': 'aus',

	// ---------------------------------------------- Ansichtssperre
	'sperre.pinFalsch': 'Falscher PIN.',
	'sperre.pinPruefFehler': 'PIN konnte nicht geprüft werden — keine Verbindung?',
	'sperre.keinZugriff': 'Kein Zugriff',
	'sperre.diesesGeraet': 'Dieses Gerät',
	'sperre.nichtFreigegeben': (p: { wer: string; titel: string }) => `${p.wer} ist für „${p.titel}“ nicht freigegeben. Das lässt sich in der Verwaltung unter Personal ändern.`,
	'sperre.zurueck': 'Zurück zur Anmeldung',
	'sperre.gesperrt': (p: { titel: string }) => `${p.titel} gesperrt`,
	'sperre.pinBitte': 'Bitte PIN eingeben, um fortzufahren.',
	'sperre.prueft': 'Prüft …',
	'sperre.entsperren': 'Entsperren',

	// -------------------------------------------------------- Menü
	'menue.bestellung': 'Bestellung',
	'menue.ausgabe': 'Ausgabe',
	'menue.angemeldetAls': 'Angemeldet als',
	'menue.ansichtWechseln': 'Ansicht wechseln',
	'menue.andereStation': 'Andere Ausgabestelle wählen',
	'menue.abmelden': 'Abmelden',

	// ----------------------------------------------- Einstellungen
	'einstellungen.titel': 'Einstellungen',
	'einstellungen.schriftgroesse': 'Schriftgröße',
	'einstellungen.schrift.klein': 'Klein',
	'einstellungen.schrift.normal': 'Normal',
	'einstellungen.schrift.gross': 'Groß',
	'einstellungen.schrift.sehrGross': 'Sehr groß',
	'einstellungen.darstellung': 'Darstellung',
	'einstellungen.theme.system': 'System',
	'einstellungen.theme.hell': 'Hell',
	'einstellungen.theme.dunkel': 'Dunkel',
	'einstellungen.bestaetigung': 'Bestätigung vor dem Kassieren',
	'einstellungen.automatisch': (p: { wert: string }) => `Automatisch (${p.wert})`,
	'einstellungen.immer': 'Immer',
	'einstellungen.nie': 'Nie',
	'einstellungen.uebersteuert': 'Übersteuert nur für dich die Vorgabe aus der Verwaltung.',
	'einstellungen.tischauswahl': 'Tischauswahl öffnet mit',
	'einstellungen.liste': 'Liste',
	'einstellungen.zahlenfeld': 'Zahlenfeld',
	'einstellungen.produktauswahl': 'Produktauswahl öffnet mit',
	'einstellungen.kacheln': 'Kacheln',
	'einstellungen.suche': 'Suche',
	'einstellungen.suchtastatur': 'Tastatur der Produktsuche',
	'einstellungen.alphabet': 'Alphabet',
	'einstellungen.tastatur': 'Tastatur',
	'einstellungen.stand': 'Stand dieser App'
};

/**
 * Die Form, die jede Übersetzung erfüllen muss: dieselben Schlüssel, bei
 * Texten mit Platzhaltern dieselben Parameter.
 */
export type Texte = typeof de;
export type TextSchluessel = keyof Texte;
