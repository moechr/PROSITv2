import pg from 'pg';
import { runMigrations } from '../src/migrations.js';
import { seedDemoEvent } from '../src/admin/seedDemo.js';

/**
 * `npm run e2e:frisch` — setzt die e2e-Datenbank von Grund auf neu auf:
 * löschen, anlegen, migrieren, Seed „Dev-Fest (e2e)“. Am Namen erkennt
 * `apps/web/e2e/globalSetup.ts`, dass es vor jedem Lauf offene Positionen
 * abräumen darf.
 *
 * Anlass (2026-12-20): In `prosit_e2e` lagen rund 1.400 offene Bestellungen
 * eines Lasttests vom 12.12. (docs/plan-2026-12-arbeitsbon-schliesst-ab.md),
 * und der Seed war von vor dem 15.12. (ohne „Bratwurstsemmel“). Die Theke
 * war damit so voll, dass acht Ausgabestellen-Specs ihre eigene neue Zeile
 * nicht mehr fanden. Die Prüfung in `apps/web/e2e/globalSetup.ts` hält einen
 * solchen Lauf jetzt gleich am Anfang an und verweist hierher.
 *
 * Läuft nur gegen eine Datenbank, deren Name auf `_e2e` endet -- nie gegen
 * prosit_dev oder eine Festdatenbank. Den e2e-Server vorher anhalten; offene
 * Verbindungen zur Datenbank werden sonst beendet, und er muss danach ohnehin
 * neu starten.
 *
 *   DATABASE_URL=postgres://prosit:prosit@localhost:5432/prosit_e2e npm run e2e:frisch
 */
async function main() {
	const databaseUrl = process.env.DATABASE_URL;
	if (!databaseUrl) throw new Error('DATABASE_URL ist nicht gesetzt.');
	const url = new URL(databaseUrl);
	const name = decodeURIComponent(url.pathname.replace(/^\//, ''));
	if (!/^[a-z0-9_]+_e2e$/.test(name)) {
		throw new Error(`Abgelehnt: "${name}" ist keine e2e-Datenbank (Name muss auf _e2e enden).`);
	}

	const verwaltung = new URL(databaseUrl);
	verwaltung.pathname = '/postgres';
	const admin = new pg.Client({ connectionString: verwaltung.toString() });
	await admin.connect();
	try {
		await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()', [name]);
		await admin.query(`drop database if exists "${name}"`);
		await admin.query(`create database "${name}"`);
	} finally {
		await admin.end();
	}
	console.log(`Datenbank ${name} neu angelegt.`);

	await runMigrations(databaseUrl);
	const pool = new pg.Pool({ connectionString: databaseUrl });
	try {
		const { summary } = await seedDemoEvent(pool, 'Dev-Fest (e2e)');
		console.log(summary);
	} finally {
		await pool.end();
	}
	console.log('Fertig. Jetzt den e2e-Server (neu) starten.');
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : err);
	process.exitCode = 1;
});
