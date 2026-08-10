import { describe, expect, it } from 'vitest';
import { BACKLOG_WARN, diffQueueState } from './queueWatch.js';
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
