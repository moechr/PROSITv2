import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { MIGRATIONS_DIR, runMigrations } from './migrations.js';

/**
 * Läuft gegen eine EIGENE, frisch angelegte Datenbank statt der
 * Entwicklungs-Datenbank — die ist längst migriert, dort gäbe es nichts zu
 * prüfen. Nebenbei der wertvollste Teil: Alle Migrationen müssen sich auf
 * einer leeren Datenbank am Stück anwenden lassen, genau wie beim ersten Start
 * eines fabrikfrischen Festservers.
 */
const basisUrl = process.env.DATABASE_URL ?? '';
const name = `prosit_migtest_${process.pid}`;
const testUrl = (() => {
	if (!basisUrl) return '';
	const u = new URL(basisUrl);
	u.pathname = `/${name}`;
	return u.toString();
})();

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
	const c = new pg.Client({ connectionString: basisUrl });
	await c.connect();
	try {
		return await fn(c);
	} finally {
		await c.end();
	}
}

describe.skipIf(!process.env.DATABASE_URL)('runMigrations', () => {
	beforeAll(async () => {
		await admin((c) => c.query(`create database ${name}`));
	});
	afterAll(async () => {
		await admin((c) => c.query(`drop database if exists ${name} with (force)`));
	});

	it('wendet auf einer leeren Datenbank alle Migrationen an, zwei gleichzeitige Läufe nur einmal', async () => {
		const stumm = () => {};
		const [a, b] = await Promise.all([runMigrations(testUrl, stumm), runMigrations(testUrl, stumm)]);
		if (a.status !== 'angewendet' || b.status !== 'angewendet') throw new Error('unerwarteter Status');
		const { readdir } = await import('node:fs/promises');
		const alle = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql'));
		// Die Sperre reiht die Läufe hintereinander: einer macht alles, der andere nichts.
		expect(a.dateien.length + b.dateien.length).toBe(alle.length);
		expect(Math.min(a.dateien.length, b.dateien.length)).toBe(0);
	});

	it('findet beim zweiten Start nichts mehr zu tun', async () => {
		const erg = await runMigrations(testUrl, () => {});
		expect(erg).toEqual({ status: 'angewendet', dateien: [] });
	});
});
