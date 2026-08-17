import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * Gleiches Testmuster wie apps/server/src/logging/fileLog.test.ts: das
 * Modul berechnet sein Zielverzeichnis beim Import, `PROSIT_AGENT_LOG_DIR`
 * muss deshalb vor dem `import()` gesetzt sein.
 */
describe('fileLog (print-agent)', () => {
	let dir: string;
	const originalEnv = process.env.PROSIT_AGENT_LOG_DIR;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'prosit-agent-filelog-test-'));
		process.env.PROSIT_AGENT_LOG_DIR = dir;
	});

	afterEach(() => {
		if (originalEnv === undefined) delete process.env.PROSIT_AGENT_LOG_DIR;
		else process.env.PROSIT_AGENT_LOG_DIR = originalEnv;
		rmSync(dir, { recursive: true, force: true });
	});

	function grosseZeile(marker: string): string {
		return `{"marker":"${marker}","fuellstoff":"${'x'.repeat(3 * 1024 * 1024)}"}`;
	}

	it('schreibt Zeilen in agent.log und liefert sie über readCombinedAgentLog() zurück', async () => {
		const { appendLogLine, readCombinedAgentLog } = await import(/* @vite-ignore */ `./fileLog.js?t=${Date.now()}-1`);
		appendLogLine('{"msg":"erste Zeile"}');
		appendLogLine('{"msg":"zweite Zeile"}');

		expect(existsSync(join(dir, 'agent.log'))).toBe(true);
		const combined = readCombinedAgentLog();
		expect(combined).toContain('erste Zeile');
		expect(combined).toContain('zweite Zeile');
	});

	it('ergänzt einen fehlenden Zeilenumbruch selbst', async () => {
		const { appendLogLine, readCombinedAgentLog } = await import(/* @vite-ignore */ `./fileLog.js?t=${Date.now()}-2`);
		appendLogLine('{"msg":"ohne Umbruch"}');
		appendLogLine('{"msg":"noch eine"}');
		const lines = readCombinedAgentLog().trim().split('\n');
		expect(lines).toHaveLength(2);
	});

	it('liefert eine leere Zeichenkette, wenn noch nie geschrieben wurde', async () => {
		const { readCombinedAgentLog } = await import(/* @vite-ignore */ `./fileLog.js?t=${Date.now()}-3`);
		expect(readCombinedAgentLog()).toBe('');
	});

	it('rotiert bei Überschreiten der (kleineren) 2-MB-Grenze und überschreibt eine ältere .1-Generation bei der nächsten Rotation', async () => {
		const { appendLogLine, readCombinedAgentLog } = await import(/* @vite-ignore */ `./fileLog.js?t=${Date.now()}-4`);

		appendLogLine(grosseZeile('BLOCK-EINS')); // -> rotiert sofort (3 MB > 2 MB Grenze)
		expect(existsSync(join(dir, 'agent.log.1'))).toBe(true);
		expect(readCombinedAgentLog()).toContain('BLOCK-EINS');

		appendLogLine(grosseZeile('BLOCK-ZWEI')); // agent.log war leer -> rotiert wieder sofort, überschreibt .1
		const combined = readCombinedAgentLog();
		expect(combined).toContain('BLOCK-ZWEI');
		expect(combined).not.toContain('BLOCK-EINS');
	});
});
