import { describe, expect, it } from 'vitest';
import { erkennenAusfuehren, runGeraeteMeldung, type ErkennenAuftrag, type ErkennenDeps, type ErkennenErgebnis } from './erkennen.js';
import type { LocalPrinter } from './printers.js';

const QUEUE = 'EPSON_TM-T20_123456';
const lokal: LocalPrinter[] = [{ name: QUEUE, detail: 'idle', serial: 'X0Y0000123456', usbPort: '1-3.2', uri: null }];
const zeitpunkt = new Date('2026-12-24T12:00:00Z');

describe('erkennenAusfuehren', () => {
	it('druckt den Zettel mit ganzer Seriennummer, Anschluss und Rechnername', async () => {
		const gedruckt: { queue: string; bytes: Buffer }[] = [];
		const ergebnis = await erkennenAusfuehren({ auftrag: 'a1', queue: QUEUE }, lokal, {
			printRaw: async (queue, bytes) => void gedruckt.push({ queue, bytes }),
			hostname: 'kassen-pc',
			now: () => zeitpunkt
		});
		expect(ergebnis).toEqual({ auftrag: 'a1', ok: true, fehler: null });
		expect(gedruckt).toHaveLength(1);
		expect(gedruckt[0].queue).toBe(QUEUE);
		const text = gedruckt[0].bytes.toString('latin1');
		expect(text).toContain('X0Y0000123456');
		expect(text).toContain('1-3.2');
		expect(text).toContain('kassen-pc');
	});

	it('druckt nicht auf eine Warteschlange, die es hier nicht gibt', async () => {
		let gedruckt = false;
		const ergebnis = await erkennenAusfuehren({ auftrag: 'a2', queue: '/dev/irgendwas' }, lokal, {
			printRaw: async () => void (gedruckt = true),
			hostname: 'kassen-pc'
		});
		expect(gedruckt).toBe(false);
		expect(ergebnis.ok).toBe(false);
		expect(ergebnis.fehler).toContain('gibt es auf kassen-pc nicht');
	});

	it('meldet einen Druckfehler als Ergebnis, statt zu werfen', async () => {
		const ergebnis = await erkennenAusfuehren({ auftrag: 'a3', queue: QUEUE }, lokal, {
			printRaw: async () => {
				throw new Error('lp: Destination "EPSON_TM-T20_123456" is not accepting jobs.');
			},
			hostname: 'kassen-pc'
		});
		expect(ergebnis).toMatchObject({ ok: false, fehler: expect.stringContaining('not accepting jobs') });
	});
});

describe('runGeraeteMeldung', () => {
	function aufbau(antworten: (ErkennenAuftrag | null | Error)[]) {
		const controller = new AbortController();
		const meldungen: (ErkennenErgebnis | null)[] = [];
		const pausen: number[] = [];
		const deps: ErkennenDeps = {
			listPrinters: async () => lokal,
			report: async (_drucker, erkannt) => {
				meldungen.push(erkannt);
				const antwort = antworten.shift();
				if (antworten.length === 0) controller.abort();
				if (antwort instanceof Error) throw antwort;
				return antwort ?? null;
			},
			printRaw: async () => {},
			hostname: 'kassen-pc',
			log: () => {},
			sleep: async (ms) => void pausen.push(ms)
		};
		return { deps, controller, meldungen, pausen };
	}

	it('meldet das Ergebnis sofort mit der nächsten Meldung, ohne Pause dazwischen', async () => {
		const { deps, controller, meldungen, pausen } = aufbau([{ auftrag: 'a1', queue: QUEUE }, null, null]);
		await runGeraeteMeldung(deps, controller.signal, 5_000);
		expect(meldungen[0]).toBeNull();
		expect(meldungen[1]).toEqual({ auftrag: 'a1', ok: true, fehler: null });
		expect(meldungen[2]).toBeNull();
		// Nach dem Druck keine Pause, danach die normale.
		expect(pausen).toEqual([5_000]);
	});

	it('hält ein Ergebnis fest, bis eine Meldung durchgeht', async () => {
		const { deps, controller, meldungen } = aufbau([{ auftrag: 'a1', queue: QUEUE }, new Error('Server weg'), null]);
		await runGeraeteMeldung(deps, controller.signal, 5_000);
		expect(meldungen[1]).toMatchObject({ auftrag: 'a1', ok: true });
		expect(meldungen[2]).toMatchObject({ auftrag: 'a1', ok: true });
	});
});
