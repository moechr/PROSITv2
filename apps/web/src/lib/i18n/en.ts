import type { Texte } from './de';

/**
 * Englische Texte. Die Form ist an `de.ts` gebunden: Fehlt hier ein
 * Schlüssel oder steht einer zu viel, schlägt der Build fehl.
 *
 * Englisch für ein deutsches Fest -- also britische Schreibweise und
 * Begriffe, die eine Aushilfe ohne Deutschkenntnisse versteht, keine
 * wörtlichen Übertragungen.
 *
 * Glossar -- dieselben Begriffe überall, sonst sucht eine Aushilfe den
 * "Ticket"-Knopf, der auf der nächsten Seite "Receipt" heißt:
 *   Bedienung (Ansicht)  -> Waiter        Ausgabestelle/Station -> Station
 *   POS-Kasse            -> POS           Verwaltung            -> Admin
 *   Tisch                -> table         Bestellung            -> order
 *   Position             -> item          Artikel               -> product
 *   Bon/Laufzettel       -> ticket        Kassieren/Zahlung     -> payment
 *   Storno/stornieren    -> void          Direktverkauf         -> counter sale
 *   ausverkauft          -> sold out      Personal              -> staff
 */
export const en: Texte = {
	// ---------------------------------------------------------- Allgemein
	'allgemein.sprache': 'Language',

	// ------------------------------------------------ Persönliche Einstellungen
	'einstellungen.sprache.hinweis': 'Applies to you on every device you sign in on.',

	// ---------------------------------------------------- Bildschirmtastatur
	'tastatur.bezeichnung': 'On-screen keyboard',
	'tastatur.grossbuchstabe': 'Shift',
	'tastatur.loeschen': 'Delete character',
	'tastatur.leerzeichen': 'Space',
	'tastatur.fertig': 'Done',
	'tastatur.ausblenden': 'Hide keyboard',

	// --------------------------------------------------- Ansichten
	'ansicht.bedienung': 'Waiter',
	'ansicht.kasse': 'POS',
	'ansicht.station': 'Station',
	'ansicht.verwaltung': 'Admin',

	// ------------------------------------------------------ Fehler
	'fehler.unbekannt': 'Unknown error',
	'fehler.keineVerbindung': 'No connection to the server.',

	// --------------------------------------------------- Anmeldung
	'anmeldung.untertitel': 'Ordering system for club festivals',
	'anmeldung.personal': 'Staff',
	'anmeldung.ohneVerbindungListe': 'Offline -- showing the last known list.',
	'anmeldung.namePlatzhalter': 'Enter name',
	'anmeldung.keinPersonal': 'No staff set up yet -- enter any name, or add staff under Admin → Staff.',
	'anmeldung.ansicht': 'View',
	'anmeldung.keineAnsicht': 'No view is enabled for this person — change that under Admin → Staff.',
	'anmeldung.pin': 'PIN',
	'anmeldung.pinPlatzhalter': 'Enter PIN',
	'anmeldung.wirdAngemeldet': 'Signing in …',
	'anmeldung.einloggen': 'Sign in',
	'anmeldung.server': 'Server:',
	'anmeldung.personalFehler': 'Could not load staff',
	'anmeldung.fehlgeschlagen': 'Sign-in failed',
	'anmeldung.fehlgeschlagenPunkt': 'Sign-in failed.',
	'anmeldung.fehlgeschlagenStatus': (p: { status: number }) => `Sign-in failed (${p.status}).`,
	'anmeldung.pinNoetig': 'This person has a PIN.',
	'anmeldung.pinFalsch': 'Wrong PIN.',
	'anmeldung.offlineOhneToken': 'Offline, and no sign-in saved on this device yet -- a connection is needed once.',

	// ---------------------------------------- Allgemeine Bausteine
	'allgemein.laedt': 'Loading…',
	'allgemein.laedtAria': 'Loading',
	'allgemein.menue': 'Menu',
	'nachrichten.anzeigen': 'Show messages',

	// ------------------------------------------- Redundanz-Hinweis
	'ha.schreibgeschuetzt.lage': '⚠ This server cannot save anything right now —',
	'ha.schreibgeschuetzt.aktion': 'please fetch the admin immediately.',
	'ha.schreibgeschuetzt.folge': 'Orders stay saved on this device in the meantime.',
	'ha.ohneReserve.lage': '⚠ Emergency mode: the backup server is missing —',
	'ha.ohneReserve.aktion': 'please fetch the admin.',
	'ha.ohneReserve.folge': 'Ordering, payment and printing carry on as normal.',

	// -------------------------------------------------- Verbindung
	'verbindung.haengtSeit': (p: { minuten: number }) => `⚠ An order has been stuck for ${p.minuten} min and hasn't gone out yet — check the connection.`,
	'verbindung.gestoertSeit': (p: { minuten: number }) => `⚠ Connection down for ${p.minuten} min — check the connection.`,
	'verbindung.instabilTitel': 'Connection unstable right now, retrying automatically',
	'verbindung.instabilPraefix': '! Connection unstable —',
	'verbindung.erklaerungAusblenden': 'Hide explanation',
	'verbindung.wasHeisstDas': 'What does this mean right now?',
	'verbindung.laeuftWeiter': 'Still works',
	'verbindung.kannVeraltetSein': 'May be out of date',
	'verbindung.brauchtVerbindung': 'Needs the connection again',
	'verbindung.schluss': 'As soon as the connection is back, the app fetches the current state by itself.',
	'verbindung.speisekarteVeraltetTitel': 'Menu/seating plan could not be reloaded at start-up, showing the last known state',
	'verbindung.speisekarteVeraltet': '! Menu may be out of date — updating automatically',
	'verbindung.titel.ok': 'Connected to the server',
	'verbindung.titel.instabil': 'Connection is shaky -- retrying automatically',
	'verbindung.titel.gestoert': 'No connection to the server',
	'verbindung.wort.ok': 'Online',
	'verbindung.wort.instabil': 'Connecting …',
	'verbindung.wort.gestoert': 'Offline',
	'verbindung.aria.ok': 'Connection to the server: online',
	'verbindung.aria.instabil': 'Connection to the server: unstable',
	'verbindung.aria.gestoert': 'Connection to the server: offline',

	// ----------------------------------------- Offline-Erklärungen
	'offline.bestellenLaeuft': 'Ordering: the order is saved on this device and goes out automatically as soon as it can.',
	'offline.bestellenGehtWeiter': 'Ordering carries on, figures may be out of date.',
	'offline.station.kurz': 'The list shows the last known state.',
	'offline.station.laeuft': 'Viewing what was last known -- the list stays in place.',
	'offline.station.alt1': 'New orders are missing while the connection is down.',
	'offline.station.alt2': 'Voided or changed items may still show as open here.',
	'offline.station.braucht': 'Marking as done and printing tickets -- that goes through the server and is refused right now.',
	'offline.kasse.kurz': 'Payment needs the connection.',
	'offline.kasse.laeuft': 'Putting products together -- the selection is kept.',
	'offline.kasse.alt': 'Stock levels and prices are as of the last update.',
	'offline.kasse.braucht': 'Taking payment and assigning a ticket number. Without a connection no ticket is created -- better to wait than to hand out goods without a receipt.',
	'offline.verwaltung.kurz': 'Figures shown are as of the last update.',
	'offline.verwaltung.laeuft': 'Viewing and looking things up.',
	'offline.verwaltung.alt': 'Reports, revenue and stock: as of the last successful update, not right now.',
	'offline.verwaltung.braucht': 'Saving. Changes are lost without a connection -- reconnect first, then enter them.',
	'offline.meine.kurz': 'The status is the last known one.',
	'offline.meine.laeuft': 'Viewing what was sent from here.',
	'offline.meine.alt': 'Whether something is done by now cannot reach this device right now.',
	'offline.tisch.laeuft': 'Changing the cart, adding special requests.',
	'offline.tisch.alt1': 'The status of items (in progress/done) and the amount due.',
	'offline.tisch.alt2': 'Stock: what still looks available here may already be gone elsewhere.',
	'offline.tisch.braucht': 'Payment, voiding and changing items that have already been sent.',
	'offline.liste.laeuft': 'Opening tables and taking orders.',
	'offline.liste.alt': 'Amounts due and the number of open items per table.',
	'offline.liste.braucht': 'Payment.',

	// ------------------------------------------ Allgemein (Knöpfe)
	'allgemein.schliessen': 'Close',
	'allgemein.ok': 'OK',
	'allgemein.loeschen': 'Delete',
	'allgemein.unbekannt': 'Unknown',

	// ------------------------------------------------- Nachrichten
	'nachrichten.titel': 'Messages',
	'nachrichten.schliessen': 'Close messages',
	'nachrichten.keine': 'No messages yet.',
	'nachrichten.platzhalter': 'Message to everyone…',
	'nachrichten.feld': 'Message',
	'nachrichten.senden': 'Send',
	'nachrichten.ausblenden': 'Dismiss message',
	'nachrichten.sendenFehler': 'Message could not be sent',
	'nachrichten.sendenFehlerStatus': (p: { status: number }) => `Message could not be sent (${p.status})`,
	'nachrichten.ladenFehler': 'Messages could not be loaded',

	// ------------------------------------------------- Ausverkauft
	'ausverkauft.titel': 'Sorry, sold out',
	'ausverkauft.ersatzWaehlen': 'Choose replacement',
	'ausverkauft.ersatzlos': 'No replacement, done',
	'ausverkauft.spaeter': 'Decide later',
	'ausverkauft.fussnote': 'Unresolved cases stay listed under “Orders”.',
	'ausverkauft.ersatzFehler': 'Replacement could not be booked',

	// -------------------------------------------------- Restmengen
	'restmengen.titel': 'Stock left',
	'restmengen.hinweis': 'Only products with stock tracking. For dishes the number is already calculated from the ingredients — it says how many can still be made.',
	'restmengen.keine': 'No product has stock tracking.',
	'restmengen.aus': 'out',
	'restmengen.ausverkauft': (p: { anzahl: number }) => `${p.anzahl} ${p.anzahl === 1 ? 'product is' : 'products are'} sold out.`,

	// ------------------------------------------ Allgemein (an/aus)
	'allgemein.an': 'on',
	'allgemein.aus': 'off',

	// ---------------------------------------------- Ansichtssperre
	'sperre.pinFalsch': 'Wrong PIN.',
	'sperre.pinPruefFehler': 'Could not check the PIN — no connection?',
	'sperre.keinZugriff': 'No access',
	'sperre.diesesGeraet': 'This device',
	'sperre.nichtFreigegeben': (p: { wer: string; titel: string }) => `${p.wer} is not allowed to use “${p.titel}”. You can change that under Admin → Staff.`,
	'sperre.zurueck': 'Back to sign-in',
	'sperre.gesperrt': (p: { titel: string }) => `${p.titel} locked`,
	'sperre.pinBitte': 'Please enter the PIN to continue.',
	'sperre.prueft': 'Checking …',
	'sperre.entsperren': 'Unlock',

	// -------------------------------------------------------- Menü
	'menue.bestellung': 'Ordering',
	'menue.ausgabe': 'Station',
	'menue.angemeldetAls': 'Signed in as',
	'menue.ansichtWechseln': 'Switch view',
	'menue.andereStation': 'Choose another station',
	'menue.abmelden': 'Sign out',

	// ----------------------------------------------- Einstellungen
	'einstellungen.titel': 'Settings',
	'einstellungen.schriftgroesse': 'Font size',
	'einstellungen.schrift.klein': 'Small',
	'einstellungen.schrift.normal': 'Normal',
	'einstellungen.schrift.gross': 'Large',
	'einstellungen.schrift.sehrGross': 'Very large',
	'einstellungen.darstellung': 'Appearance',
	'einstellungen.theme.system': 'System',
	'einstellungen.theme.hell': 'Light',
	'einstellungen.theme.dunkel': 'Dark',
	'einstellungen.bestaetigung': 'Confirm before taking payment',
	'einstellungen.automatisch': (p: { wert: string }) => `Automatic (${p.wert})`,
	'einstellungen.immer': 'Always',
	'einstellungen.nie': 'Never',
	'einstellungen.uebersteuert': 'Overrides the admin default for you only.',
	'einstellungen.tischauswahl': 'Table selection opens with',
	'einstellungen.liste': 'List',
	'einstellungen.zahlenfeld': 'Number pad',
	'einstellungen.produktauswahl': 'Product selection opens with',
	'einstellungen.kacheln': 'Tiles',
	'einstellungen.suche': 'Search',
	'einstellungen.suchtastatur': 'Product search keyboard',
	'einstellungen.alphabet': 'Alphabet',
	'einstellungen.tastatur': 'Keyboard',
	'einstellungen.stand': 'App version',

	// ---------------------------------------- Allgemein (Aktionen)
	'allgemein.abbrechen': 'Cancel',
	'allgemein.entfernen': 'Remove',
	'allgemein.uebernehmen': 'Apply',
	'allgemein.suchen': 'Search…',
	'allgemein.ungueltigerPreis': 'Invalid price',

	// --------------------------------------------- Status und Zeit
	'status.offen': 'waiting to be prepared',
	'status.inArbeit': 'being prepared',
	'status.fertig': 'done',
	'status.serviert': 'served',
	'status.storniert': 'voided',
	'zeit.minuten': (p: { minuten: number }) => `${p.minuten} min`,

	// ---------------------------------------------------- Produkte
	'produkt.aus': 'Out',
	'produkt.ausverkauft': 'sold out',
	'produkt.nurNoch': (p: { anzahl: number }) => `only ${p.anzahl}× left`,
	'produkt.noch': (p: { anzahl: number }) => `${p.anzahl} left`,
	'produkt.keinTreffer': 'No product matches.',
	'produkt.keinGefunden': 'No product found.',
	'produkt.suchen': 'Search products',
	'produkt.buchstabeAntippen': 'Tap a letter …',
	'produkt.neuAnfangen': 'Start over',
	'produkt.ohneKategorie': 'No category',
	'produkt.uebrige': 'Other',
	'produkt.dauertNormalerweise': (p: { minuten: number }) => `usually takes ~${p.minuten} min`,
	'katalog.ladenFehler': 'Could not load the menu',

	// ----------------------------------------- Position bearbeiten
	'position.proStueck': (p: { preis: string }) => `${p.preis} each`,
	'position.statt': (p: { preis: string }) => `instead of ${p.preis}`,
	'position.weniger': 'Fewer',
	'position.mehr': 'More',
	'position.abspaltenHinweis': (p: { rest: number }) => `1 unit is split off with these details, ${p.rest} keep the previous ones.`,
	'position.abspaltenSchalter': 'Split off just one unit with these details (the rest stays unchanged)',
	'position.aendertAlle': (p: { anzahl: number }) => `Changes all ${p.anzahl} units of this item.`,
	'position.sonderwunsch': 'Special request',
	'position.sonderwunschPlatzhalter': 'Type a special request',
	'position.sonderwunschBeispiel': 'e.g. no onions',
	'position.preisAbweichend': 'Different price per unit',
	'position.preisEineEinheit': (p: { preis: string }) => `Price for this 1 unit: ${p.preis}`,
	'position.fuerEinenUebernehmen': 'Apply to 1',

	// --------------------------------------------------------- Mix
	'mix.titel': (p: { name: string }) => `Make up ${p.name}`,
	'mix.hinweis': 'Tap ingredients. Tap again for double.',
	'mix.keineZutaten': 'No ingredients are set up for this drink yet -- you can add them under Admin → Menu.',
	'mix.weniger': (p: { name: string }) => `fewer ${p.name}`,
	'mix.zusatz': 'Extra (free text)',
	'mix.zusatzBeispiel': 'e.g. little ice, extra lime',
	'mix.inDenWarenkorb': (p: { preis: string }) => `Add to cart · ${p.preis}`,

	// ------------------------------------------------------ Ersatz
	'ersatz.waehlen': 'Choose a replacement product',
	'ersatz.titel': (p: { name: string }) => `Replacement for ${p.name}`,
	'ersatz.hinweis': 'The chosen product is added to the same order — not as a second order. The station still sees a single order.',

	// ----------------------------------- Storno mehrerer Einheiten
	'storno.titel': (p: { name: string }) => `Void ${p.name}`,
	'storno.welche': 'Which units should be voided?',
	'storno.auswahlAufheben': 'Clear selection',
	'storno.alleAuswaehlen': (p: { anzahl: number }) => `Select all ${p.anzahl}`,
	'storno.bezahlt': (p: { betrag: string }) => `paid ${p.betrag}`,
	'storno.rueckgabe': (p: { betrag: string }) => `Already paid: ${p.betrag} — this amount must be refunded to the guest.`,
	'storno.nichtsAusgewaehlt': 'Nothing selected',
	'storno.anzahlStornieren': (p: { anzahl: number }) => `Void ${p.anzahl}`,

	// -------------------------------------- Bestellstatus am Tisch
	'tischstatus.nichtsBestellt': 'Nothing has been ordered for this table yet.',
	'tischstatus.nurStornierbar': 'already at the station · can only be voided',
	'tischstatus.nochAenderbar': 'still editable',
	'tischstatus.nochAenderbarSekunden': (p: { sekunden: number }) => `still editable · ${p.sekunden} s`,
	'tischstatus.gestartet': 'started',
	'tischstatus.fertig': 'ready',
	'tischstatus.alle': 'All',
	'tischstatus.nurMeine': 'Mine only',
	'tischstatus.fertigeAusgeblendet': 'Ready hidden',
	'tischstatus.fertigeEingeblendet': 'Ready shown',
	'tischstatus.bezahlteAusgeblendet': 'Paid hidden',
	'tischstatus.bezahlteEingeblendet': 'Paid shown',
	'tischstatus.verbindungInstabil': 'Connection unstable right now — this empty list may be out of date.',
	'tischstatus.keineEigenen': 'None of your own orders at this table.',
	'tischstatus.allesFertigBezahlt': 'Everything here is already ready and paid.',
	'tischstatus.allesBezahlt': 'Everything here is already paid.',
	'tischstatus.allesFertig': 'Everything here is already ready.',
	'tischstatus.stornieren': 'void',
	'tischstatus.bearbeiten': 'edit',
	'tischstatus.langsam': 'Sending – taking longer than usual',
	'tischstatus.rueckgabeTitel': 'Already paid and voided -- refund the amount',
	'tischstatus.zurueck': (p: { betrag: string }) => `↩ ${p.betrag} refund`,
	'tischstatus.bereitsBezahltTitel': (p: { betrag: string }) => `${p.betrag} already paid`,
	'tischstatus.bezahlt': '✓ paid',
	'tischstatus.teilBezahlt': (p: { bezahlt: number; anzahl: number }) => `✓ ${p.bezahlt}/${p.anzahl} paid`,
	'tischstatus.kennung': 'ID of this item',
	'tischstatus.kennungen': 'IDs of these items',
	'tischstatus.bestellt': (p: { zeit: string }) => `· ordered ${p.zeit}`,
	'tischstatus.wartet': (p: { dauer: string }) => `· waiting ${p.dauer}`,
	'tischstatus.positionenAnzeigen': (p: { anzahl: number }) => `Show ${p.anzahl} items`,
	'tischstatus.positionenVerbergen': (p: { anzahl: number }) => `Hide ${p.anzahl} items`,
	'tischstatus.wirklichStornieren': (p: { anzahl: number; name: string }) => `Really void ${p.anzahl}× "${p.name}"?`,
	'tischstatus.bereitsBezahltRueckgabe': (p: { betrag: string }) => `Already paid: ${p.betrag} — this amount must be refunded to the guest.`,
	'tischstatus.stornoZurueckgegeben': 'Void, amount refunded',
	'tischstatus.stornoNichtZurueckgegeben': 'Void, amount not refunded yet',

	// -------------------------------------------------- Zeit (Uhr)
	'zeit.uhr': (p: { zeit: string }) => p.zeit,

	// ---------------------------------------------------- Bezahlen
	'bezahlen.titel': 'Payment',
	'bezahlen.ladenFehler': 'Could not load the bill.',
	'bezahlen.fehlgeschlagen': 'Payment failed.',
	'bezahlen.laedt': 'Loading bill …',
	'bezahlen.pausiert': (p: { fehler: string }) => `${p.fehler} — Payment is paused until the bill has loaded successfully again.`,
	'bezahlen.eineUnterwegs': 'This order has not arrived yet — once it is booked, you can take payment for it here.',
	'bezahlen.mehrereUnterwegs': (p: { anzahl: number }) => `${p.anzahl} orders have not arrived yet — once they are booked, you can take payment for them here.`,
	'bezahlen.wirdGesendet': 'sending',
	'bezahlen.summe': (p: { betrag: string }) => `Total ${p.betrag}`,
	'bezahlen.nichtsOffen': 'No open, unpaid items at this table.',
	'bezahlen.antippen': 'Tap an item to add it to the payment.',
	'bezahlen.einzelpreis': (p: { preis: string }) => `@ ${p.preis}`,
	'bezahlen.einheitEntfernen': (p: { name: string }) => `Remove one unit of ${p.name} from the payment`,
	'bezahlen.allesAbwaehlen': 'All selected · deselect',
	'bezahlen.teilbetragAlles': 'Partial amount · select all',
	'bezahlen.allesAuswaehlen': 'Select all',
	'bezahlen.erhaltenEingeben': 'Enter amount received',
	'bezahlen.zuNiedrigGesamt': 'Amount received is less than the total.',
	'bezahlen.zuNiedrigTeil': 'Amount received is less than the partial amount.',
	'bezahlen.trinkgeld': (p: { betrag: string }) => `Tip: ${p.betrag}`,
	'bezahlen.rueckgeld': (p: { betrag: string }) => `Change: ${p.betrag}`,
	'bezahlen.trinkgeldDa': 'Guest leaves the change as a tip',
	'bezahlen.wirdGebucht': 'Booking …',
	'bezahlen.wirdGebuchtLangsam': 'Booking … taking longer than usual',
	'bezahlen.alsBezahltMarkieren': 'Mark as paid',
	'bezahlen.zuZahlen': (p: { betrag: string }) => `To pay: ${p.betrag}`,
	'bezahlen.erhalten': 'Received',
	'bezahlen.bestaetigenGesamt': (p: { betrag: string }) => `Mark ${p.betrag} (the total) as paid now?`,
	'bezahlen.bestaetigenTeil': (p: { betrag: string }) => `Mark ${p.betrag} (the partial amount) as paid now?`,
	'bezahlen.bezahltMarkieren': 'Mark paid',

	// ------------------------------------- Allgemein (Wiederholen)
	'allgemein.erneutVersuchen': 'Try again',

	// ----------------------------- Warnzähler (Meine Bestellungen)
	'warnung.nichtAngekommen': (p: { anzahl: number }) => `${p.anzahl} not yet received by the server or waiting for a decision`,
	'warnung.allesAngekommen': 'Everything received by the server',
	'warnung.unbezahlt': (p: { anzahl: number }) => `${p.anzahl} unpaid item${p.anzahl === 1 ? '' : 's'} despite pay-as-you-order`,
	'warnung.allesBezahlt': 'All paid',
	'warnung.rueckerstattung': (p: { anzahl: number }) => `${p.anzahl} open refund${p.anzahl === 1 ? '' : 's'}`,
	'warnung.rueckerstattungLang': (p: { anzahl: number }) => `${p.anzahl} open refund${p.anzahl === 1 ? '' : 's'} -- already paid, but voided`,
	'warnung.keineRueckerstattung': 'No open refund',
	'warnung.inZubereitung': (p: { anzahl: number }) => `${p.anzahl} item${p.anzahl === 1 ? '' : 's'} still being prepared`,
	'warnung.nichtsInZubereitung': 'Nothing left in preparation',

	// -------------------------------------------------- Tischliste
	'tische.titel': 'Tables',
	'tische.nichtGefunden': (p: { nummer: string }) => `Table ${p.nummer} not found`,
	'tische.meineBestellungen': 'My orders',
	'tische.auswahlArt': 'How to pick a table',
	'tische.liste': 'Table list',
	'tische.zahlenfeld': '# Keypad',
	'tische.tischnummer': 'Table number',
	'tische.sitzplanFehler': (p: { fehler: string }) => `Could not load the seating plan — ${p.fehler}`,
	'tische.inArbeit': (p: { anzahl: number }) => `${p.anzahl} in progress`,
	'tische.betragOffen': 'amount open',
	'tische.nochOffen': (p: { betrag: string }) => `Still open: ${p.betrag}`,

	// ------------------------------------------- Tisch (Bestellen)
	'tisch.stornierenFehler': 'Void failed',
	'tisch.bearbeitenFehler': 'Edit failed',
	'tisch.ebenfallsAusverkauft': (p: { name: string }) => `${p.name} is sold out as well — please choose something else.`,
	'tisch.nichtGefunden': 'Table not found.',
	'tisch.zurueckZuTischen': 'Back to tables',
	'tisch.statusSchliessen': 'Close status',
	'tisch.statusOeffnen': 'Open status',
	'tisch.bezahlenBetrag': (p: { betrag: string }) => `Pay (${p.betrag})`,
	'tisch.kachelnAnzeigen': 'Show category tiles',
	'tisch.sucheAnzeigen': 'Show letter search',
	'tisch.warenkorb': 'Cart',
	'tisch.warenkorbSchliessen': 'Close cart',
	'tisch.offen': (p: { betrag: string }) => `${p.betrag} open`,
	'tisch.geradeAbgeschickt': 'Just sent',
	'tisch.verwerfen': 'Discard',
	'tisch.alleBestellungen': 'View all orders →',
	'tisch.nichtsAusgewaehlt': 'Nothing selected yet.',
	'tisch.preisGeaendert': (p: { neu: string; alt: string }) => `Price changed: ${p.neu} instead of ${p.alt}`,
	'tisch.zeileBearbeiten': (p: { name: string }) => `Edit ${p.name}`,
	'tisch.zeileEntfernen': (p: { name: string }) => `Remove ${p.name}`,
	'tisch.gesamt': 'Total',
	'tisch.wirdGesendet': 'Sending …',
	'tisch.bestellungSenden': 'Send order',

	// ------------------------------- Versandstand einer Bestellung
	'versand.entwurf': 'Draft',
	'versand.wirdGesendet': 'sending',
	'versand.bestaetigt': 'confirmed',
	'versand.abgelehnt': 'just sold out',
	'versand.fehlgeschlagen': 'failed',
	'versand.wartetAufAnmeldung': 'waiting for login',

	// ------------------------------------------ Allgemein (Fehler)
	'allgemein.unbekannterFehler': 'unknown error',

	// ---------------------------------------- Versandstand (Liste)
	'versand.teilsAusverkauft': 'partly sold out',

	// ------------------------------------------ Meine Bestellungen
	'meine.verwerfenAbgelehnt': (p: { fehler: string }) => `Really discard this order rejected by the server? (${p.fehler})`,
	'meine.verwerfenUngesendet': 'Really discard this order that has not been sent yet?',
	'meine.stornierenFrage': (p: { name: string }) => `Really void “${p.name}”?`,
	'meine.stornierenFrageBezahlt': (p: { name: string; betrag: string }) => `Really void “${p.name}”?\n\nAlready paid: ${p.betrag}.\nThis amount must be refunded to the guest.`,
	'meine.unterwegs': (p: { anzahl: number }) => `${p.anzahl === 1 ? 'Order' : 'Orders'} in transit or waiting for a decision`,
	'meine.rueckerstattung': (p: { anzahl: number }) => `${p.anzahl} open refund${p.anzahl === 1 ? '' : 's'} — already paid, but voided, see below`,
	'meine.rueckerstattungOffen': (p: { betrag: string }) => `Refund pending — ${p.betrag}`,
	'meine.rueckerstattungHinweis': 'These items were voided but had already been paid.',
	'meine.zurueckgegeben': 'refunded',
	'meine.nochOffen': 'Still open — take payment now',
	'meine.abrechnen': 'Take payment',
	'meine.allesGesendet': '✓ Everything sent — no pending orders.',
	'meine.offlineUnsicher': 'No known pending orders — but the connection is down right now, so this may not be up to date.',
	'meine.ueberarbeiten': (p: { anzahl: number }) => `⚠ This order needs rework — ${p.anzahl} ${p.anzahl === 1 ? 'item is' : 'items are'} sold out. The guest is waiting for a decision.`,
	'meine.ohneErsatzTitel': 'Settle without replacement -- the guest will not get this item',
	'meine.ersatzlos': 'no replacement',
	'meine.ersatzGebucht': (p: { name: string }) => `Replacement: ${p.name}`,
	'meine.gebucht': 'booked',
	'meine.abgelehnt': (p: { fehler: string }) => `⚠ Rejected by the server: ${p.fehler}`,
	'meine.stornieren': 'Void',
	'meine.verlauf': 'History',
	'meine.alleTische': 'All tables',
	'meine.nochKeine': 'No orders in this shift yet.'
};
