import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * Schlanker Eigenbau-Runner statt eines externen Migrationsframeworks —
 * passt zur "Einfachheit statt Dauerpflege-Aufwand"-Linie aus dem
 * Tech-Stack-Kapitel. Trackt angewendete Dateien in schema_migrations,
 * wendet neue *.sql-Dateien in Namensreihenfolge an, jede in ihrer eigenen
 * Transaktion.
 *
 * **Läuft seit 2026-12-04 auch beim Serverstart** (src/index.ts), nicht mehr
 * nur über `npm run migrate`. Anlass: Beim Ausliefern von Migration 0048
 * (2026-09-11) startete der neue Container gegen das alte Schema, und schon
 * das Buchen jeder Bestellung scheiterte — der Migrationsschritt stand in
 * keinem Update-Ablauf. Ein Schritt, den man vergessen KANN, wird am Festtag
 * vergessen. Jetzt gilt: Update = neues Image starten, fertig.
 *
 * Zwei Fälle, die der Start dabei sicher überstehen muss:
 * - **Standby-Knoten** (Ebene 10): Die Datenbank ist eine schreibgeschützte
 *   Replik. Ob das so ist, entscheidet `pg_is_in_recovery()` — also die
 *   Datenbank selbst, nicht eine Umgebungsvariable, die nach einem
 *   Rollentausch veraltet sein kann (dieselbe Linie wie haStatus.ts). Der
 *   Standby überspringt; das Schema kommt über die Replikation, und nach dem
 *   Befördern migriert der Neustart, den ha-failover.sh ohnehin auslöst.
 * - **Zwei Prozesse gleichzeitig** (zwei Server auf derselben Datenbank, oder
 *   `npm run migrate` während der Server startet): eine Advisory-Sperre
 *   reiht sie hintereinander, der zweite findet dann nichts mehr zu tun.
 */

/** Ordner mit den *.sql-Dateien — von src/ und dist/ aus gleich weit entfernt. */
export const MIGRATIONS_DIR = fileURLToPath(new URL('../db/migrations', import.meta.url));

/** Beliebige, aber feste Kennung für pg_advisory_lock ("PROSIT" als Zahl). */
const SPERRE = 0x50524f534954;

export type MigrationsErgebnis =
	| { status: 'angewendet'; dateien: string[] }
	| { status: 'uebersprungen_standby' };

export async function runMigrations(
	databaseUrl: string,
	log: (msg: string) => void = console.log,
	verzeichnis: string = MIGRATIONS_DIR
): Promise<MigrationsErgebnis> {
	const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
	try {
		const client = await pool.connect();
		try {
			const { rows } = await client.query<{ r: boolean }>('select pg_is_in_recovery() as r');
			if (rows[0]?.r) {
				log('Migrationen übersprungen: Datenbank ist eine schreibgeschützte Replik (Standby).');
				return { status: 'uebersprungen_standby' };
			}

			await client.query('select pg_advisory_lock($1)', [SPERRE]);
			try {
				await client.query(
					`create table if not exists schema_migrations (
						filename text primary key,
						applied_at timestamptz not null default now()
					)`
				);

				const applied = new Set(
					(await client.query<{ filename: string }>('select filename from schema_migrations')).rows.map(
						(r) => r.filename
					)
				);

				const files = (await readdir(verzeichnis)).filter((f) => f.endsWith('.sql')).sort();
				const neu: string[] = [];

				for (const file of files) {
					if (applied.has(file)) continue;
					const sql = await readFile(join(verzeichnis, file), 'utf8');
					try {
						await client.query('begin');
						// Wartet die Änderung hinter einer langen Transaktion (laufende
						// Sicherung, großer Bericht), stünden sonst alle Bestellungen
						// hinter ihr in der Schlange. Lieber abbrechen: der Start schlägt
						// dann sichtbar fehl und lässt sich wiederholen.
						await client.query("set local lock_timeout = '10s'");
						await client.query(sql);
						await client.query('insert into schema_migrations (filename) values ($1)', [file]);
						await client.query('commit');
						log(`angewendet: ${file}`);
						neu.push(file);
					} catch (err) {
						await client.query('rollback');
						throw new Error(`Migration ${file} fehlgeschlagen: ${(err as Error).message}`, { cause: err });
					}
				}

				if (neu.length === 0) log('Schema ist aktuell, keine Migration nötig.');
				return { status: 'angewendet', dateien: neu };
			} finally {
				await client.query('select pg_advisory_unlock($1)', [SPERRE]).catch(() => {});
			}
		} finally {
			client.release();
		}
	} finally {
		await pool.end();
	}
}
