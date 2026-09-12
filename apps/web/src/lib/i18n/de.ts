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
	'einstellungen.stand': 'Stand dieser App',

	// ---------------------------------------- Allgemein (Aktionen)
	'allgemein.abbrechen': 'Abbrechen',
	'allgemein.entfernen': 'Entfernen',
	'allgemein.uebernehmen': 'Übernehmen',
	'allgemein.suchen': 'Suchen…',
	'allgemein.ungueltigerPreis': 'Ungültiger Preis',

	// --------------------------------------------- Status und Zeit
	'status.offen': 'wartet auf Bearbeitung',
	'status.inArbeit': 'wird zubereitet',
	'status.fertig': 'abgeschlossen',
	'status.serviert': 'serviert',
	'status.storniert': 'storniert',
	'zeit.minuten': (p: { minuten: number }) => `${p.minuten} Min`,

	// ---------------------------------------------------- Produkte
	'produkt.aus': 'Aus',
	'produkt.ausverkauft': 'ausverkauft',
	'produkt.nurNoch': (p: { anzahl: number }) => `nur noch ${p.anzahl}×`,
	'produkt.noch': (p: { anzahl: number }) => `noch ${p.anzahl}`,
	'produkt.keinTreffer': 'Kein Artikel passt.',
	'produkt.keinGefunden': 'Kein Artikel gefunden.',
	'produkt.suchen': 'Artikel suchen',
	'produkt.buchstabeAntippen': 'Buchstabe antippen …',
	'produkt.neuAnfangen': 'Neu anfangen',
	'produkt.ohneKategorie': 'Ohne Kategorie',
	'produkt.uebrige': 'Übrige',
	'produkt.dauertNormalerweise': (p: { minuten: number }) => `dauert normalerweise ~${p.minuten} Min`,
	'katalog.ladenFehler': 'Katalog konnte nicht geladen werden',

	// ----------------------------------------- Position bearbeiten
	'position.proStueck': (p: { preis: string }) => `${p.preis} / Stück`,
	'position.statt': (p: { preis: string }) => `statt ${p.preis}`,
	'position.weniger': 'Weniger',
	'position.mehr': 'Mehr',
	'position.abspaltenHinweis': (p: { rest: number }) => `1 Einheit wird mit diesen Angaben abgespalten, ${p.rest} behalten die bisherigen Angaben.`,
	'position.abspaltenSchalter': 'Nur eine Einheit mit diesen Angaben abspalten (Rest bleibt unverändert)',
	'position.aendertAlle': (p: { anzahl: number }) => `Ändert alle ${p.anzahl} Einheiten dieser Position.`,
	'position.sonderwunsch': 'Sonderwunsch',
	'position.sonderwunschPlatzhalter': 'Sonderwunsch eintippen',
	'position.sonderwunschBeispiel': 'z. B. ohne Zwiebeln',
	'position.preisAbweichend': 'Preis pro Stück abweichend',
	'position.preisEineEinheit': (p: { preis: string }) => `Preis für diese 1 Einheit: ${p.preis}`,
	'position.fuerEinenUebernehmen': 'Für 1 übernehmen',

	// --------------------------------------------------------- Mix
	'mix.titel': (p: { name: string }) => `${p.name} zusammenstellen`,
	'mix.hinweis': 'Zutaten antippen. Mehrfach tippen für doppelt.',
	'mix.keineZutaten': 'Für dieses Getränk sind noch keine Zutaten hinterlegt -- das geht in der Verwaltung unter Speisekarte.',
	'mix.weniger': (p: { name: string }) => `${p.name} weniger`,
	'mix.zusatz': 'Zusatz (frei)',
	'mix.zusatzBeispiel': 'z. B. wenig Eis, extra Limette',
	'mix.inDenWarenkorb': (p: { preis: string }) => `In den Warenkorb · ${p.preis}`,

	// ------------------------------------------------------ Ersatz
	'ersatz.waehlen': 'Ersatzartikel wählen',
	'ersatz.titel': (p: { name: string }) => `Ersatz für ${p.name}`,
	'ersatz.hinweis': 'Der gewählte Artikel wird derselben Bestellung zugeordnet — nicht als zweite Bestellung. Die Ausgabestelle sieht weiterhin einen Vorgang.',

	// ----------------------------------- Storno mehrerer Einheiten
	'storno.titel': (p: { name: string }) => `${p.name} stornieren`,
	'storno.welche': 'Welche Einheiten sollen storniert werden?',
	'storno.auswahlAufheben': 'Auswahl aufheben',
	'storno.alleAuswaehlen': (p: { anzahl: number }) => `Alle ${p.anzahl} auswählen`,
	'storno.bezahlt': (p: { betrag: string }) => `bezahlt ${p.betrag}`,
	'storno.rueckgabe': (p: { betrag: string }) => `Davon bereits bezahlt: ${p.betrag} — dieser Betrag muss dem Gast zurückgegeben werden.`,
	'storno.nichtsAusgewaehlt': 'Nichts ausgewählt',
	'storno.anzahlStornieren': (p: { anzahl: number }) => `${p.anzahl} stornieren`,

	// -------------------------------------- Bestellstatus am Tisch
	'tischstatus.nichtsBestellt': 'Für diesen Tisch ist noch nichts bestellt.',
	'tischstatus.nurStornierbar': 'schon an der Station · nur stornierbar',
	'tischstatus.nochAenderbar': 'noch änderbar',
	'tischstatus.nochAenderbarSekunden': (p: { sekunden: number }) => `noch änderbar · ${p.sekunden} s`,
	'tischstatus.gestartet': 'gestartet',
	'tischstatus.fertig': 'fertig',
	'tischstatus.alle': 'Alle',
	'tischstatus.nurMeine': 'Nur meine',
	'tischstatus.fertigeAusgeblendet': 'Fertige ausgeblendet',
	'tischstatus.fertigeEingeblendet': 'Fertige eingeblendet',
	'tischstatus.bezahlteAusgeblendet': 'Bezahlte ausgeblendet',
	'tischstatus.bezahlteEingeblendet': 'Bezahlte eingeblendet',
	'tischstatus.verbindungInstabil': 'Verbindung gerade instabil — dieser leere Stand ist evtl. nicht aktuell.',
	'tischstatus.keineEigenen': 'Keine eigenen Bestellungen an diesem Tisch.',
	'tischstatus.allesFertigBezahlt': 'Alles hier ist schon fertig und bezahlt.',
	'tischstatus.allesBezahlt': 'Alles hier ist schon bezahlt.',
	'tischstatus.allesFertig': 'Alles hier ist schon fertig.',
	'tischstatus.stornieren': 'stornieren',
	'tischstatus.bearbeiten': 'bearbeiten',
	'tischstatus.langsam': 'Wird gesendet – dauert länger als gewöhnlich',
	'tischstatus.rueckgabeTitel': 'Bereits bezahlt und storniert -- Betrag zurückgeben',
	'tischstatus.zurueck': (p: { betrag: string }) => `↩ ${p.betrag} zurück`,
	'tischstatus.bereitsBezahltTitel': (p: { betrag: string }) => `${p.betrag} bereits bezahlt`,
	'tischstatus.bezahlt': '✓ bezahlt',
	'tischstatus.teilBezahlt': (p: { bezahlt: number; anzahl: number }) => `✓ ${p.bezahlt}/${p.anzahl} bezahlt`,
	'tischstatus.kennung': 'Kennung dieser Position',
	'tischstatus.kennungen': 'Kennungen dieser Positionen',
	'tischstatus.bestellt': (p: { zeit: string }) => `· bestellt ${p.zeit}`,
	'tischstatus.wartet': (p: { dauer: string }) => `· wartet ${p.dauer}`,
	'tischstatus.positionenAnzeigen': (p: { anzahl: number }) => `${p.anzahl} Positionen anzeigen`,
	'tischstatus.positionenVerbergen': (p: { anzahl: number }) => `${p.anzahl} Positionen verbergen`,
	'tischstatus.wirklichStornieren': (p: { anzahl: number; name: string }) => `${p.anzahl}× "${p.name}" wirklich stornieren?`,
	'tischstatus.bereitsBezahltRueckgabe': (p: { betrag: string }) => `Bereits bezahlt: ${p.betrag} — dieser Betrag muss dem Gast zurückgegeben werden.`,
	'tischstatus.stornoZurueckgegeben': 'Storno, Betrag zurückgegeben',
	'tischstatus.stornoNichtZurueckgegeben': 'Storno, Betrag noch nicht zurückgegeben',

	// -------------------------------------------------- Zeit (Uhr)
	'zeit.uhr': (p: { zeit: string }) => `${p.zeit} Uhr`,

	// ---------------------------------------------------- Bezahlen
	'bezahlen.titel': 'Bezahlen',
	'bezahlen.ladenFehler': 'Rechnung konnte nicht geladen werden.',
	'bezahlen.fehlgeschlagen': 'Bezahlen fehlgeschlagen.',
	'bezahlen.laedt': 'Lade Rechnung …',
	'bezahlen.pausiert': (p: { fehler: string }) => `${p.fehler} — Abrechnen ist pausiert, bis die Rechnung wieder erfolgreich geladen werden konnte.`,
	'bezahlen.eineUnterwegs': 'Diese Bestellung ist noch nicht angekommen — sobald sie gebucht ist, kannst du sie hier abrechnen.',
	'bezahlen.mehrereUnterwegs': (p: { anzahl: number }) => `${p.anzahl} Bestellungen sind noch nicht angekommen — sobald sie gebucht sind, kannst du sie hier abrechnen.`,
	'bezahlen.wirdGesendet': 'wird gesendet',
	'bezahlen.summe': (p: { betrag: string }) => `Summe ${p.betrag}`,
	'bezahlen.nichtsOffen': 'Keine offenen, unbezahlten Positionen an diesem Tisch.',
	'bezahlen.antippen': 'Position antippen, um sie zur Abrechnung hinzuzufügen.',
	'bezahlen.einzelpreis': (p: { preis: string }) => `à ${p.preis}`,
	'bezahlen.einheitEntfernen': (p: { name: string }) => `Eine Einheit von ${p.name} aus der Abrechnung entfernen`,
	'bezahlen.allesAbwaehlen': 'Alles ausgewählt · abwählen',
	'bezahlen.teilbetragAlles': 'Teilbetrag · alles auswählen',
	'bezahlen.allesAuswaehlen': 'Alles auswählen',
	'bezahlen.erhaltenEingeben': 'Erhaltenen Betrag eingeben',
	'bezahlen.zuNiedrigGesamt': 'Erhaltener Betrag ist niedriger als die Gesamtsumme.',
	'bezahlen.zuNiedrigTeil': 'Erhaltener Betrag ist niedriger als der Teilbetrag.',
	'bezahlen.trinkgeld': (p: { betrag: string }) => `Trinkgeld: ${p.betrag}`,
	'bezahlen.rueckgeld': (p: { betrag: string }) => `Rückgeld: ${p.betrag}`,
	'bezahlen.trinkgeldDa': 'Gast lässt das Rückgeld als Trinkgeld da',
	'bezahlen.wirdGebucht': 'Wird gebucht …',
	'bezahlen.wirdGebuchtLangsam': 'Wird gebucht … dauert länger als gewöhnlich',
	'bezahlen.alsBezahltMarkieren': 'Als bezahlt markieren',
	'bezahlen.zuZahlen': (p: { betrag: string }) => `Zu zahlen: ${p.betrag}`,
	'bezahlen.erhalten': 'Erhalten',
	'bezahlen.bestaetigenGesamt': (p: { betrag: string }) => `${p.betrag} (die Gesamtsumme) jetzt als bezahlt markieren?`,
	'bezahlen.bestaetigenTeil': (p: { betrag: string }) => `${p.betrag} (den Teilbetrag) jetzt als bezahlt markieren?`,
	'bezahlen.bezahltMarkieren': 'Bezahlt markieren',

	// ------------------------------------- Allgemein (Wiederholen)
	'allgemein.erneutVersuchen': 'Erneut versuchen',

	// ----------------------------- Warnzähler (Meine Bestellungen)
	'warnung.nichtAngekommen': (p: { anzahl: number }) => `${p.anzahl} noch nicht beim Server angekommen oder braucht eine Entscheidung`,
	'warnung.allesAngekommen': 'Alles beim Server angekommen',
	'warnung.unbezahlt': (p: { anzahl: number }) => `${p.anzahl} unbezahlte Position${p.anzahl === 1 ? '' : 'en'} trotz Sofortabrechnung`,
	'warnung.allesBezahlt': 'Alles bezahlt',
	'warnung.rueckerstattung': (p: { anzahl: number }) => `${p.anzahl} offene Rückerstattung${p.anzahl === 1 ? '' : 'en'}`,
	'warnung.rueckerstattungLang': (p: { anzahl: number }) => `${p.anzahl} offene Rückerstattung${p.anzahl === 1 ? '' : 'en'} -- bereits bezahlt, aber storniert`,
	'warnung.keineRueckerstattung': 'Keine offene Rückerstattung',
	'warnung.inZubereitung': (p: { anzahl: number }) => `${p.anzahl} Position${p.anzahl === 1 ? '' : 'en'} noch in Zubereitung`,
	'warnung.nichtsInZubereitung': 'Nichts mehr in Zubereitung',

	// -------------------------------------------------- Tischliste
	'tische.titel': 'Tische',
	'tische.nichtGefunden': (p: { nummer: string }) => `Tisch ${p.nummer} nicht gefunden`,
	'tische.meineBestellungen': 'Meine Bestellungen',
	'tische.auswahlArt': 'Art der Tischauswahl',
	'tische.liste': 'Tischliste',
	'tische.zahlenfeld': '# Zahlenfeld',
	'tische.tischnummer': 'Tischnummer',
	'tische.sitzplanFehler': (p: { fehler: string }) => `Der Sitzplan konnte nicht geladen werden — ${p.fehler}`,
	'tische.inArbeit': (p: { anzahl: number }) => `${p.anzahl} in Arbeit`,
	'tische.betragOffen': 'Betrag offen',
	'tische.nochOffen': (p: { betrag: string }) => `Noch offen: ${p.betrag}`,

	// ------------------------------------------- Tisch (Bestellen)
	'tisch.stornierenFehler': 'Stornieren fehlgeschlagen',
	'tisch.bearbeitenFehler': 'Bearbeiten fehlgeschlagen',
	'tisch.ebenfallsAusverkauft': (p: { name: string }) => `${p.name} ist ebenfalls ausverkauft — bitte etwas anderes wählen.`,
	'tisch.nichtGefunden': 'Tisch nicht gefunden.',
	'tisch.zurueckZuTischen': 'Zurück zu den Tischen',
	'tisch.statusSchliessen': 'Status schließen',
	'tisch.statusOeffnen': 'Status öffnen',
	'tisch.bezahlenBetrag': (p: { betrag: string }) => `Bezahlen (${p.betrag})`,
	'tisch.kachelnAnzeigen': 'Kategorie-Kacheln anzeigen',
	'tisch.sucheAnzeigen': 'Buchstaben-Suche anzeigen',
	'tisch.warenkorb': 'Warenkorb',
	'tisch.warenkorbSchliessen': 'Warenkorb schließen',
	'tisch.offen': (p: { betrag: string }) => `${p.betrag} offen`,
	'tisch.geradeAbgeschickt': 'Gerade abgeschickt',
	'tisch.verwerfen': 'Verwerfen',
	'tisch.alleBestellungen': 'Alle Bestellungen ansehen →',
	'tisch.nichtsAusgewaehlt': 'Noch nichts ausgewählt.',
	'tisch.preisGeaendert': (p: { neu: string; alt: string }) => `Preis geändert: ${p.neu} statt ${p.alt}`,
	'tisch.zeileBearbeiten': (p: { name: string }) => `${p.name} bearbeiten`,
	'tisch.zeileEntfernen': (p: { name: string }) => `${p.name} entfernen`,
	'tisch.gesamt': 'Gesamt',
	'tisch.wirdGesendet': 'Wird gesendet …',
	'tisch.bestellungSenden': 'Bestellung senden',

	// ------------------------------- Versandstand einer Bestellung
	'versand.entwurf': 'Entwurf',
	'versand.wirdGesendet': 'wird gesendet',
	'versand.bestaetigt': 'bestätigt',
	'versand.abgelehnt': 'gerade ausverkauft',
	'versand.fehlgeschlagen': 'fehlgeschlagen',
	'versand.wartetAufAnmeldung': 'wartet auf Anmeldung',

	// ------------------------------------------ Allgemein (Fehler)
	'allgemein.unbekannterFehler': 'unbekannter Fehler',

	// ---------------------------------------- Versandstand (Liste)
	'versand.teilsAusverkauft': 'teils ausverkauft',

	// ------------------------------------------ Meine Bestellungen
	'meine.verwerfenAbgelehnt': (p: { fehler: string }) => `Diese vom Server abgelehnte Bestellung wirklich verwerfen? (${p.fehler})`,
	'meine.verwerfenUngesendet': 'Diese noch nicht gesendete Bestellung wirklich verwerfen?',
	'meine.stornierenFrage': (p: { name: string }) => `„${p.name}" wirklich stornieren?`,
	'meine.stornierenFrageBezahlt': (p: { name: string; betrag: string }) => `„${p.name}" wirklich stornieren?\n\nBereits bezahlt: ${p.betrag}.\nDieser Betrag muss dem Gast zurückgegeben werden.`,
	'meine.unterwegs': (p: { anzahl: number }) => `${p.anzahl === 1 ? 'Bestellung' : 'Bestellungen'} unterwegs oder braucht eine Entscheidung`,
	'meine.rueckerstattung': (p: { anzahl: number }) => `${p.anzahl} offene Rückerstattung${p.anzahl === 1 ? '' : 'en'} — bereits bezahlt, aber storniert, siehe unten`,
	'meine.rueckerstattungOffen': (p: { betrag: string }) => `Rückerstattung offen — ${p.betrag}`,
	'meine.rueckerstattungHinweis': 'Diese Positionen wurden storniert, waren aber schon bezahlt.',
	'meine.zurueckgegeben': 'zurückgegeben',
	'meine.nochOffen': 'Noch offen — direkt abrechnen',
	'meine.abrechnen': 'Abrechnen',
	'meine.allesGesendet': '✓ Alles gesendet — keine offenen Bestellungen.',
	'meine.offlineUnsicher': 'Keine bekannten offenen Bestellungen — aber die Verbindung ist gerade unterbrochen, das ist also nicht sicher aktuell.',
	'meine.ueberarbeiten': (p: { anzahl: number }) => `⚠ Diese Bestellung muss überarbeitet werden — ${p.anzahl} ${p.anzahl === 1 ? 'Position ist' : 'Positionen sind'} ausverkauft. Der Gast wartet auf eine Entscheidung.`,
	'meine.ohneErsatzTitel': 'Ohne Ersatz erledigen -- der Gast bekommt diese Position nicht',
	'meine.ersatzlos': 'ersatzlos',
	'meine.ersatzGebucht': (p: { name: string }) => `Ersatz: ${p.name}`,
	'meine.gebucht': 'gebucht',
	'meine.abgelehnt': (p: { fehler: string }) => `⚠ Vom Server abgelehnt: ${p.fehler}`,
	'meine.stornieren': 'Stornieren',
	'meine.verlauf': 'Verlauf',
	'meine.alleTische': 'Alle Tische',
	'meine.nochKeine': 'Noch keine Bestellungen in dieser Schicht.'
};

/**
 * Die Form, die jede Übersetzung erfüllen muss: dieselben Schlüssel, bei
 * Texten mit Platzhaltern dieselben Parameter.
 */
export type Texte = typeof de;
export type TextSchluessel = keyof Texte;
