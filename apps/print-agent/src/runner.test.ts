import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PrinterMapping } from './config.js';
import { processOnce, writeToTarget, type Deps } from './runner.js';
import type { QueuedJob } from './server.js';

const mapping: PrinterMapping = {
	printInstanceId: 'inst-1',
	printInstanceName: 'Theke',
	target: 'file:/dev/null'
};

function job(id: string, text = 'BON'): QueuedJob {
	return { id, createdAt: Date.now(), preview: text, escposBase64: Buffer.from(text).toString('base64') };
}

function deps(overrides: Partial<Deps> = {}): Deps {
	return {
		fetchJobs: async () => [],
		ackJob: async () => {},
		output: async () => {},
		log: () => {},
		sleep: async () => {},
		...overrides
	};
}

describe('processOnce', () => {
	it('druckt jeden Job und bestätigt ihn danach', async () => {
		const output = vi.fn(async () => {});
		const ackJob = vi.fn(async () => {});
		const printed = await processOnce(
			mapping,
			deps({ fetchJobs: async () => [job('a'), job('b')], output, ackJob })
		);

		expect(printed).toBe(2);
		expect(output).toHaveBeenCalledTimes(2);
		expect(ackJob).toHaveBeenNthCalledWith(1, 'a');
		expect(ackJob).toHaveBeenNthCalledWith(2, 'b');
	});

	it('reicht die dekodierten ESC/POS-Bytes durch, nicht das Base64', async () => {
		let received: Buffer | null = null;
		await processOnce(
			mapping,
			deps({
				fetchJobs: async () => [job('a', 'Bier 0,5l')],
				output: async (_target, bytes) => {
					received = bytes;
				}
			})
		);
		expect(received!.toString()).toBe('Bier 0,5l');
	});

	it('bestätigt NICHT, wenn der Druck fehlschlägt -- der Job bleibt in der Warteschlange', async () => {
		const ackJob = vi.fn(async () => {});
		const printed = await processOnce(
			mapping,
			deps({
				fetchJobs: async () => [job('a')],
				output: async () => {
					throw new Error('Drucker aus');
				},
				ackJob
			})
		);

		expect(printed).toBe(0);
		expect(ackJob).not.toHaveBeenCalled();
	});

	it('bricht nach einem Fehlschlag ab, statt die folgenden Bons zu überspringen', async () => {
		// Reihenfolge zählt an der Ausgabe: lieber alles später erneut, als
		// Bon 1 verlieren und Bon 2 drucken.
		const output = vi.fn(async () => {
			throw new Error('Drucker aus');
		});
		await processOnce(mapping, deps({ fetchJobs: async () => [job('a'), job('b'), job('c')], output }));
		expect(output).toHaveBeenCalledTimes(1);
	});

	it('tut nichts, wenn nichts wartet', async () => {
		const output = vi.fn(async () => {});
		expect(await processOnce(mapping, deps({ output }))).toBe(0);
		expect(output).not.toHaveBeenCalled();
	});
});

describe('writeToTarget', () => {
	it('schreibt bei file: die Bytes in die Datei (Ausprobieren ohne Drucker)', async () => {
		const path = join(tmpdir(), `prosit-agent-test-${Date.now()}.bin`);
		try {
			await writeToTarget(`file:${path}`, Buffer.from([0x1b, 0x40, 0x41]));
			await writeToTarget(`file:${path}`, Buffer.from([0x42]));
			// Angehängt, nicht überschrieben -- sonst stünde am Ende nur der letzte Bon drin.
			expect([...(await readFile(path))]).toEqual([0x1b, 0x40, 0x41, 0x42]);
		} finally {
			await rm(path, { force: true });
		}
	});

	it('meldet ein unbekanntes Ziel klar, statt still nichts zu tun', async () => {
		await expect(writeToTarget('smtp:drucker@example.org', Buffer.from('x'))).rejects.toThrow(/Unbekanntes Druckziel/);
	});
});
