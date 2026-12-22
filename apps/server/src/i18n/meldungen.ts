/**
 * Meldungen, die der Server an die App zurückgibt -- in beiden Sprachen der
 * App. Die App schickt ihre gerade eingestellte Sprache im
 * `Accept-Language`-Header mit (web: lib/fetchWithTimeout.ts). Ohne Header
 * oder mit einer anderen Sprache bleibt es Deutsch, genau wie bisher: das
 * Einrichtungsskript (curl) und ältere App-Stände sehen also nichts Neues.
 *
 * `en` ist als `Meldungen` getypt: ein fehlender oder überzähliger Schlüssel
 * lässt den Build scheitern, statt dass eine Meldung still auf Deutsch bleibt.
 */
export type Sprache = 'de' | 'en';

const de = {
	'auth.erforderlich': 'Anmeldung erforderlich.',
	'auth.ungueltig': 'Anmeldung abgelaufen oder ungültig -- bitte erneut anmelden.',
	'auth.zurueckgezogen': 'Anmeldung wurde zurückgezogen -- bitte erneut anmelden.',
	'auth.oeffentlicheDemo': 'Diese Funktion ist in der öffentlichen Vorführung nicht verfügbar.',
	'auth.keineVerwaltung': 'Dafür fehlt dir die Freigabe für die Verwaltung.',
	'auth.personUnbekannt': 'Diese Person ist nicht (mehr) angelegt.',
	'auth.pinNoetig': 'Für diese Person ist ein PIN hinterlegt.',
	'auth.pinFalsch': 'PIN stimmt nicht.',
	'auth.zuVieleVersuche': (p: { minuten: number }) =>
		`Zu viele falsche PIN-Eingaben für diese Person -- bitte in ${p.minuten} Minuten erneut versuchen.`,
	'personal.letzterAdmin': 'Das ist die letzte Person mit Zugang zur Verwaltung. Erst jemand anderem Verwaltung geben.',

	'import.hatBestellungen':
		'Dieses Event hat bereits Bestellungen -- ein Import würde diese unwiderruflich löschen. Import ist nur für ein frisches, leeres Event vorgesehen.',
	'import.unbekannteKategorie': (p: { kategorie: string; produkt: string }) =>
		`Unbekannte Kategorie "${p.kategorie}" bei Artikel "${p.produkt}".`,
	'import.unbekannteStation': (p: { station: string; produkt: string }) =>
		`Unbekannte Ausgabestelle "${p.station}" bei Artikel "${p.produkt}".`,
	'import.unbekannteZutat': (p: { zutat: string; produkt: string }) =>
		`Unbekannte Zutat "${p.zutat}" bei Artikel "${p.produkt}".`,

	'backup.keineDatenbankUrl': 'DATABASE_URL ist nicht gesetzt.',
	'backup.pgDumpStart': 'pg_dump konnte nicht gestartet werden.',
	'backup.pgDumpFehlt':
		'pg_dump ist auf diesem System nicht installiert bzw. nicht im PATH -- für die vollständige DB-Sicherung wird der PostgreSQL-Client (pg_dump) benötigt.',
	'backup.psqlFehlt':
		'psql ist auf diesem System nicht installiert bzw. nicht im PATH -- für die Wiederherstellung wird der PostgreSQL-Client (psql) benötigt.',
	'backup.keineSqlDatei': 'Keine SQL-Datei erhalten.',
	'backup.datenbankNichtLeer':
		'Diese Datenbank enthält bereits Bestellungen -- eine Wiederherstellung würde sie unwiderruflich überschreiben. Nur für ein frisches, leeres System vorgesehen.',
	'backup.wiederherstellungFehlgeschlagen': (p: { grund: string }) => `Wiederherstellung fehlgeschlagen: ${p.grund}`,
	'backup.ohneSicherung':
		'Ohne eingerichtete automatische Sicherung wird das nicht ausgeführt -- die Bestellhistorie des letzten Fests wäre unwiederbringlich weg. Zielverzeichnis setzen (BACKUP_DIR) oder vorher von Hand eine vollständige Datenbank-Sicherung herunterladen.',
	'backup.sicherungVorLoeschen': (p: { fehler: string }) =>
		`Die Sicherung vor dem Löschen ist fehlgeschlagen -- es wurde nichts gelöscht. ${p.fehler}`,
	'backup.nichtEingeschaltet': 'Automatische Sicherung ist nicht eingeschaltet (BACKUP_DIR fehlt).',

	'direktverkauf.aus': 'Direktverkauf ist in der Verwaltung nicht eingeschaltet.',

	'raum.hatHistorie': (p: { tische: string }) =>
		`Dieser Raum hat Tische mit Bestellhistorie (${p.tische}) und kann deshalb nicht gelöscht werden.`,
	'tisch.nummerVergeben': 'Diese Tischnummer ist schon vergeben.',
	'tisch.hatHistorie': 'Dieser Tisch hat schon Bestellhistorie und kann deshalb nicht gelöscht werden.',
	'tisch.unbekannt': (p: { tisch: string }) => `Tisch ${p.tisch} existiert nicht.`,
	'produkt.alsZutatVerwendet': (p: { produkte: string }) =>
		`Wird noch als Zutat verwendet in: ${p.produkte}. Dort zuerst entfernen.`,
	'produkt.schonBestellt':
		'Artikel wurde bereits bestellt und kann deshalb nicht gelöscht werden -- stattdessen Bestand auf 0 setzen.',

	'bestellung.unbekannt': (p: { bestellung: string }) => `Bestellung ${p.bestellung} existiert nicht.`,
	'position.unbekannt': (p: { position: string }) => `Position ${p.position} existiert nicht.`,
	'position.schonServiert': 'Bereits servierte Positionen können nicht mehr storniert werden.',
	'position.nichtAenderbar': 'Position ist nicht mehr änderbar — schon an der Ausgabestelle oder abgeschlossen.',
	'position.schonAbgeschlossen': 'Position ist bereits abgeschlossen oder storniert.',
	'auswahl.leer': 'Keine Positionen ausgewählt.',
	'auswahl.fremdePosition': (p: { position: string }) => `Position ${p.position} gehört nicht zu diesem Tisch.`,
	'auswahl.ungueltigeMenge': (p: { position: string; offen: number }) =>
		`Ungültige Menge für Position ${p.position} (noch offen: ${p.offen}).`,
	'auswahl.zahlungsIdVergeben': 'Diese Zahlungs-ID gehört schon zu einem anderen Tisch -- bitte den Zahldialog neu öffnen.',

	'druck.keinDrucker': 'Für diese Ausgabestelle ist kein Drucker zuständig — in der Verwaltung zuordnen.',
	'druck.schonInWarteschlange': 'Der Bon steht schon in der Warteschlange — er kommt, sobald der Drucker wieder da ist.',
	'druck.agentMeldetNicht': 'Der Druck-Agent dieses Druckers meldet sich gerade nicht — läuft der Rechner?',
	'druck.testNurNetzwerk': 'Testdruck gibt es nur für Netzwerkdrucker.',
	'agent.kopplungUngueltig': 'Code ist unbekannt, abgelaufen oder schon benutzt.'
};

export type Meldungen = typeof de;
export type MeldungSchluessel = keyof Meldungen;

const en: Meldungen = {
	'auth.erforderlich': 'Login required.',
	'auth.ungueltig': 'Login expired or invalid -- please log in again.',
	'auth.zurueckgezogen': 'Login was revoked -- please log in again.',
	'auth.oeffentlicheDemo': 'This function is not available in the public demo.',
	'auth.keineVerwaltung': 'You do not have admin access for this.',
	'auth.personUnbekannt': 'This person does not exist (any more).',
	'auth.pinNoetig': 'A PIN is set for this person.',
	'auth.pinFalsch': 'Wrong PIN.',
	'auth.zuVieleVersuche': (p) => `Too many wrong PIN attempts for this person -- please try again in ${p.minuten} minutes.`,
	'personal.letzterAdmin': 'This is the last person with admin access. Give someone else admin access first.',

	'import.hatBestellungen':
		'This event already has orders -- an import would delete them irrevocably. Import is only meant for a fresh, empty event.',
	'import.unbekannteKategorie': (p) => `Unknown category "${p.kategorie}" for product "${p.produkt}".`,
	'import.unbekannteStation': (p) => `Unknown station "${p.station}" for product "${p.produkt}".`,
	'import.unbekannteZutat': (p) => `Unknown ingredient "${p.zutat}" for product "${p.produkt}".`,

	'backup.keineDatenbankUrl': 'DATABASE_URL is not set.',
	'backup.pgDumpStart': 'Could not start pg_dump.',
	'backup.pgDumpFehlt':
		'pg_dump is not installed on this system or not in the PATH -- the full database backup needs the PostgreSQL client (pg_dump).',
	'backup.psqlFehlt':
		'psql is not installed on this system or not in the PATH -- restoring needs the PostgreSQL client (psql).',
	'backup.keineSqlDatei': 'No SQL file received.',
	'backup.datenbankNichtLeer':
		'This database already contains orders -- a restore would overwrite them irrevocably. Only meant for a fresh, empty system.',
	'backup.wiederherstellungFehlgeschlagen': (p) => `Restore failed: ${p.grund}`,
	'backup.ohneSicherung':
		'This is not carried out without a configured automatic backup -- the order history of the last event would be gone for good. Set a target directory (BACKUP_DIR) or download a full database backup by hand first.',
	'backup.sicherungVorLoeschen': (p) => `The backup before deleting failed -- nothing was deleted. ${p.fehler}`,
	'backup.nichtEingeschaltet': 'Automatic backup is not enabled (BACKUP_DIR missing).',

	'direktverkauf.aus': 'Counter sale is not enabled in the admin area.',

	'raum.hatHistorie': (p) => `This room has tables with order history (${p.tische}) and therefore cannot be deleted.`,
	'tisch.nummerVergeben': 'This table number is already taken.',
	'tisch.hatHistorie': 'This table already has order history and therefore cannot be deleted.',
	'tisch.unbekannt': (p) => `Table ${p.tisch} does not exist.`,
	'produkt.alsZutatVerwendet': (p) => `Still used as an ingredient in: ${p.produkte}. Remove it there first.`,
	'produkt.schonBestellt': 'The product has already been ordered and therefore cannot be deleted -- set its stock to 0 instead.',

	'bestellung.unbekannt': (p) => `Order ${p.bestellung} does not exist.`,
	'position.unbekannt': (p) => `Item ${p.position} does not exist.`,
	'position.schonServiert': 'Items already served can no longer be voided.',
	'position.nichtAenderbar': 'The item can no longer be changed — already at the station or completed.',
	'position.schonAbgeschlossen': 'The item is already completed or voided.',
	'auswahl.leer': 'No items selected.',
	'auswahl.fremdePosition': (p) => `Item ${p.position} does not belong to this table.`,
	'auswahl.ungueltigeMenge': (p) => `Invalid quantity for item ${p.position} (still open: ${p.offen}).`,
	'auswahl.zahlungsIdVergeben': 'This payment ID already belongs to another table -- please reopen the payment dialog.',

	'druck.keinDrucker': 'No printer is responsible for this station — assign one in the admin area.',
	'druck.schonInWarteschlange': 'The ticket is already in the queue — it will come out as soon as the printer is back.',
	'druck.agentMeldetNicht': 'The print agent for this printer is not responding — is the computer running?',
	'druck.testNurNetzwerk': 'Test prints are only available for network printers.',
	'agent.kopplungUngueltig': 'The code is unknown, expired or already used.'
};

const TEXTE: Record<Sprache, Meldungen> = { de, en };

type Parameter<K extends MeldungSchluessel> = Meldungen[K] extends (p: infer P) => string ? [P] : [];

/** Eine Meldung, noch ohne Sprache -- wird erst beim Antworten zu Text. */
export interface Meldung {
	schluessel: MeldungSchluessel;
	parameter: unknown;
}

export function m<K extends MeldungSchluessel>(schluessel: K, ...parameter: Parameter<K>): Meldung {
	return { schluessel, parameter: parameter[0] };
}

export function text(sprache: Sprache, meldung: Meldung): string {
	const eintrag = TEXTE[sprache][meldung.schluessel] as string | ((p: unknown) => string);
	return typeof eintrag === 'function' ? eintrag(meldung.parameter) : eintrag;
}

/** Nur die App setzt den Header gezielt; alles, was nicht mit "en" beginnt, bleibt Deutsch. */
export function spracheDer(request: { headers: Record<string, string | string[] | undefined> }): Sprache {
	const kopf = request.headers['accept-language'];
	const wert = Array.isArray(kopf) ? kopf[0] : kopf;
	return wert?.trim().toLowerCase().startsWith('en') ? 'en' : 'de';
}

/** Meldung in der Sprache der anfragenden App. */
export function meldung<K extends MeldungSchluessel>(
	request: { headers: Record<string, string | string[] | undefined> },
	schluessel: K,
	...parameter: Parameter<K>
): string {
	return text(spracheDer(request), m(schluessel, ...parameter));
}

/**
 * Fehler, deren Text der App gezeigt wird. `message` bleibt deutsch (Logs,
 * bestehende Tests); die Antwort baut `fehlertext()` in der Sprache der Anfrage.
 */
export class UebersetzbarerFehler extends Error {
	readonly meldung: Meldung;

	constructor(meldung: Meldung) {
		super(text('de', meldung));
		this.meldung = meldung;
	}
}

export function fehlertext(request: { headers: Record<string, string | string[] | undefined> }, err: Error): string {
	return err instanceof UebersetzbarerFehler ? text(spracheDer(request), err.meldung) : err.message;
}
