import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { hashToken } from './agents.js';
import { DRUCKSTAU_SPALTEN, leerenStand } from './druckstau.js';

/** Hängende Druckaufträge löschen (Migration 0058, siehe druckstau.ts). */
describe.skipIf(!process.env.DATABASE_URL)('Druckstau', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let app: Awaited<ReturnType<typeof buildApp>>;
	let eventId: string;
	let stationId: string;
	let orderId: string;
	let drucker: string;
	let adminToken: string;
	let kellnerToken: string;
	const agentToken = `agent-${randomUUID()}`;

	const id = async (sql: string, werte: unknown[]) => (await pool.query<{ id: string }>(sql, werte)).rows[0].id;
	const als = (token: string) => ({ authorization: `Bearer ${token}` });

	beforeAll(async () => {
		app = await buildApp();
		await app.ready();
		eventId = await id("insert into events (name) values ('druckstau-test') returning id", []);
		stationId = await id("insert into stations (event_id, name) values ($1, 'Küche') returning id", [eventId]);
		const person = async (rolle: string, ansicht: string) => {
			const staffId = await id(
				'insert into staff (event_id, name, role, allowed_views) values ($1, $2, $3, array[$4]) returning id',
				[eventId, `Stau ${randomUUID()}`, rolle, ansicht]
			);
			return (await app.inject({ method: 'POST', url: '/login', payload: { staffId } })).json().token as string;
		};
		adminToken = await person('admin', 'verwaltung');
		kellnerToken = await person('kellner', 'bedienung');
		const raum = await id("insert into rooms (event_id, label) values ($1, 'Zelt') returning id", [eventId]);
		const tisch = await id("insert into tables (event_id, room_id, table_number) values ($1, $2, 5800) returning id", [eventId, raum]);
		orderId = await id('insert into orders (id, event_id, table_id) values (gen_random_uuid(), $1, $2) returning id', [
			eventId,
			tisch
		]);
		await pool.query("insert into print_agents (event_id, name, token_hash) values ($1, 'kuechen-pc', $2)", [
			eventId,
			hashToken(agentToken)
		]);
	});

	beforeEach(async () => {
		drucker = await id("insert into print_instances (event_id, name, transport) values ($1, 'Küchendrucker', 'agent') returning id", [
			eventId
		]);
	});

	afterAll(async () => {
		await app.close();
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	const auftrag = (alter: string, zustand: { gedruckt?: boolean; verfallen?: boolean } = {}, ziel = drucker) =>
		id(
			`insert into print_jobs (print_instance_id, order_id, station_id, kind, created_at, printed_at, expired_at)
			values ($1, $2, $3, 'receipt', now() - $4::interval,
				case when $5::boolean then now() end, case when $6::boolean then now() end) returning id`,
			[ziel, orderId, stationId, alter, !!zustand.gedruckt, !!zustand.verfallen]
		);

	const melden = async (queues: unknown[], token = agentToken) =>
		app.inject({ method: 'POST', url: '/print-agents/me/queues', headers: als(token), payload: { queues } });
	const leeren = () =>
		app.inject({ method: 'POST', url: `/print-instances/${drucker}/geraet-leeren`, headers: als(adminToken) });
	/** Wie die Druckerliste, nur für das Fest dieses Tests statt für das jüngste. */
	const anzeige = async () => {
		const { rows } = await pool.query(`select ${DRUCKSTAU_SPALTEN} from print_instances i where i.id = $1`, [drucker]);
		return { jobs: rows[0].geraet_jobs, leeren: leerenStand(rows[0]) };
	};

	it('löscht Wartendes und Verfallenes, aber nichts Gedrucktes, nichts Neueres und nichts Fremdes', async () => {
		const anderer = await id("insert into print_instances (event_id, name) values ($1, 'Theke') returning id", [eventId]);
		await auftrag('5 minutes');
		await auftrag('2 hours', { verfallen: true });
		const bleibt = [
			await auftrag('5 minutes', { gedruckt: true }),
			// Kam erst nach der Rückfrage dazu -- davon weiß die Person nichts.
			await auftrag('0 seconds'),
			await auftrag('5 minutes', {}, anderer)
		];

		const res = await app.inject({
			method: 'DELETE',
			url: `/print-instances/${drucker}/jobs?bis=${Date.now() - 60_000}`,
			headers: als(adminToken)
		});
		expect(res.json()).toEqual({ geloescht: 2 });
		const { rows } = await pool.query<{ id: string }>('select id from print_jobs where print_instance_id = any($1)', [
			[drucker, anderer]
		]);
		expect(rows.map((r) => r.id).sort()).toEqual(bleibt.sort());
	});

	it('verlangt Verwaltungsrecht und einen Zeitpunkt', async () => {
		const url = `/print-instances/${drucker}/jobs`;
		expect((await app.inject({ method: 'DELETE', url: `${url}?bis=${Date.now()}` })).statusCode).toBe(401);
		expect(
			(await app.inject({ method: 'DELETE', url: `${url}?bis=${Date.now()}`, headers: als(kellnerToken) })).statusCode
		).toBe(403);
		expect((await app.inject({ method: 'DELETE', url, headers: als(adminToken) })).statusCode).toBe(400);
		expect(
			(await app.inject({ method: 'POST', url: `/print-instances/${drucker}/geraet-leeren`, headers: als(kellnerToken) }))
				.statusCode
		).toBe(403);
		expect((await melden([], 'falsch')).statusCode).toBe(401);
	});

	it('gibt den Leeren-Auftrag an den Agenten und nimmt das Ergebnis an', async () => {
		expect((await melden([{ printInstanceId: drucker, jobs: 109 }])).json()).toEqual({ leeren: [] });
		expect(await anzeige()).toEqual({ jobs: 109, leeren: null });

		expect((await leeren()).statusCode).toBe(202);
		expect((await anzeige()).leeren).toEqual({ stand: 'laeuft' });

		// Kommt so lange mit, bis das Ergebnis da ist -- eine verlorene Antwort
		// darf den Auftrag nicht verschlucken.
		const erste = (await melden([{ printInstanceId: drucker, jobs: 109 }])).json().leeren;
		const zweite = (await melden([{ printInstanceId: drucker, jobs: 109 }])).json().leeren;
		expect(erste).toHaveLength(1);
		expect(zweite).toEqual(erste);

		const geleert = { auftrag: erste[0].auftrag, entfernt: 109, uebrig: 0, fehler: null };
		expect((await melden([{ printInstanceId: drucker, jobs: 0, geleert }])).json()).toEqual({ leeren: [] });
		expect(await anzeige()).toEqual({ jobs: 0, leeren: { stand: 'fertig', entfernt: 109, uebrig: 0, fehler: null } });
	});

	it('ordnet ein altes Ergebnis nicht einem neuen Auftrag zu', async () => {
		await melden([{ printInstanceId: drucker, jobs: 3 }]);
		await leeren();
		const [alt] = (await melden([{ printInstanceId: drucker, jobs: 3 }])).json().leeren;
		await leeren();
		const geleert = { auftrag: alt.auftrag, entfernt: 3, uebrig: 0, fehler: null };
		const antwort = (await melden([{ printInstanceId: drucker, jobs: 0, geleert }])).json();
		expect(antwort.leeren).toHaveLength(1);
		expect(antwort.leeren[0].auftrag).not.toBe(alt.auftrag);
	});

	it('gibt einen alten Auftrag nicht mehr heraus -- sonst träfe es am nächsten Morgen die frischen Bons', async () => {
		await melden([{ printInstanceId: drucker, jobs: 3 }]);
		await leeren();
		await pool.query("update print_instances set geraet_leeren_at = now() - interval '5 minutes' where id = $1", [drucker]);
		expect((await melden([{ printInstanceId: drucker, jobs: 3 }])).json()).toEqual({ leeren: [] });
		expect((await anzeige()).leeren).toEqual({ stand: 'keine_antwort' });
	});

	it('lehnt ab, wenn sich kein Agent meldet', async () => {
		expect((await leeren()).statusCode).toBe(409);
	});

	it('lässt einen Agenten nicht an die Drucker eines anderen Fests', async () => {
		const fremdesFest = await id("insert into events (name, created_at) values ('druckstau-fremd', '2020-01-01') returning id", []);
		try {
			const fremd = await id(
				`insert into print_instances (event_id, name, transport, geraet_leeren_id, geraet_leeren_at)
				values ($1, 'Fremd', 'agent', gen_random_uuid(), now()) returning id`,
				[fremdesFest]
			);
			expect((await melden([{ printInstanceId: fremd, jobs: 9 }])).json()).toEqual({ leeren: [] });
			const { rows } = await pool.query('select geraet_jobs from print_instances where id = $1', [fremd]);
			expect(rows[0].geraet_jobs).toBeNull();
		} finally {
			await pool.query('delete from events where id = $1', [fremdesFest]);
		}
	});
});
