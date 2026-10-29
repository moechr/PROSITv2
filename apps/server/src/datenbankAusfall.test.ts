import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool, getPool } from './db.js';
import { listenBackendPid, startJobSignal, stopJobSignal, waitForJobSignal } from './printing/jobSignal.js';

/**
 * Was passiert, wenn die Datenbank kurz weg ist (Lasttest 2026-10-29: 20 s
 * Ausfall)? Nachgestellt, indem eine Verbindung serverseitig beendet wird --
 * genau das sieht der Server auch bei einem Neustart der Datenbank.
 */
describe.skipIf(!process.env.DATABASE_URL)('Datenbank kurz weg', () => {
	const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });

	afterAll(async () => {
		stopJobSignal();
		await closePool();
		await admin.end();
	});

	async function beenden(pid: number) {
		await admin.query('select pg_terminate_backend($1)', [pid]);
	}

	async function warteBis(bedingung: () => Promise<boolean>, ms = 15_000) {
		const ende = Date.now() + ms;
		while (Date.now() < ende) {
			if (await bedingung()) return;
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error('Bedingung nicht erreicht');
	}

	it('überlebt den Verlust einer ruhenden Verbindung im Pool', async () => {
		// Ohne Zuhörer auf das 'error'-Ereignis beendete das den ganzen Prozess;
		// vitest meldet einen solchen Fehler als unbehandelt und lässt den Lauf scheitern.
		const { rows } = await getPool().query<{ pid: number }>('select pg_backend_pid() as pid');
		await beenden(rows[0].pid);
		await new Promise((r) => setTimeout(r, 300));
		const danach = await getPool().query<{ eins: number }>('select 1 as eins');
		expect(danach.rows[0].eins).toBe(1);
	});

	it('überlebt den Verlust einer Verbindung mitten in einer Transaktion', async () => {
		// Zweiter Langlauf (2026-10-29): Eine Anfrage hielt die Verbindung
		// zwischen zwei Abfragen ihrer Transaktion, als die Datenbank abstürzte.
		// Auf eine ausgeliehene Verbindung hört der Pool nicht -- Prozess tot.
		const client = await getPool().connect();
		await client.query('begin');
		const pid = (await client.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0].pid;
		await beenden(pid);
		await new Promise((r) => setTimeout(r, 300));
		await expect(client.query('select 1')).rejects.toThrow();
		client.release();
		const danach = await getPool().query<{ eins: number }>('select 1 as eins');
		expect(danach.rows[0].eins).toBe(1);
	});

	it('baut die LISTEN-Verbindung für Druckaufträge wieder auf', async () => {
		startJobSignal(getPool());
		await warteBis(async () => (await listenBackendPid()) !== null);
		const alt = (await listenBackendPid())!;

		await beenden(alt);
		await warteBis(async () => {
			const neu = await listenBackendPid().catch(() => null);
			return neu !== null && neu !== alt;
		});

		const signal = waitForJobSignal(5000);
		await admin.query("select pg_notify('print_jobs', '')");
		expect(await signal).toBe(true);
	}, 30_000);
});
