import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getBackupStatus, runBackupOnce, startScheduledBackup } from './scheduledBackup.js';

/**
 * Alles, was einen echten Dump erzeugt, braucht `pg_dump` auf PATH -- in den
 * Docker-Images dieses Projekts vorhanden, auf einem blanken Windows-
 * Entwicklungsrechner nicht (gleiches Bild wie bei databaseRestore.test.ts
 * und `psql`). Diese Tests überspringen sich dort, statt einen Fehlschlag zu
 * melden, der nichts über den Code aussagt.
 *
 * Die beiden Prüfungen, auf die es am meisten ankommt -- "ein Fehlschlag
 * landet als Fehler im Status" und "ohne BACKUP_DIR passiert nichts" --
 * laufen bewusst OHNE diese Bedingung: Sie kommen auch ohne pg_dump zum
 * richtigen Ergebnis (ein fehlendes Binary IST ein Fehlschlag) und decken
 * genau den Fall ab, der sonst still bliebe.
 */
const hatPgDump = spawnSync('pg_dump', ['--version']).error === undefined;

/**
 * Deckt die automatische Datensicherung ab (Ebene 11, siehe
 * scheduledBackup.ts).
 *
 * Der Schwerpunkt liegt bewusst auf den FEHLERFÄLLEN. Ein Backup, das im
 * Gutfall läuft, merkt man; eines, das still fehlschlägt, nicht -- und genau
 * das ist der Schaden, gegen den diese Ebene gebaut ist. Geprüft wird
 * deshalb vor allem, dass ein Fehlschlag als Fehlschlag im Status landet und
 * dass niemals eine halbe Datei als gültige Sicherung liegen bleibt.
 */
describe.skipIf(!process.env.DATABASE_URL)('automatische Datensicherung', () => {
	let dir: string;
	const stillesLog = { info: () => {}, error: () => {} };

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), 'prosit-backup-test-'));
		process.env.BACKUP_DIR = dir;
		process.env.BACKUP_KEEP = '3';
	});

	afterEach(async () => {
		delete process.env.BACKUP_DIR;
		delete process.env.BACKUP_KEEP;
		delete process.env.BACKUP_INTERVAL_MINUTES;
		await rm(dir, { recursive: true, force: true });
	});

	it.skipIf(!hatPgDump)('schreibt eine nicht-leere Sicherung und meldet Erfolg im Status', async () => {
		startScheduledBackup(process.env.DATABASE_URL, stillesLog)();
		await runBackupOnce(process.env.DATABASE_URL!, stillesLog);

		const dateien = (await readdir(dir)).filter((f) => f.endsWith('.sql'));
		expect(dateien).toHaveLength(1);

		// Wirklich ein Dump, nicht irgendeine Datei: pg_dump schreibt seinen
		// eigenen Kopf hinein.
		const inhalt = await readFile(join(dir, dateien[0]), 'utf8');
		expect(inhalt).toContain('PostgreSQL database dump');

		const status = getBackupStatus();
		expect(status.enabled).toBe(true);
		expect(status.lastSuccessAt).not.toBeNull();
		expect(status.lastError).toBeNull();
		expect(status.lastSizeBytes).toBeGreaterThan(0);
	});

	it.skipIf(!hatPgDump)('lässt keine .part-Datei zurück -- eine halbe Sicherung darf nie wie eine gültige aussehen', async () => {
		startScheduledBackup(process.env.DATABASE_URL, stillesLog)();
		await runBackupOnce(process.env.DATABASE_URL!, stillesLog);

		expect((await readdir(dir)).filter((f) => f.endsWith('.part'))).toHaveLength(0);
	});

	it.skipIf(!hatPgDump)('hebt nur BACKUP_KEEP Stände auf und räumt die ältesten weg', async () => {
		startScheduledBackup(process.env.DATABASE_URL, stillesLog)();

		// Vier alte Stände vortäuschen -- die Namen tragen den Zeitstempel, nach
		// dem sortiert wird.
		for (const stempel of ['2020-01-01_00-00-00', '2020-01-02_00-00-00', '2020-01-03_00-00-00', '2020-01-04_00-00-00']) {
			await writeFile(join(dir, `prosit-auto-${stempel}.sql`), 'alt');
		}

		await runBackupOnce(process.env.DATABASE_URL!, stillesLog);

		const dateien = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
		expect(dateien).toHaveLength(3);
		// Die ältesten sind weg, der frisch geschriebene ist dabei.
		expect(dateien).not.toContain('prosit-auto-2020-01-01_00-00-00.sql');
		expect(dateien).not.toContain('prosit-auto-2020-01-02_00-00-00.sql');
	});

	it('meldet einen Fehlschlag als Fehler im Status, statt ihn zu verschlucken', async () => {
		startScheduledBackup(process.env.DATABASE_URL, stillesLog)();
		// Unerreichbare Datenbank -- pg_dump läuft an, scheitert aber.
		await runBackupOnce('postgres://niemand:falsch@127.0.0.1:1/gibtesnicht', stillesLog);

		const status = getBackupStatus();
		expect(status.lastError, 'Fehlschlag wurde nicht im Status vermerkt').not.toBeNull();
		expect(status.lastErrorAt).not.toBeNull();
		// Und vor allem: keine Datei, die später jemand für eine gültige
		// Sicherung halten könnte.
		expect((await readdir(dir)).filter((f) => f.endsWith('.sql'))).toHaveLength(0);
	});

	it('bleibt ohne BACKUP_DIR komplett aus -- keine Sicherung an einen ungefragten Ort', async () => {
		delete process.env.BACKUP_DIR;
		const stop = startScheduledBackup(process.env.DATABASE_URL, stillesLog);
		stop();
		expect(getBackupStatus().enabled).toBe(false);
	});
});
