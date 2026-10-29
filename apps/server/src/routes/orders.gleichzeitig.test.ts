import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';

/**
 * Zwei Fehler, die erst der Lasttest (apps/server/load/, 2026-10-29) unter 30
 * gleichzeitigen Bedienungen gezeigt hat und die einzeln nie auffallen:
 *
 * - POST /orders holte sich nach dem Commit eine ZWEITE Verbindung, während
 *   es die erste noch hielt. Genug gleichzeitige Bestellungen halten alle
 *   Verbindungen und warten jede auf eine weitere -- der Server stand.
 * - Positionen sperrten ihren Bestand in Tipp-Reihenfolge. Zwei Bestellungen
 *   mit denselben Produkten in anderer Reihenfolge warteten über Kreuz
 *   aufeinander ("deadlock detected").
 */
describe.skipIf(!process.env.DATABASE_URL)('Viele Bestellungen gleichzeitig', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let app: Awaited<ReturnType<typeof buildApp>>;
	let eventId: string;
	let tableId: string;
	let token: string;
	const produkte: string[] = [];

	beforeAll(async () => {
		app = await buildApp();
		await app.ready();
		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('gleichzeitig-test') returning id")).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [eventId, 'Testraum'])
		).rows[0].id;
		tableId = (
			await pool.query<{ id: string }>('insert into tables (event_id, room_id, table_number) values ($1, $2, 1) returning id', [
				eventId,
				roomId
			])
		).rows[0].id;
		for (const name of ['Bier', 'Pizza', 'Wasser', 'Pommes']) {
			produkte.push(
				(
					await pool.query<{ id: string }>(
						'insert into products (event_id, name, price, stock) values ($1, $2, 5, 100000) returning id',
						[eventId, name]
					)
				).rows[0].id
			);
		}
		const staffId = (
			await pool.query<{ id: string }>(
				"insert into staff (event_id, name, role, allowed_views) values ($1, 'Gleichzeitig', 'kellner', array['bedienung']) returning id",
				[eventId]
			)
		).rows[0].id;
		const login = await app.inject({ method: 'POST', url: '/login', payload: { staffId } });
		token = login.json().token;
	});

	afterAll(async () => {
		await pool.query('delete from orders where event_id = $1', [eventId]);
		await pool.query('delete from events where id = $1', [eventId]);
		await app.close();
		await pool.end();
	});

	function bestellen(produktIds: string[]) {
		return app.inject({
			method: 'POST',
			url: '/orders',
			headers: { authorization: `Bearer ${token}` },
			payload: {
				id: randomUUID(),
				tableId,
				lines: produktIds.map((productId) => ({ id: randomUUID(), productId, name: 'x', price: 5, qty: 1 }))
			}
		});
	}

	it('legt den Server nicht still, wenn mehr Bestellungen kommen als der Pool Verbindungen hat', async () => {
		const antworten = await Promise.all(Array.from({ length: 30 }, () => bestellen([produkte[0]])));
		expect(antworten.map((a) => a.statusCode)).toEqual(Array(30).fill(201));
	}, 30_000);

	it('bucht dieselben Produkte in verschiedener Reihenfolge ohne Deadlock', async () => {
		const reihenfolgen = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? produkte : [...produkte].reverse()));
		const antworten = await Promise.all(reihenfolgen.map((r) => bestellen(r)));
		expect(antworten.map((a) => a.statusCode)).toEqual(Array(40).fill(201));
		const { rows } = await pool.query<{ stock: number }>('select stock from products where id = $1', [produkte[1]]);
		expect(rows[0].stock).toBe(100000 - 40);
	}, 30_000);
});
