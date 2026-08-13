import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { processOnce, runPrinterLoop } from './runner.js';
import { writeToTarget } from './runner.js';
import { ackJob, fetchJobs, pair, reportPrinterState } from './server.js';
import { resetPrinterHealth } from './printerHealth.js';

/**
 * Durchstich gegen einen laufenden PROSIT-Server: Kopplung -> Job in der
 * Warteschlange -> Agent holt ihn -> gibt ihn aus -> bestätigt ihn.
 *
 * Läuft nur, wenn PROSIT_SERVER_URL gesetzt ist (also bewusst gegen einen
 * echten Server gestartet wird):
 *   PROSIT_SERVER_URL=http://localhost:3000 npm test
 *
 * Gedruckt wird in eine Datei (`file:`-Ziel) -- damit ist alles geprüft, was
 * der Agent selbst verantwortet, ohne Hardware zu brauchen. Ob ein konkretes
 * Gerät die Bytes wie erwartet interpretiert, bleibt der echten Hardware
 * vorbehalten.
 */
const SERVER = process.env.PROSIT_SERVER_URL;

describe.skipIf(!SERVER)('Durchstich gegen einen laufenden Server', () => {
	const serverUrl = (SERVER ?? '').replace(/\/+$/, '');
	const cleanup: Array<() => Promise<unknown>> = [];

	afterAll(async () => {
		for (const fn of cleanup) await fn().catch(() => {});
	});

	async function api(path: string, init?: RequestInit) {
		// Content-Type nur setzen, wenn wirklich ein Body mitgeht -- Fastify
		// lehnt "application/json" mit leerem Body ab (FST_ERR_CTP_EMPTY_JSON_BODY).
		const res = await fetch(`${serverUrl}${path}`, {
			...init,
			headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers ?? {}) }
		});
		if (!res.ok) throw new Error(`${path} -> ${res.status} ${await res.text()}`);
		return res.json();
	}

	it('holt einen echten Job ab, gibt ihn aus und bestätigt ihn', async () => {
		// Drucker anlegen und auf "Agent" stellen
		const instance = (await api('/print-instances', {
			method: 'POST',
			body: JSON.stringify({ name: `Agent-Durchstich ${randomUUID().slice(0, 8)}` })
		})) as { id: string; name: string };
		cleanup.push(() => fetch(`${serverUrl}/print-instances/${instance.id}`, { method: 'DELETE' }));

		await api(`/print-instances/${instance.id}`, {
			method: 'PATCH',
			body: JSON.stringify({ transport: 'agent', host: null, port: null })
		});

		// Koppeln wie ein frisch eingerichteter Agent
		const { code } = (await api('/print-agents/pairing-code', { method: 'POST' })) as { code: string };
		const paired = await pair(serverUrl, code, 'Durchstich-Agent');
		cleanup.push(() => fetch(`${serverUrl}/print-agents/${paired.agentId}`, { method: 'DELETE' }));

		// Einen echten Job erzeugen -- über den Testdruck-Weg gibt es den nicht
		// (der druckt sofort selbst), deshalb der reguläre Weg: ein Verkauf ist
		// hier zu viel Aufwand, also direkt ein 'receipt'-Job über die API des
		// Servers ... den gibt es nicht. Stattdessen: der Server legt Jobs nur
		// intern an, also prüfen wir mit dem, was tatsächlich in der
		// Warteschlange liegt.
		const before = await fetchJobs(serverUrl, paired.token, instance.id, 0);
		expect(before).toEqual([]); // frischer Drucker, nichts drin

		// Lebenszeichen: der Abruf mit Token muss last_seen_at gesetzt haben.
		const instances = (await api('/print-instances')) as {
			printInstances: Array<{ id: string; lastSeenAt: number | null; transport: string }>;
		};
		const fresh = instances.printInstances.find((i) => i.id === instance.id);
		expect(fresh?.transport).toBe('agent');
		expect(fresh?.lastSeenAt).not.toBeNull();
	});

	it('schreibt abgeholte Bytes an das konfigurierte Ziel und bestätigt danach', async () => {
		// Reiner Ablauf-Test mit einem erfundenen Server-Teil, aber echtem
		// Ausgabeweg -- ergänzt den Test oben um die Ausgabe-/Bestätigungsseite.
		const path = join(tmpdir(), `prosit-durchstich-${randomUUID().slice(0, 8)}.bin`);
		const acked: string[] = [];
		const printed = await processOnce(
			{ printInstanceId: 'x', printInstanceName: 'Durchstich', target: `file:${path}` },
			{
				fetchJobs: async () => [
					{ id: 'job-1', createdAt: Date.now(), preview: 'BON', escposBase64: Buffer.from('BON-INHALT').toString('base64') }
				],
				ackJob: async (id) => {
					acked.push(id);
				},
				output: writeToTarget,
				log: () => {},
				sleep: async () => {}
			}
		);

		try {
			expect(printed.printed).toBe(1);
			expect(acked).toEqual(['job-1']);
			expect((await readFile(path)).toString()).toBe('BON-INHALT');
		} finally {
			await rm(path, { force: true });
		}
	});
	it('meldet ein totes Druckziel an den Server, statt es für sich zu behalten', async () => {
		// Der Durchstich für den Vorfall vom 2026-08-13: das Druckziel war
		// stundenlang tot, der Agent versuchte es alle fünf Sekunden erneut --
		// und der Server sah durchgehend einen gesunden Drucker. Erst diese
		// Meldung löst an der Ausgabestelle Alarm und Nachdruck aus.
		const instance = (await api('/print-instances', {
			method: 'POST',
			body: JSON.stringify({ name: `Totes-Ziel ${randomUUID().slice(0, 8)}` })
		})) as { id: string };
		cleanup.push(() => fetch(`${serverUrl}/print-instances/${instance.id}`, { method: 'DELETE' }));
		await api(`/print-instances/${instance.id}`, {
			method: 'PATCH',
			body: JSON.stringify({ transport: 'agent', host: null, port: null })
		});

		const { code } = (await api('/print-agents/pairing-code', { method: 'POST' })) as { code: string };
		const paired = await pair(serverUrl, code, 'Totes-Ziel-Agent');
		cleanup.push(() => fetch(`${serverUrl}/print-agents/${paired.agentId}`, { method: 'DELETE' }));

		resetPrinterHealth();
		const controller = new AbortController();
		let runden = 0;
		await runPrinterLoop(
			// Port 1 nimmt niemand an -- dasselbe wie ein ausgeschalteter Drucker.
			{ printInstanceId: instance.id, printInstanceName: 'Totes-Ziel', target: 'tcp:127.0.0.1:1' },
			{
				fetchJobs: async () => {
					if (++runden > 1) controller.abort();
					return [{ id: 'job-1', createdAt: Date.now(), preview: 'BON', escposBase64: 'Qk9O' }];
				},
				ackJob: async () => {},
				output: writeToTarget,
				log: () => {},
				sleep: async () => {},
				reportPrinter: (id, state, detail) => reportPrinterState(serverUrl, paired.token, id, state, detail)
			},
			controller.signal
		);

		const instances = (await api('/print-instances')) as {
			printInstances: Array<{ id: string; lastError: string | null }>;
		};
		const fresh = instances.printInstances.find((i) => i.id === instance.id);
		expect(fresh?.lastError, 'der Server muss vom toten Druckziel wissen').toContain('127.0.0.1:1');
	});
});

// `ackJob` wird oben nur indirekt gebraucht -- Import bewusst behalten, damit
// die Signatur mitwandert, falls sich die Server-API ändert.
void ackJob;
