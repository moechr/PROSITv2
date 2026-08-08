import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable } from 'node:stream';

/**
 * Vollständige, exakte DB-Sicherung per `pg_dump` (Ebene 11, hands-on
 * gemeldet, 2026-08-08: "als sicherungsoption soll auch der Stand der DB
 * mit exportiert werden können um genau den zustand wiederherstellen zu
 * können, wie er vorherrscht.") -- bewusst ETWAS ANDERES als der
 * Event-Konfiguration-Export (exportEventConfig.ts): DIESER hier ist der
 * "genau so wie es gerade ist"-Schnappschuss inkl. Bestellhistorie,
 * Zahlungen, Broadcast-Nachrichten, wirklich allem -- exakte
 * Wiederherstellung auf einem identischen System (Disaster Recovery),
 * kein Format zum Übertragen zwischen unterschiedlichen Systemen (dafür
 * ist die Namens-referenzierte Event-Konfiguration da, siehe
 * exportEventConfig.ts).
 *
 * Echtes `pg_dump` statt einer eigenen Tabelle-für-Tabelle-JSON-
 * Nachbildung -- Industriestandard, korrekt bei Sequenzen/Encoding/
 * Escaping/Erweiterungen (`pgcrypto`), tatsächlich mit `psql`
 * wiederherstellbar. `--format=plain` (lesbares SQL statt Binärformat,
 * mit einem einfachen `psql $DATABASE_URL < backup.sql` wiederherstellbar
 * -- passender fürs Zielpublikum hier als `pg_restore`) und
 * `--no-owner --no-privileges` (die Wiederherstellung landet fast nie auf
 * exakt demselben DB-Benutzernamen, das würde sonst mit
 * Berechtigungsfehlern beim Restore aufschlagen).
 *
 * Braucht den `pg_dump`-Client auf PATH -- in den Docker-Images dieses
 * Projekts installiert (siehe apps/server/Dockerfile), auf einem
 * bloßen `tsx watch`-Hostprozess ohne installierten PostgreSQL-Client
 * (z. B. lokale Windows-Entwicklung ohne eigene Postgres-Installation)
 * nicht automatisch vorhanden -- dann ein klarer Fehler statt eines
 * kaputten Downloads (siehe `spawnDatabaseDump` unten).
 *
 * Bewusst KEIN Wiederherstellungs-Endpunkt: eine SQL-Datei per HTTP-Upload
 * entgegenzunehmen und auszuführen wäre ein echtes RCE-Risiko (beliebiges
 * SQL, potenziell auch beliebige Shell-Funktionen je nach Postgres-
 * Konfiguration). Wiederherstellen ist bewusst eine Infrastruktur-
 * Operator-Aktion (`psql $DATABASE_URL < backup.sql`, App währenddessen
 * anhalten), keine App-Funktion -- die Sicherung-Seite zeigt die Befehle
 * nur als Text an.
 */
export class PgDumpNotAvailableError extends Error {}
export class PgDumpFailedError extends Error {}

export interface DatabaseDump {
	child: ChildProcessByStdio<null, Readable, Readable>;
}

/**
 * Startet `pg_dump` und wartet NUR darauf, dass der Prozess tatsächlich
 * gestartet ist (Node-Event `'spawn'`) -- nicht darauf, dass schon Daten
 * ankamen. Ein `once('data', …)`-Listener zum "hat's geklappt?"-Prüfen wäre
 * hier ein Datenverlust-Fallstrick: sobald irgendein `'data'`-Listener
 * hängt, wechselt der Stream in den Flowing-Modus und verwirft Chunks, die
 * kein Abonnent abholt -- der erste Chunk wäre dann weg, bevor
 * `reply.send(child.stdout)` überhaupt zu lesen anfängt. `'spawn'` löst das
 * sauber: unterscheidet "Binary nicht gefunden" (ENOENT) von "läuft",
 * ohne den stdout-Stream selbst anzufassen.
 */
export async function spawnDatabaseDump(databaseUrl: string): Promise<DatabaseDump> {
	const child = spawn('pg_dump', [databaseUrl, '--format=plain', '--no-owner', '--no-privileges'], {
		stdio: ['ignore', 'pipe', 'pipe']
	});

	await new Promise<void>((resolve, reject) => {
		child.once('spawn', () => resolve());
		child.once('error', (err) => {
			if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
				reject(
					new PgDumpNotAvailableError(
						'pg_dump ist auf diesem System nicht installiert bzw. nicht im PATH -- für die vollständige DB-Sicherung wird der PostgreSQL-Client (pg_dump) benötigt.'
					)
				);
			} else {
				reject(new PgDumpFailedError(err.message));
			}
		});
	});

	return { child };
}
