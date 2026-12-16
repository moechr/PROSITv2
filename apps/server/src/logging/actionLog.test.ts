import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * Gleiches Muster wie fileLog.test.ts (siehe dortiger Kommentar): frisches
 * Temp-Verzeichnis + frischer Modul-Import je Test, `PROSIT_LOG_DIR` muss vor
 * dem `import()` gesetzt sein.
 */
describe('actionLog', () => {
	let dir: string;
	const originalEnv = process.env.PROSIT_LOG_DIR;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'prosit-actionlog-test-'));
		process.env.PROSIT_LOG_DIR = dir;
	});

	afterEach(() => {
		if (originalEnv === undefined) delete process.env.PROSIT_LOG_DIR;
		else process.env.PROSIT_LOG_DIR = originalEnv;
		rmSync(dir, { recursive: true, force: true });
	});

	it('schreibt eine lesbare Zeile mit Zeitstempel, Typ und den mitgegebenen Feldern', async () => {
		const { logAction, readCombinedActionLog } = await import(/* @vite-ignore */ `./actionLog.js?t=${Date.now()}-1`);
		logAction('bestellt', { staff: 'Christoph', table: 'Tisch 3', product: 'Bier 0,5l', qty: 2 });

		expect(existsSync(join(dir, 'actions.log'))).toBe(true);
		const combined = readCombinedActionLog();
		expect(combined).toContain('bestellt');
		expect(combined).toContain('Christoph');
		expect(combined).toContain('Tisch 3');
		expect(combined).toContain('2× Bier 0,5l');
		// ISO-Zeitstempel am Zeilenanfang.
		expect(combined).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /);
	});

	it('formatiert einen Geldbetrag mit zwei Nachkommastellen und Euro-Zeichen', async () => {
		const { logAction, readCombinedActionLog } = await import(/* @vite-ignore */ `./actionLog.js?t=${Date.now()}-2`);
		logAction('bezahlt', { staff: 'Christoph', table: 'Tisch 3', amount: 12.5 });

		expect(readCombinedActionLog()).toContain('12.50 €');
	});

	it('lässt fehlende Felder einfach weg, statt leere Platzhalter zu schreiben', async () => {
		const { logAction, readCombinedActionLog } = await import(/* @vite-ignore */ `./actionLog.js?t=${Date.now()}-3`);
		logAction('fertig', { product: 'Bier 0,5l' });

		const combined = readCombinedActionLog();
		expect(combined).toContain('fertig');
		expect(combined).toContain('Bier 0,5l');
		expect(combined).not.toContain('undefined');
		expect(combined).not.toContain('null');
	});

	it('liefert eine leere Zeichenkette, wenn noch nie geschrieben wurde', async () => {
		const { readCombinedActionLog } = await import(/* @vite-ignore */ `./actionLog.js?t=${Date.now()}-4`);
		expect(readCombinedActionLog()).toBe('');
	});
});
