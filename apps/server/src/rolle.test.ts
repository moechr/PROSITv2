import type pg from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import { istReplikatFehler } from './printing/jobSignal.js';
import { istPrimary, rollenPufferLeeren, rollenWaechter } from './rolle.js';

function poolMit(antwort: () => Promise<{ rows: { in_recovery: boolean }[] }>): { pool: pg.Pool; aufrufe: () => number } {
	let n = 0;
	const pool = {
		query: () => {
			n++;
			return antwort();
		}
	} as unknown as pg.Pool;
	return { pool, aufrufe: () => n };
}

describe('istPrimary', () => {
	beforeEach(() => rollenPufferLeeren());

	it('ist true, wenn die Datenbank nicht im Recovery-Modus ist', async () => {
		const { pool } = poolMit(async () => ({ rows: [{ in_recovery: false }] }));
		expect(await istPrimary(pool, 0)).toBe(true);
	});

	it('ist false auf einem Replikat', async () => {
		const { pool } = poolMit(async () => ({ rows: [{ in_recovery: true }] }));
		expect(await istPrimary(pool, 0)).toBe(false);
	});

	it('ist false, wenn die Datenbank nicht antwortet: wer es nicht weiß, schreibt nicht', async () => {
		const { pool } = poolMit(async () => {
			throw new Error('connection refused');
		});
		expect(await istPrimary(pool, 0)).toBe(false);
	});

	it('fragt innerhalb einer Sekunde nur einmal nach', async () => {
		const { pool, aufrufe } = poolMit(async () => ({ rows: [{ in_recovery: false }] }));
		await istPrimary(pool, 0);
		await istPrimary(pool, 500);
		expect(aufrufe()).toBe(1);
		await istPrimary(pool, 1500);
		expect(aufrufe()).toBe(2);
	});
});

describe('rollenWaechter', () => {
	it('meldet nur Wechsel, nicht jeden Durchlauf', () => {
		const meldungen: string[] = [];
		const w = rollenWaechter('spooler', (m) => meldungen.push(m));
		expect(w(true)).toBe(true);
		expect(w(true)).toBe(true);
		expect(meldungen).toHaveLength(0);
		expect(w(false)).toBe(false);
		expect(w(false)).toBe(false);
		expect(w(true)).toBe(true);
		expect(meldungen).toEqual(['[spooler] Datenbank ist Replikat, pausiert.', '[spooler] Datenbank ist Primary, läuft.']);
	});

	it('meldet einen Start als Replikat sofort', () => {
		const meldungen: string[] = [];
		rollenWaechter('backup', (m) => meldungen.push(m))(false);
		expect(meldungen).toEqual(['[backup] Datenbank ist Replikat, pausiert.']);
	});
});

describe('istReplikatFehler', () => {
	it('erkennt LISTEN im Recovery-Modus', () => {
		expect(istReplikatFehler({ code: '25006', message: 'cannot execute LISTEN during recovery' })).toBe(true);
		expect(istReplikatFehler(new Error('cannot execute LISTEN during recovery'))).toBe(true);
	});

	it('hält andere Fehler nicht dafür', () => {
		expect(istReplikatFehler(new Error('connect ECONNREFUSED'))).toBe(false);
		expect(istReplikatFehler(undefined)).toBe(false);
	});
});
