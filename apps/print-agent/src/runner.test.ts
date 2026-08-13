import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrinterMapping } from './config.js';
import { printerHealthSnapshot, resetPrinterHealth } from './printerHealth.js';
import { processOnce, runPrinterLoop, writeToTarget, RETRY_DELAY_MS, type Deps } from './runner.js';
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
		const result = await processOnce(
			mapping,
			deps({ fetchJobs: async () => [job('a'), job('b')], output, ackJob })
		);

		expect(result).toEqual({ printed: 2, failed: false });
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
		const result = await processOnce(
			mapping,
			deps({
				fetchJobs: async () => [job('a')],
				output: async () => {
					throw new Error('Drucker aus');
				},
				ackJob
			})
		);

		// Der Fehlertext gehört zum Ergebnis, nicht nur ins lokale Protokoll --
		// die Schleife meldet ihn an den Server weiter (siehe unten).
		expect(result).toEqual({ printed: 0, failed: true, error: 'Drucker aus' });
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
		expect(await processOnce(mapping, deps({ output }))).toEqual({ printed: 0, failed: false });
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

	it('schickt bei tcp: die Bytes unveraendert an den Drucker', async () => {
		// Erfundener Bondrucker: nimmt eine Verbindung an und merkt sich, was
		// ankam. Deckt den Weg bis unmittelbar vor die Hardware ab.
		const received: Buffer[] = [];
		const server = createServer((socket) => {
			socket.on('data', (chunk) => received.push(chunk));
		});
		const port = await listen(server);
		try {
			await writeToTarget(`tcp:127.0.0.1:${port}`, Buffer.from([0x1b, 0x40, 0x41]));
			expect([...Buffer.concat(received)]).toEqual([0x1b, 0x40, 0x41]);
		} finally {
			server.close();
		}
	});

	it('scheitert bei tcp:, wenn niemand zuhoert -- der Job bleibt dann in der Warteschlange', async () => {
		// Port 1 nimmt hier niemand an; die Meldung muss sagen, WOHIN es nicht ging.
		await expect(writeToTarget('tcp:127.0.0.1:1', Buffer.from('x'))).rejects.toThrow(/127\.0\.0\.1:1/);
	});

	it('wartet nicht auf die Zeitueberschreitung, wenn der Drucker etwas zurueckschickt', async () => {
		// Real gemessen (2026-08-11): 5010 ms je Bon statt 1 ms. Ursache war
		// die ungelesene Antwort -- eine angehaltene Leseseite laesst 'end' und
		// 'close' nie eintreten, der Socket lief in die Zeitueberschreitung.
		// Der Bon war da, nur die Bestaetigung kam 5 Sekunden zu spaet und der
		// naechste Bon startete erst danach.
		const server = createServer((socket) => {
			socket.on('data', () => {});
			socket.on('end', () => socket.end('OK\n'));
		});
		const port = await listen(server);
		try {
			const started = Date.now();
			await writeToTarget(`tcp:127.0.0.1:${port}`, Buffer.from('BON'));
			expect(Date.now() - started).toBeLessThan(1000);
		} finally {
			server.close();
		}
	});

	it('weist ein tcp:-Ziel ohne Port zurueck, statt still einen anzunehmen', async () => {
		// Ein stillschweigend ergaenzter 9100 waere bei einem Vertipper der
		// Unterschied zwischen "druckt nicht" und "druckt woanders".
		await expect(writeToTarget('tcp:127.0.0.1', Buffer.from('x'))).rejects.toThrow(/unvollständig/);
	});
});

function listen(server: Server): Promise<number> {
	return new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port));
	});
}

describe('runPrinterLoop', () => {
	it('wartet nach einem Ausgabefehler, statt in einer Endlosschleife zu drehen', async () => {
		// Real beobachtet (2026-08-10): mehrere hundert Fehlversuche pro
		// Sekunde. processOnce faengt Ausgabefehler selbst ab und kehrt normal
		// zurueck, der catch der Schleife greift also nicht -- und weil noch
		// Jobs warten, antwortet der Long-Poll sofort statt zu blockieren.
		const controller = new AbortController();
		const slept: number[] = [];
		let attempts = 0;

		const loop = runPrinterLoop(
			mapping,
			deps({
				// Es warten dauerhaft Jobs -> der Long-Poll blockiert nie.
				fetchJobs: async () => {
					attempts++;
					if (attempts > 3) controller.abort();
					return [job('a')];
				},
				output: async () => {
					throw new Error('Drucker aus');
				},
				sleep: async (ms) => {
					slept.push(ms);
				}
			}),
			controller.signal
		);
		await loop;

		// Nach JEDEM Fehlversuch wurde gewartet -- kein freidrehender Durchlauf.
		expect(slept.length).toBeGreaterThanOrEqual(3);
		expect(slept.every((ms) => ms === RETRY_DELAY_MS)).toBe(true);
	});

	it('wartet NICHT, solange alles durchläuft', async () => {
		const controller = new AbortController();
		const slept: number[] = [];
		let rounds = 0;

		await runPrinterLoop(
			mapping,
			deps({
				fetchJobs: async () => {
					if (++rounds > 3) controller.abort();
					return [];
				},
				sleep: async (ms) => {
					slept.push(ms);
				}
			}),
			controller.signal
		);

		expect(slept).toEqual([]);
	});
});

/**
 * Der Weg, auf dem ein toter Drucker aus diesem Rechner herauskommt.
 *
 * Real passiert (2026-08-13): das Ziel eines Druckers war zwei Stunden lang
 * nicht erreichbar. Der Agent versuchte es brav alle fünf Sekunden erneut und
 * schrieb es in sein lokales Protokoll -- der SERVER erfuhr nichts davon. In
 * der Verwaltung stand ein gesunder Drucker, an der Ausgabestelle blieb der
 * Alarm aus, und über 90 Bons liefen in die Verfallsgrenze.
 */
describe('runPrinterLoop: Zustandsmeldung an den Server', () => {
	beforeEach(() => resetPrinterHealth());

	it('meldet einen Ausgabefehler an den Server -- daran hängen Alarm und Nachdruck', async () => {
		const controller = new AbortController();
		const reportPrinter = vi.fn<NonNullable<Deps['reportPrinter']>>(async () => {});
		let runden = 0;

		await runPrinterLoop(
			mapping,
			deps({
				fetchJobs: async () => {
					if (++runden > 2) controller.abort();
					return [job('a')];
				},
				output: async () => {
					throw new Error('connect ECONNREFUSED 127.0.0.1:9101');
				},
				reportPrinter
			}),
			controller.signal
		);

		expect(reportPrinter).toHaveBeenCalledWith('inst-1', 'error', expect.stringContaining('ECONNREFUSED'));
		// Das Ziel gehört in die Meldung: an der Station liest jemand "Drucker
		// meldet ein Problem" und muss wissen, WO nachzusehen ist.
		expect(reportPrinter.mock.calls[0][2]).toContain(mapping.target);
	});

	it('meldet nur den Wechsel, nicht jeden Fehlversuch', async () => {
		// Alle fünf Sekunden dieselbe Meldung wäre eine Flut -- und würde am
		// Server das Nachdruck-Fenster bei jeder Wiederholung neu beginnen.
		const controller = new AbortController();
		const reportPrinter = vi.fn<NonNullable<Deps['reportPrinter']>>(async () => {});
		let runden = 0;

		await runPrinterLoop(
			mapping,
			deps({
				fetchJobs: async () => {
					if (++runden > 5) controller.abort();
					return [job('a')];
				},
				output: async () => {
					throw new Error('Drucker aus');
				},
				reportPrinter
			}),
			controller.signal
		);

		expect(reportPrinter).toHaveBeenCalledTimes(1);
	});

	it('meldet Entwarnung erst, wenn wieder wirklich Papier kam', async () => {
		// Ein geglückter Abruf ohne Jobs beweist nichts über den Drucker --
		// genau diese Verwechslung ließ die Anzeige zwei Stunden grün bleiben.
		const controller = new AbortController();
		const reportPrinter = vi.fn<NonNullable<Deps['reportPrinter']>>(async () => {});
		let runden = 0;
		let kaputt = true;

		await runPrinterLoop(
			mapping,
			deps({
				fetchJobs: async () => {
					runden++;
					if (runden === 2) kaputt = false;
					// Runde 3 läuft leer: das darf die Entwarnung NICHT auslösen.
					if (runden > 4) controller.abort();
					return runden === 3 ? [] : [job('a')];
				},
				output: async () => {
					if (kaputt) throw new Error('Drucker aus');
				},
				reportPrinter
			}),
			controller.signal
		);

		const zustaende = reportPrinter.mock.calls.map((c) => c[1]);
		expect(zustaende).toEqual(['error', 'ok']);
		// Die Entwarnung kam in Runde 4 (echter Druck), nicht in Runde 3 (leer).
		expect(printerHealthSnapshot()[0].lastPrintedAt).not.toBeNull();
	});

	it('läuft weiter, wenn die Meldung selbst scheitert', async () => {
		// Die Meldung ist Zusatzleistung. Ein Server, der gerade nicht antwortet,
		// darf den Druckbetrieb nicht anhalten.
		const controller = new AbortController();
		const output = vi.fn(async () => {});
		let runden = 0;

		await runPrinterLoop(
			mapping,
			deps({
				fetchJobs: async () => {
					if (++runden > 2) controller.abort();
					return [job('a')];
				},
				output,
				reportPrinter: async () => {
					throw new Error('Server weg');
				}
			}),
			controller.signal
		);

		expect(output).toHaveBeenCalled();
	});
});

describe('writeToTarget: Verzeichnis als Dateiziel', () => {
	it('sagt klar, dass ein Dateipfad gebraucht wird', async () => {
		// Real passiert: bei der Einrichtung wurde ein Ordner eingetragen.
		// appendFile meldet dazu nur "EINVAL: invalid argument, write".
		const dir = await mkdtemp(join(tmpdir(), 'prosit-ziel-'));
		try {
			await expect(writeToTarget(`file:${dir}`, Buffer.from('x'))).rejects.toThrow(/ist ein Verzeichnis/);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
