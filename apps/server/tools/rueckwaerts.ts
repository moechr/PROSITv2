/**
 * Rückwärtskompatibilität des Schemas: Läuft der Code der VORIGEN Version
 * noch mit dem Datenbankschema der AKTUELLEN?
 *
 *   npm run test:rueckwaerts              # gegen die höchste Version (Git-Tag v*), sonst master
 *   npm run test:rueckwaerts -- v2027.1   # gegen eine bestimmte Version / einen Branch / Commit
 *
 * **Warum es das braucht** (2026-12-04): Migrationen laufen seit
 * src/migrations.ts beim Serverstart von selbst und werden nie
 * zurückgenommen. Zwei Lagen verlassen sich deshalb darauf, dass alter Code
 * mit dem neuen Schema weiterarbeitet: das Update eines HA-Paars (kurz läuft
 * alter und neuer Code nebeneinander) und das Zurückgehen auf eine Vorversion
 * mit `infra/update.sh v…`. Bis hierhin war das nur eine Vereinbarung
 * ("Migrationen additiv halten"), die nichts geprüft hat. Typische Brüche, die
 * auch eine scheinbar harmlose Migration einschleppt: eine neue Pflichtspalte
 * ohne Vorgabewert, eine strengere Prüfregel, ein umbenanntes Feld.
 *
 * **Wie:** Die Server-Tests der Vorversion sind die genaueste Beschreibung
 * dessen, was ihr Code mit der Datenbank tut. Sie laufen zweimal, je gegen
 * eine frisch angelegte Datenbank:
 *   A) mit den Migrationen der Vorversion  -- der Vergleichslauf
 *   B) mit den Migrationen von HEAD        -- der eigentliche Prüfling
 * Inkompatibel ist, was in B scheitert, in A aber nicht. Was schon in A
 * scheitert, liegt an der Umgebung (fehlendes pg_dump o. Ä.) und zählt nicht --
 * ohne den Vergleichslauf wäre jeder solche Ausreißer ein Fehlalarm.
 *
 * Braucht: git, eine erreichbare Postgres-Instanz (DATABASE_URL, Rechte für
 * CREATE DATABASE) und Netz für `npm ci`, falls sich die Abhängigkeiten der
 * Vorversion unterscheiden. Dauert gut eine Minute.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { MIGRATIONS_DIR, runMigrations } from '../src/migrations.js';

const SERVER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_DIR = resolve(SERVER_DIR, '../..');
const basisUrl = process.env.DATABASE_URL;
if (!basisUrl) {
	console.error('DATABASE_URL ist nicht gesetzt (apps/server/.env).');
	process.exit(2);
}

const git = (...args: string[]) => execFileSync('git', ['-C', REPO_DIR, ...args], { encoding: 'utf8' }).trim();
const log = (msg: string) => console.log(`[rueckwaerts] ${msg}`);

function vorversion(): string {
	const arg = process.argv[2];
	if (arg) return arg;
	const tag = git('tag', '--list', 'v*', '--sort=-v:refname').split('\n')[0];
	if (tag) return tag;
	log('noch keine freigegebene Version (Git-Tag v*) -- vergleiche mit master');
	return 'master';
}

function dbUrl(name: string): string {
	const u = new URL(basisUrl!);
	u.pathname = `/${name}`;
	return u.toString();
}

async function admin(sql: string): Promise<void> {
	const c = new pg.Client({ connectionString: basisUrl });
	await c.connect();
	try {
		await c.query(sql);
	} finally {
		await c.end();
	}
}

interface Ergebnis {
	/** Name des Tests (Datei + Beschreibung) -> bestanden? */
	tests: Map<string, boolean>;
	/** Dateien, die gar nicht erst liefen (Importfehler, beforeAll gescheitert). */
	kaputteDateien: Map<string, string>;
}

function testsLaufen(serverDir: string, databaseUrl: string, bericht: string): Ergebnis {
	// Ein einziger Befehlsstring statt Argumentliste: `shell` ist unter Windows
	// für npx nötig, und Argumente neben `shell: true` bemängelt Node (DEP0190).
	spawnSync(`npx vitest run --reporter=json --outputFile="${bericht}"`, {
		cwd: serverDir,
		env: { ...process.env, DATABASE_URL: databaseUrl, MIGRATE_ON_START: 'false' },
		stdio: 'ignore',
		shell: true
	});
	if (!existsSync(bericht)) throw new Error(`vitest hat keinen Bericht geschrieben (${bericht})`);
	const json = JSON.parse(readFileSync(bericht, 'utf8')) as {
		testResults: {
			name: string;
			status: string;
			message?: string;
			assertionResults: { fullName: string; status: string }[];
		}[];
	};
	const tests = new Map<string, boolean>();
	const kaputteDateien = new Map<string, string>();
	for (const datei of json.testResults) {
		const kurz = datei.name.replace(/\\/g, '/').replace(/^.*\/apps\/server\//, '');
		for (const t of datei.assertionResults) {
			if (t.status === 'skipped' || t.status === 'pending') continue;
			tests.set(`${kurz} > ${t.fullName}`, t.status === 'passed');
		}
		if (datei.status === 'failed' && datei.assertionResults.every((t) => t.status !== 'failed')) {
			kaputteDateien.set(kurz, (datei.message ?? '').split('\n')[0] || 'Fehler schon vor den Tests, z. B. in beforeAll');
		}
	}
	return { tests, kaputteDateien };
}

async function main() {
	const ref = vorversion();
	const commit = git('rev-parse', '--short', `${ref}^{commit}`);
	log(`Vorversion ${ref} (${commit}) gegen das Schema von HEAD (${git('rev-parse', '--short', 'HEAD')})`);

	const arbeit = mkdtempSync(join(tmpdir(), 'prosit-rueckwaerts-'));
	const baum = join(arbeit, 'baum');
	const dbA = `prosit_rw_alt_${process.pid}`;
	const dbB = `prosit_rw_neu_${process.pid}`;
	let fehler = 0;

	try {
		git('worktree', 'add', '--detach', baum, commit);
		const alterServer = join(baum, 'apps/server');

		// Gleiche Abhängigkeiten -> vorhandene node_modules mitbenutzen, spart
		// den Download. Sonst sauber installieren.
		const lockAlt = readFileSync(join(alterServer, 'package-lock.json'), 'utf8');
		const lockNeu = readFileSync(join(SERVER_DIR, 'package-lock.json'), 'utf8');
		if (lockAlt === lockNeu) {
			symlinkSync(join(SERVER_DIR, 'node_modules'), join(alterServer, 'node_modules'), 'junction');
		} else {
			log('Abhängigkeiten der Vorversion weichen ab -- npm ci');
			execFileSync('npm ci --no-audit --no-fund', { cwd: alterServer, stdio: 'ignore', shell: true });
		}

		await admin(`create database ${dbA}`);
		await admin(`create database ${dbB}`);
		const stumm = () => {};
		await runMigrations(dbUrl(dbA), stumm, join(alterServer, 'db/migrations'));
		const neu = await runMigrations(dbUrl(dbB), stumm, MIGRATIONS_DIR);
		if (neu.status !== 'angewendet') throw new Error('Migration auf HEAD-Schema nicht ausgeführt');

		const altDateien = new Set(readdirSync(join(alterServer, 'db/migrations')).filter((f) => f.endsWith('.sql')));
		const hinzu = neu.dateien.filter((f) => !altDateien.has(f));
		log(hinzu.length ? `neue Migrationen seit ${ref}: ${hinzu.join(', ')}` : `keine neuen Migrationen seit ${ref}`);

		log('Lauf A: Tests der Vorversion auf ihrem eigenen Schema');
		const a = testsLaufen(alterServer, dbUrl(dbA), join(arbeit, 'a.json'));
		log('Lauf B: dieselben Tests auf dem Schema von HEAD');
		const b = testsLaufen(alterServer, dbUrl(dbB), join(arbeit, 'b.json'));

		const brueche = [...b.tests].filter(([name, ok]) => !ok && a.tests.get(name) === true).map(([n]) => n);
		const kaputt = [...b.kaputteDateien].filter(([datei]) => !a.kaputteDateien.has(datei));
		const umgebung = [...[...a.tests].filter(([, ok]) => !ok).map(([n]) => n), ...a.kaputteDateien.keys()];
		const zahl = [...b.tests.values()].filter(Boolean).length;

		if (umgebung.length) {
			log(`Hinweis: ${umgebung.length} Test(s) scheitern schon im Vergleichslauf (Umgebung) und zählen nicht:`);
			for (const n of umgebung) log(`  - ${n}`);
		}
		if (brueche.length || kaputt.length) {
			fehler = 1;
			console.error(`\nNICHT rückwärtskompatibel: Der Code von ${ref} scheitert am neuen Schema.\n`);
			for (const n of brueche) console.error(`  ✗ ${n}`);
			for (const [d, m] of kaputt) console.error(`  ✗ ${d} (lief nicht: ${m})`);
			console.error(
				'\nMeist eine neue Pflichtspalte ohne DEFAULT, eine strengere Prüfregel oder ein umbenanntes/' +
					'entferntes Feld. Siehe docs/handbuch-installation.md, "Versionen freigeben".'
			);
		} else {
			log(`rückwärtskompatibel: ${zahl} Tests von ${ref} bestehen auch auf dem neuen Schema.`);
		}
	} finally {
		await admin(`drop database if exists ${dbA} with (force)`).catch(() => {});
		await admin(`drop database if exists ${dbB} with (force)`).catch(() => {});
		try {
			git('worktree', 'remove', '--force', baum);
		} catch {
			/* schon weg */
		}
		rmSync(arbeit, { recursive: true, force: true });
	}
	process.exitCode = fehler;
}

main().catch((err) => {
	console.error(err);
	process.exitCode = 2;
});
