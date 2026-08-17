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
 * -- passender fürs Zielpublikum hier als `pg_restore`), `--no-owner
 * --no-privileges` (die Wiederherstellung landet fast nie auf exakt
 * demselben DB-Benutzernamen, das würde sonst mit Berechtigungsfehlern
 * beim Restore aufschlagen) und `--clean --if-exists` (jede Tabelle wird
 * vor ihrem `CREATE TABLE` per `DROP ... IF EXISTS` geräumt -- ohne das
 * würde ein Restore auf ein frisch migriertes Zielsystem, das dieselben
 * (leeren) Tabellen schon hat, sofort an "relation already exists"
 * scheitern; das Backup ist damit auf jedem Zielstand restorable, nicht
 * nur auf einer komplett leeren Datenbank ohne Schema).
 *
 * Braucht den `pg_dump`-Client auf PATH -- in den Docker-Images dieses
 * Projekts installiert (siehe apps/server/Dockerfile), auf einem
 * bloßen `tsx watch`-Hostprozess ohne installierten PostgreSQL-Client
 * (z. B. lokale Windows-Entwicklung ohne eigene Postgres-Installation)
 * nicht automatisch vorhanden -- dann ein klarer Fehler statt eines
 * kaputten Downloads (siehe `spawnDatabaseDump` unten).
 *
 * Die Kehrseite (Upload + `psql`-Ausführung über die Verwaltung) lebt in
 * `databaseRestore.ts` -- 2026-08-18 bewusst NACHTRÄGLICH ergänzt (siehe
 * dort für die Sicherheitsabwägung, die das hier ursprünglich verhindert
 * hatte).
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
	const child = spawn(
		'pg_dump',
		[databaseUrl, '--format=plain', '--no-owner', '--no-privileges', '--clean', '--if-exists'],
		{ stdio: ['ignore', 'pipe', 'pipe'] }
	);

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
