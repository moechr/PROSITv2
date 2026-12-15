import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { spawnDatabaseDump } from './databaseDump.js';

/**
 * Automatische Datensicherung (Ebene 11, Backlog seit 2026-08-03: "einfache
 * Backup-Strategie für das komplette System ... Automatisch per Cronjob oder
 * manueller Schritt?").
 *
 * Entschieden: **im Serverprozess, per Intervall** -- nicht als externer
 * Cronjob und nicht nur von Hand.
 *
 * - Ein externer Cronjob wäre ein zweiter Ort, an dem etwas eingerichtet
 *   werden muss und vergessen werden kann. Er müsste `pg_dump`, die
 *   Zugangsdaten und den Zielpfad ein zweites Mal kennen -- alles Dinge, die
 *   der Server ohnehin schon hat. Auf einer Synology/einem Windows-Rechner
 *   sähe die Einrichtung zudem jedes Mal anders aus.
 * - Der bestehende manuelle Weg (Verwaltung -> Sicherung -> herunterladen)
 *   setzt voraus, dass jemand daran denkt. Genau das passiert am Festtag
 *   nicht -- und der Ausfall, gegen den gesichert wird, kommt unangekündigt.
 *
 * Kein neues Paket (kein `node-cron`): ein `setInterval` reicht, dasselbe
 * Muster wie der Sicherheits-Tick des Druck-Spoolers.
 *
 * **Standardmäßig AUS.** Ohne gesetztes `BACKUP_DIR` passiert nichts. Ein
 * Backup, das ungefragt irgendwohin schreibt, wäre schlimmer als keines: Es
 * füllt eine Platte, die niemand im Blick hat, und wiegt in Sicherheit.
 *
 * **Was NICHT abgedeckt ist** (bewusst, gehört nicht in die App): `.env`,
 * Caddy-Konfiguration, Docker-Compose-Dateien. Das sind Bereitstellungs-
 * Artefakte des jeweiligen Rechners, kein Anwendungszustand -- sie liegen
 * im Repo bzw. beim Betreiber. Das Event-Profil (Speisekarte, Tische,
 * Personal, Bon-Layout) steckt dagegen in der Datenbank und ist damit
 * vollständig mitgesichert.
 */

/** Wie oft gesichert wird, wenn `BACKUP_INTERVAL_MINUTES` nicht gesetzt ist. */
const DEFAULT_INTERVAL_MINUTES = 60;

/**
 * Wie viele Sicherungen aufgehoben werden, wenn `BACKUP_KEEP` nicht gesetzt
 * ist. 48 entspricht bei stündlicher Sicherung zwei Tagen -- deckt ein
 * Wochenendfest ab, ohne einen USB-Stick vollzuschreiben. Ohne jede Grenze
 * läuft der Datenträger mitten im Betrieb voll, und dann scheitert nicht nur
 * das Backup, sondern womöglich auch die Datenbank daneben.
 */
const DEFAULT_KEEP = 48;

const DATEI_PREFIX = 'prosit-auto-';

export interface BackupStatus {
	/** Läuft die automatische Sicherung überhaupt? */
	enabled: boolean;
	/** Zielverzeichnis, sofern eingeschaltet. */
	directory: string | null;
	intervalMinutes: number;
	keep: number;
	/** Zeitpunkt der letzten ERFOLGREICHEN Sicherung (ms seit Epoch), null wenn noch keine. */
	lastSuccessAt: number | null;
	/** Dateiname der letzten erfolgreichen Sicherung. */
	lastFile: string | null;
	/** Größe der letzten erfolgreichen Sicherung in Bytes. */
	lastSizeBytes: number | null;
    /** Zeitpunkt des letzten Fehlversuchs, null wenn der letzte Lauf gut ging. */
	lastErrorAt: number | null;
	/** Klartext des letzten Fehlers -- steht so in der Verwaltung. */
	lastError: string | null;
}

const status: BackupStatus = {
	enabled: false,
	directory: null,
	intervalMinutes: DEFAULT_INTERVAL_MINUTES,
	keep: DEFAULT_KEEP,
	lastSuccessAt: null,
	lastFile: null,
	lastSizeBytes: null,
	lastErrorAt: null,
	lastError: null
};

export function getBackupStatus(): BackupStatus {
	return { ...status };
}

function zahlAusUmgebung(name: string, standard: number): number {
	const roh = process.env[name];
	if (!roh) return standard;
	const wert = Number(roh);
	return Number.isFinite(wert) && wert > 0 ? wert : standard;
}

/**
 * Schreibt einen `pg_dump` in eine Datei -- erst unter `.part`, dann
 * umbenannt.
 *
 * Das Umbenennen ist der Punkt: Ein Absturz (oder ein voller Datenträger)
 * mitten im Schreiben hinterlässt sonst eine halbe Datei, die aussieht wie
 * eine gültige Sicherung. Genau die greift man im Ernstfall -- und merkt
 * erst beim Wiederherstellen, dass sie abgeschnitten ist. Ein `rename`
 * innerhalb desselben Verzeichnisses ist atomar: Die endgültige Datei
 * existiert entweder vollständig oder gar nicht.
 */
async function schreibeSicherung(databaseUrl: string, zielVerzeichnis: string): Promise<{ datei: string; groesse: number }> {
	await mkdir(zielVerzeichnis, { recursive: true });

	const zeitstempel = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
	const dateiname = `${DATEI_PREFIX}${zeitstempel}.sql`;
	const endZiel = join(zielVerzeichnis, dateiname);
	const zwischenZiel = `${endZiel}.part`;

	const dump = await spawnDatabaseDump(databaseUrl);

	let stderr = '';
	dump.child.stderr.on('data', (chunk) => (stderr += chunk));
	const beendet = new Promise<void>((resolve, reject) => {
		dump.child.once('close', (code) =>
			code === 0 ? resolve() : reject(new Error(`pg_dump endete mit Code ${code}: ${stderr.trim()}`))
		);
	});

	try {
		await pipeline(dump.child.stdout, createWriteStream(zwischenZiel));
		// Auf den Exit-Code warten, NICHT nur auf das Stream-Ende: pg_dump kann
		// mitten im Lauf scheitern (Verbindung weg, Platte voll) und trotzdem
		// schon Daten geschrieben haben. Ohne diese Prüfung würde ein
		// abgebrochener Dump als gültige Sicherung abgelegt.
		await beendet;
	} catch (err) {
		await rm(zwischenZiel, { force: true }).catch(() => {});
		throw err;
	}

	const { size } = await stat(zwischenZiel);
	if (size === 0) {
		await rm(zwischenZiel, { force: true }).catch(() => {});
		throw new Error('pg_dump lieferte eine leere Datei.');
	}

	await rename(zwischenZiel, endZiel);
	return { datei: dateiname, groesse: size };
}

/** Älteste Sicherungen wegräumen, bis nur noch `keep` übrig sind. */
async function raeumeAuf(zielVerzeichnis: string, keep: number): Promise<void> {
	const dateien = (await readdir(zielVerzeichnis))
		.filter((f) => f.startsWith(DATEI_PREFIX) && f.endsWith('.sql'))
		// Der Zeitstempel im Namen ist ISO-artig, sortiert also lexikografisch
		// korrekt nach Alter -- kein `stat` je Datei nötig.
		.sort();
	for (const alt of dateien.slice(0, Math.max(0, dateien.length - keep))) {
		await rm(join(zielVerzeichnis, alt), { force: true }).catch(() => {});
	}
	// Liegengebliebene `.part`-Dateien aus abgebrochenen Läufen mitnehmen --
	// sonst sammeln sie sich unbemerkt an.
	for (const rest of (await readdir(zielVerzeichnis)).filter((f) => f.endsWith('.part'))) {
		await rm(join(zielVerzeichnis, rest), { force: true }).catch(() => {});
	}
}

export interface Logger {
	info: (msg: string) => void;
	error: (msg: string) => void;
}

/**
 * Führt genau einen Sicherungslauf aus und schreibt das Ergebnis in den
 * Status. Wirft NICHT -- ein fehlgeschlagenes Backup darf den Serverbetrieb
 * niemals stören, es muss nur sichtbar sein.
 */
export async function runBackupOnce(databaseUrl: string, log: Logger): Promise<void> {
	if (!status.directory) return;
	try {
		const { datei, groesse } = await schreibeSicherung(databaseUrl, status.directory);
		await raeumeAuf(status.directory, status.keep);
		status.lastSuccessAt = Date.now();
		status.lastFile = datei;
		status.lastSizeBytes = groesse;
		status.lastErrorAt = null;
		status.lastError = null;
		log.info(`[backup] Sicherung geschrieben: ${datei} (${Math.round(groesse / 1024)} KB)`);
	} catch (err) {
		status.lastErrorAt = Date.now();
		status.lastError = err instanceof Error ? err.message : String(err);
		// Bewusst `error`, nicht `warn`: Eine nicht laufende Sicherung ist kein
		// Schönheitsfehler, sie ist der Unterschied zwischen "Fest geht weiter"
		// und "Daten weg".
		log.error(`[backup] Sicherung FEHLGESCHLAGEN: ${status.lastError}`);
	}
}

/**
 * Startet die automatische Sicherung, sofern `BACKUP_DIR` gesetzt ist.
 * Gibt eine Funktion zum Stoppen zurück (für Tests).
 */
export function startScheduledBackup(
	databaseUrl: string | undefined,
	log: Logger,
	darfLaufen: () => Promise<boolean> = async () => true
): () => void {
	// Zustand zuerst zurücksetzen, nicht nur setzen: Sonst bliebe nach einem
	// erneuten Aufruf ohne `BACKUP_DIR` ein altes `enabled: true` stehen, und
	// die Verwaltung meldete eine Sicherung, die gar nicht mehr läuft --
	// genau die falsche Sicherheit, die dieses Modul vermeiden soll.
	status.enabled = false;
	status.directory = null;

	const verzeichnis = process.env.BACKUP_DIR;
	if (!verzeichnis) {
		log.info('[backup] BACKUP_DIR ist nicht gesetzt -- automatische Sicherung ist aus.');
		return () => {};
	}
	if (!databaseUrl) {
		log.error('[backup] DATABASE_URL fehlt -- automatische Sicherung kann nicht laufen.');
		return () => {};
	}

	status.enabled = true;
	status.directory = verzeichnis;
	status.intervalMinutes = zahlAusUmgebung('BACKUP_INTERVAL_MINUTES', DEFAULT_INTERVAL_MINUTES);
	status.keep = zahlAusUmgebung('BACKUP_KEEP', DEFAULT_KEEP);

	log.info(
		`[backup] automatische Sicherung aktiv: ${verzeichnis}, alle ${status.intervalMinutes} min, ${status.keep} Stände`
	);

	// Sofort einmal laufen, nicht erst nach dem ersten Intervall: Sonst
	// erfährt niemand vor der ersten vollen Stunde, ob der Pfad überhaupt
	// beschreibbar ist -- und ein falsch gesetzter Pfad fällt dann erst auf,
	// wenn die Sicherung gebraucht wird.
	//
	// Im Cluster (konzept-cluster.md, Abschnitt 4) sichert nur der Knoten,
	// dessen Datenbank gerade Primary ist. Zwei Knoten, die beide sichern,
	// erzeugen doppelte Stände. Deshalb prüft ein Minutentakt die Rolle und
	// ob eine Sicherung fällig ist. Wird ein Replikat befördert, sichert es
	// spätestens eine Minute später, statt ein volles Intervall zu warten.
	const intervallMs = status.intervalMinutes * 60_000;
	let faelligAb = 0;
	let laeuft = false;
	const tick = async () => {
		if (laeuft || Date.now() < faelligAb) return;
		laeuft = true;
		try {
			if (!(await darfLaufen())) {
				// Nach einer Rückstufung sofort sichern, sobald wieder Primary.
				faelligAb = 0;
				return;
			}
			faelligAb = Date.now() + intervallMs;
			await runBackupOnce(databaseUrl, log);
		} finally {
			laeuft = false;
		}
	};
	void tick();

	const timer = setInterval(() => void tick(), Math.min(intervallMs, 60_000));
	timer.unref?.();
	return () => clearInterval(timer);
}
