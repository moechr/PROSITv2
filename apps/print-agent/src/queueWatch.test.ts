import { describe, expect, it } from 'vitest';
import { BACKLOG_WARN, diffQueueState, meldenUndLeeren } from './queueWatch.js';
import type { LeerenAuftrag, WarteschlangenMeldung } from './server.js';
import type { PrinterMapping } from './config.js';
import type { PrinterQueueStatus } from './printers.js';

const mappings: PrinterMapping[] = [
	{ printInstanceId: 'i1', printInstanceName: 'Theke', target: 'os:Bondrucker' },
	{ printInstanceId: 'i2', printInstanceName: 'Datei', target: 'file:D:\\bons.bin' }
];

const ok = (name: string, jobs = 0): PrinterQueueStatus => ({ name, state: 'ok', jobs, detail: null });
const broken = (name: string, detail: string, jobs = 1): PrinterQueueStatus => ({ name, state: 'error', jobs, detail });

describe('diffQueueState', () => {
	it('meldet einen Gerätefehler mit Klartext', () => {
		const { issues } = diffQueueState([broken('Bondrucker', 'PaperOut')], mappings, new Map());
		expect(issues).toHaveLength(1);
		expect(issues[0].kind).toBe('fehler');
		expect(issues[0].message).toContain('PaperOut');
		// Der entscheidende Hinweis: die Bons gelten trotzdem als gedruckt.
		expect(issues[0].message).toMatch(/gelten als gedruckt/i);
	});

	it('meldet einen Stau in der Warteschlange', () => {
		const { issues } = diffQueueState([ok('Bondrucker', BACKLOG_WARN)], mappings, new Map());
		expect(issues[0].kind).toBe('stau');
		expect(issues[0].message).toContain(String(BACKLOG_WARN));
	});

	it('meldet denselben Zustand NICHT zweimal', () => {
		// Ein Drucker ohne Papier soll das Protokoll nicht minutenlang fluten.
		const first = diffQueueState([broken('Bondrucker', 'PaperOut')], mappings, new Map());
		const second = diffQueueState([broken('Bondrucker', 'PaperOut')], mappings, first.next);
		expect(second.issues).toEqual([]);
	});

	it('meldet die Rückkehr in den Normalzustand', () => {
		const first = diffQueueState([broken('Bondrucker', 'PaperOut')], mappings, new Map());
		const second = diffQueueState([ok('Bondrucker')], mappings, first.next);
		expect(second.issues[0].kind).toBe('ok');
	});

	it('ignoriert Drucker, die dieser Agent gar nicht bedient', () => {
		// Ein Rechner hat oft ein Dutzend weitere (PDF, Fax, Buerodrucker) --
		// deren Zustand geht den Agenten nichts an.
		const { issues } = diffQueueState([broken('Microsoft Print to PDF', 'Error')], mappings, new Map());
		expect(issues).toEqual([]);
	});

	it('ignoriert Datei-Ziele -- die haben keine Warteschlange', () => {
		const { issues, next } = diffQueueState([ok('bons.bin')], mappings, new Map());
		expect(issues).toEqual([]);
		expect(next.size).toBe(0);
	});

	it('meldet beim allerersten Durchlauf keinen Normalzustand', () => {
		// Sonst stuende beim Start fuer jeden Drucker eine ueberfluessige Zeile.
		const { issues } = diffQueueState([ok('Bondrucker')], mappings, new Map());
		expect(issues).toEqual([]);
	});
});

describe('meldenUndLeeren', () => {
	function aufbau(auftraege: LeerenAuftrag[], nachher: number, leerenFehler?: string) {
		const gemeldet: WarteschlangenMeldung[][] = [];
		const geleert: string[] = [];
		return {
			gemeldet,
			geleert,
			deps: {
				fetch: async () => [ok('Bondrucker', nachher), ok('Buero', 7)],
				log: () => {},
				reportQueues: async (queues: WarteschlangenMeldung[]) => {
					gemeldet.push(queues);
					return gemeldet.length === 1 ? auftraege : [];
				},
				leeren: async (printer: string) => {
					geleert.push(printer);
					if (leerenFehler) throw new Error(leerenFehler);
				}
			}
		};
	}
	const vorher = [ok('Bondrucker', 109), ok('Buero', 7)];

	it('meldet nur eigene Drucker mit Warteschlange und leert ohne Auftrag nichts', async () => {
		const a = aufbau([], 0);
		await meldenUndLeeren(vorher, mappings, a.deps);
		expect(a.gemeldet).toEqual([[{ printInstanceId: 'i1', jobs: 109 }]]);
		expect(a.geleert).toEqual([]);
	});

	it('leert genau den gewünschten Drucker und meldet den echten Rest', async () => {
		const a = aufbau([{ printInstanceId: 'i1', auftrag: 'x' }], 1);
		const danach = await meldenUndLeeren(vorher, mappings, a.deps);
		expect(a.geleert).toEqual(['Bondrucker']);
		expect(a.gemeldet[1]).toEqual([
			{ printInstanceId: 'i1', jobs: 1, geleert: { auftrag: 'x', entfernt: 108, uebrig: 1, fehler: null } }
		]);
		expect(danach[0].jobs).toBe(1);
	});

	it('meldet einen Fehlschlag mit Grund, statt zu schweigen', async () => {
		const a = aufbau([{ printInstanceId: 'i1', auftrag: 'x' }], 109, 'Zugriff verweigert');
		await meldenUndLeeren(vorher, mappings, a.deps);
		expect(a.gemeldet[1][0].geleert).toEqual({ auftrag: 'x', entfernt: 0, uebrig: 109, fehler: 'Zugriff verweigert' });
	});

	it('leert nichts für einen Drucker, den dieser Agent nicht bedient', async () => {
		const a = aufbau([{ printInstanceId: 'fremd', auftrag: 'x' }], 109);
		await meldenUndLeeren(vorher, mappings, a.deps);
		expect(a.geleert).toEqual([]);
	});
});
