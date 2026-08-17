import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * `fileLog.ts` berechnet sein Zielverzeichnis beim Import (Modul-Top-Level)
 * -- `PROSIT_LOG_DIR` muss deshalb VOR dem `import()` gesetzt sein, ein
 * normaler statischer Import wäre hier zu spät. Jeder Test bekommt ein
 * eigenes, frisches Temp-Verzeichnis UND einen frischen Modul-Import
 * (`?t=` als Cache-Buster), damit `currentSize` (Modul-interner Zustand)
 * nicht zwischen Tests durchsickert.
 */
describe('fileLog', () => {
	let dir: string;
	const originalEnv = process.env.PROSIT_LOG_DIR;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'prosit-filelog-test-'));
		process.env.PROSIT_LOG_DIR = dir;
	});

	afterEach(() => {
		if (originalEnv === undefined) delete process.env.PROSIT_LOG_DIR;
		else process.env.PROSIT_LOG_DIR = originalEnv;
		rmSync(dir, { recursive: true, force: true });
	});

	/** Eine einzelne Zeile über der 5-MB-Grenze, mit eindeutig wiedererkennbarem Marker. */
	function grosseZeile(marker: string): string {
		return `{"marker":"${marker}","fuellstoff":"${'x'.repeat(6 * 1024 * 1024)}"}\n`;
	}

	it('schreibt Zeilen in server.log und liefert sie über readCombinedServerLog() zurück', async () => {
		const { fileLogStream, readCombinedServerLog } = await import(/* @vite-ignore */ `./fileLog.js?t=${Date.now()}-1`);
		fileLogStream.write('{"msg":"erste Zeile"}\n');
		fileLogStream.write('{"msg":"zweite Zeile"}\n');

		expect(existsSync(join(dir, 'server.log'))).toBe(true);
		const combined = readCombinedServerLog();
		expect(combined).toContain('erste Zeile');
		expect(combined).toContain('zweite Zeile');
	});

	it('liefert eine leere Zeichenkette, wenn noch nie geschrieben wurde', async () => {
		const { readCombinedServerLog } = await import(/* @vite-ignore */ `./fileLog.js?t=${Date.now()}-2`);
		expect(readCombinedServerLog()).toBe('');
	});

	it('rotiert, sobald eine Zeile die Größengrenze überschreitet -- die Zeile bleibt über server.log.1 erreichbar', async () => {
		const { fileLogStream, readCombinedServerLog } = await import(/* @vite-ignore */ `./fileLog.js?t=${Date.now()}-3`);

		// Die Rotation passiert INNERHALB desselben write()-Aufrufs, der die
		// Grenze überschreitet (append, dann Größe prüfen) -- nicht erst beim
		// nächsten. server.log.1 existiert deshalb schon direkt danach.
		fileLogStream.write(grosseZeile('BLOCK-EINS'));
		expect(existsSync(join(dir, 'server.log.1'))).toBe(true);

		fileLogStream.write('{"msg":"nach der Grenze"}\n');
		const combined = readCombinedServerLog();
		expect(combined).toContain('BLOCK-EINS');
		expect(combined).toContain('nach der Grenze');
	});

	it('überschreibt eine vorhandene .1-Generation bei der nächsten Rotation, statt daran zu scheitern', async () => {
		const { fileLogStream, readCombinedServerLog } = await import(/* @vite-ignore */ `./fileLog.js?t=${Date.now()}-4`);

		fileLogStream.write(grosseZeile('BLOCK-EINS')); // -> rotiert sofort, .1 = BLOCK-EINS
		expect(readCombinedServerLog()).toContain('BLOCK-EINS');

		fileLogStream.write(grosseZeile('BLOCK-ZWEI')); // server.log war nach der Rotation leer -> rotiert wieder sofort, überschreibt .1

		const combined = readCombinedServerLog();
		expect(combined).toContain('BLOCK-ZWEI');
		// BLOCK-EINS lag ausschließlich in der überschriebenen .1-Generation --
		// bei nur zwei Generationen insgesamt erwartungsgemäß weg.
		expect(combined).not.toContain('BLOCK-EINS');
	});
});
