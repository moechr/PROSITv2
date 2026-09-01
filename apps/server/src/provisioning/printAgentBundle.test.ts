import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { packePrintAgentBundle, PrintAgentSourceMissingError } from './printAgentBundle.js';

describe('packePrintAgentBundle', () => {
	let quelle: string;
	let arbeitsverzeichnis: string;

	beforeEach(async () => {
		arbeitsverzeichnis = await mkdtemp(join(tmpdir(), 'prosit-agent-bundle-'));
		quelle = join(arbeitsverzeichnis, 'quelle');
		// Eine minimale Nachbildung von apps/print-agent -- inklusive der
		// beiden Dinge, die NICHT im Bündel landen dürfen (node_modules,
		// README.md), damit ein Test sie auch wirklich als fehlend prüfen
		// kann statt nur zufällig nicht mitzunehmen.
		await mkdir(join(quelle, 'src'), { recursive: true });
		await writeFile(join(quelle, 'src', 'cli.ts'), '// platzhalter');
		await writeFile(join(quelle, 'package.json'), '{"name":"test"}');
		await writeFile(join(quelle, 'package-lock.json'), '{"lockfileVersion":3}');
		await writeFile(join(quelle, 'tsconfig.json'), '{}');
		await writeFile(join(quelle, 'README.md'), '# nicht mitnehmen');
		await mkdir(join(quelle, 'node_modules', 'irgendein-paket'), { recursive: true });
		await writeFile(join(quelle, 'node_modules', 'irgendein-paket', 'index.js'), '// nicht mitnehmen');
	});

	afterEach(async () => {
		await rm(arbeitsverzeichnis, { recursive: true, force: true });
	});

	it('lehnt eine fehlende Quelle ab, statt einen leeren Download auszuliefern', async () => {
		await expect(packePrintAgentBundle(join(arbeitsverzeichnis, 'gibt-es-nicht'))).rejects.toBeInstanceOf(
			PrintAgentSourceMissingError
		);
	});

	it('packt genau src/, package.json, package-lock.json und tsconfig.json -- nicht node_modules oder README', async () => {
		const { stream } = await packePrintAgentBundle(quelle);

		const bytes: Buffer[] = [];
		for await (const chunk of stream) bytes.push(chunk as Buffer);
		const archiv = Buffer.concat(bytes);
		expect(archiv.length, 'tar-Ausgabe war leer').toBeGreaterThan(0);

		await mkdir(join(arbeitsverzeichnis, 'ziel'));
		await writeFile(join(arbeitsverzeichnis, 'bundle.tar.gz'), archiv);

		// Gegenprobe mit demselben Werkzeug, das auch das Einrichtungsskript
		// zum Entpacken benutzt (setupScript.ts) -- fehlt `tar` auf der
		// Maschine, die den Test ausführt, wird das übersprungen statt den
		// Lauf fehlschlagen zu lassen (dieselbe Haltung wie bei `pg_dump` in
		// databaseDump.ts und `bash -n` in setupScript.test.ts). Archiv- und
		// Zielname bewusst RELATIV mit `cwd` statt als absoluter Pfad -- siehe
		// den Kommentar in printAgentBundle.ts zum Windows-Laufwerksbuchstaben.
		const ziel = join(arbeitsverzeichnis, 'ziel');
		const entpackt = spawnSync('tar', ['-xzf', 'bundle.tar.gz', '-C', 'ziel'], { cwd: arbeitsverzeichnis });
		if (entpackt.error && (entpackt.error as NodeJS.ErrnoException).code === 'ENOENT') {
			return;
		}
		expect(entpackt.status, entpackt.stderr?.toString()).toBe(0);

		const inhalt = await readdir(ziel);
		expect(inhalt.sort()).toEqual(['package-lock.json', 'package.json', 'src', 'tsconfig.json']);
		expect(await readdir(join(ziel, 'src'))).toEqual(['cli.ts']);
	});
});
