import { spawn } from 'node:child_process';
import type { Pool, PoolClient } from 'pg';

/**
 * Wiederherstellung der vollständigen Datenbank über die Verwaltung (Ebene
 * 11, hands-on gewünscht, 2026-08-18: "geht das nicht auch über den
 * Browser?", nachdem der Export dort schon seit Migration Ebene 11 als
 * Download existierte, siehe databaseDump.ts).
 *
 * War bewusst NICHT gebaut: eine hochgeladene SQL-Datei 1:1 auszuführen ist
 * ein echtes RCE-Risiko -- `psql` führt jede Anweisung darin aus, mit den
 * vollen Rechten des DB-Nutzers. Nach Rückfrage (2026-08-18) bewusst
 * trotzdem umgesetzt: PROSIT hat ohnehin keine echte Auth irgendwo
 * (dokumentierter, offener Design-Fork, siehe architecture.md), dasselbe
 * LAN-Vertrauensmodell gilt hier nur konsequent weiter -- wer die
 * Verwaltung im Browser erreicht, kann über die ohnehin offene API schon
 * jetzt beliebige Bestellungen/Preise/Personal manipulieren. Trotzdem eine
 * zusätzliche Absicherung, weil das Schadenspotential hier kategorisch
 * größer ist (potenziell Server-Dateisystem/-Prozesse statt nur App-Daten):
 * `assertDatabaseEmpty()` unten verweigert jede Wiederherstellung, sobald
 * IRGENDEINE Bestellung in der Zieldatenbank existiert -- dasselbe Prinzip
 * wie beim bestehenden Konfigurations-Import (`importEventConfig.ts`), nur
 * event-**un**abhängig geprüft (ein Restore ersetzt ja potenziell auch die
 * `events`-Tabelle selbst). Gedacht für ein frisches/neues System VOR dem
 * Fest, nicht für einen laufenden Betrieb.
 */
export class OrdersExistError extends Error {}
export class PsqlNotAvailableError extends Error {}
export class PsqlFailedError extends Error {
	readonly stderr: string;
	constructor(message: string, stderr: string) {
		super(message);
		this.stderr = stderr;
	}
}

/** Wirft, sobald irgendeine Bestellung existiert -- unabhängig vom Event, siehe Kommentar oben. */
export async function assertDatabaseEmpty(pool: Pool | PoolClient): Promise<void> {
	const { rows } = await pool.query<{ exists: boolean }>('select exists(select 1 from orders) as exists');
	if (rows[0].exists) {
		throw new OrdersExistError(
			'Diese Datenbank enthält bereits Bestellungen -- eine Wiederherstellung würde sie unwiderruflich überschreiben. Nur für ein frisches, leeres System vorgesehen.'
		);
	}
}

/**
 * `-v ON_ERROR_STOP=1` ist der wichtigste Schalter hier: ohne ihn läuft
 * `psql` bei einem SQL-Fehler in der Datei einfach mit der nächsten
 * Anweisung weiter und beendet sich trotzdem mit Exit-Code 0 -- ein
 * teilweise fehlgeschlagener Restore sähe dann wie ein erfolgreicher aus.
 * Mit dem Schalter bricht `psql` beim ersten Fehler sofort ab, Exit-Code
 * ungleich 0 macht das Scheitern sichtbar.
 *
 * `--set VERBOSITY=terse` hält die stderr-Ausgabe kurz genug, um sie
 * komplett in einer Fehlermeldung zurückzugeben, statt einer Log-Wand.
 */
export async function restoreDatabaseDump(databaseUrl: string, sql: string): Promise<void> {
	await new Promise<void>((resolve, reject) => {
		const child = spawn('psql', [databaseUrl, '-v', 'ON_ERROR_STOP=1', '--set', 'VERBOSITY=terse'], {
			stdio: ['pipe', 'ignore', 'pipe']
		});

		let stderr = '';
		child.stderr.on('data', (chunk) => (stderr += chunk));

		child.once('error', (err) => {
			if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
				reject(
					new PsqlNotAvailableError(
						'psql ist auf diesem System nicht installiert bzw. nicht im PATH -- für die Wiederherstellung wird der PostgreSQL-Client (psql) benötigt.'
					)
				);
			} else {
				reject(new PsqlFailedError(err.message, stderr));
			}
		});

		child.once('close', (code) => {
			if (code === 0) resolve();
			else reject(new PsqlFailedError(`psql beendete sich mit Code ${code}`, stderr.trim()));
		});

		child.stdin.write(sql);
		child.stdin.end();
	});
}
