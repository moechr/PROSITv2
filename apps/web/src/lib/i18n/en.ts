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
	'einstellungen.stand': 'App version'
};
