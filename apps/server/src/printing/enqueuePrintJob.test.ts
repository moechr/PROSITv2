import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enqueuePrintJob } from './enqueuePrintJob.js';

/**
 * Deckt ab, wann beim Fertigmarkieren ein Bon entsteht -- und wann bewusst
 * keiner (hands-on geklärt, 2026-08-11).
 *
 * Der Bon ist hier ein Laufzettel: die Bestellung kommt digital herein, wird
 * bearbeitet, und am Ende kommt der Zettel heraus, mit dem der Helfer sie an
 * den richtigen Tisch trägt. Eine Ausgabestelle kann stattdessen rein
 * digital arbeiten (`prints_bon = false`, Migration 0023) -- dann darf gar
 * kein Druckauftrag entstehen, auch wenn ein Drucker zugewiesen ist.
 */
describe.skipIf(!process.env.DATABASE_URL)('enqueuePrintJob', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let printInstanceId: string;
	let orderId: string;

	beforeAll(async () => {
		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('bon-test') returning id")).rows[0].id;
		printInstanceId = (
			await pool.query<{ id: string }>('insert into print_instances (event_id, name) values ($1, $2) returning id', [
				eventId,
				'Testdrucker'
			])
		).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [eventId, 'Raum'])
		).rows[0].id;
		const tableId = (
			await pool.query<{ id: string }>(
				'insert into tables (event_id, room_id, table_number) values ($1, $2, 1) returning id',
				[eventId, roomId]
			)
		).rows[0].id;
		// `orders.id` hat keinen Default -- sie kommt bewusst vom Client
		// (Idempotenz, siehe bookOrder.ts).
		orderId = randomUUID();
		await pool.query('insert into orders (id, event_id, table_id) values ($1, $2, $3)', [orderId, eventId, tableId]);
	});

	afterAll(async () => {
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	/** Produkt samt eigener Ausgabestelle -- jeder Test bekommt seine eigene, kein geteilter Zustand. */
	async function setup(printsBon: boolean, withPrinter = true): Promise<string> {
		const stationId = (
			await pool.query<{ id: string }>(
				'insert into stations (event_id, name, prints_bon, print_instance_id) values ($1, $2, $3, $4) returning id',
				[eventId, `Station-${randomUUID().slice(0, 8)}`, printsBon, withPrinter ? printInstanceId : null]
			)
		).rows[0].id;
		const productId = (
			await pool.query<{ id: string }>('insert into products (event_id, name, price) values ($1, $2, 1) returning id', [
				eventId,
				`Produkt-${randomUUID().slice(0, 8)}`
			])
		).rows[0].id;
		await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [productId, stationId]);
		return productId;
	}

	async function enqueueAndCount(productId: string): Promise<number> {
		// Auch `order_lines.id` kommt vom Client (Warenkorb-Position).
		const lineId = randomUUID();
		await pool.query(
			`insert into order_lines (id, order_id, product_id, product_name, unit_price, qty, result)
			 values ($1, $2, $3, 'x', 1, 1, 'gebucht')`,
			[lineId, orderId, productId]
		);

		const client = await pool.connect();
		try {
			await client.query('begin');
			await enqueuePrintJob(client, lineId, productId);
			await client.query('commit');
		} finally {
			client.release();
		}
		const { rows } = await pool.query<{ count: string }>('select count(*) from print_jobs where order_line_id = $1', [lineId]);
		return Number(rows[0].count);
	}

	it('reiht den Laufzettel ein, wenn die Ausgabestelle drucken soll', async () => {
		expect(await enqueueAndCount(await setup(true))).toBe(1);
	});

	it('reiht NICHTS ein, wenn die Ausgabestelle rein digital arbeitet -- auch mit zugewiesenem Drucker', async () => {
		// Der springende Punkt: der Drucker ist da, es soll trotzdem kein
		// Papier kommen. "Rein digital" ist eine Entscheidung, kein Mangel.
		expect(await enqueueAndCount(await setup(false))).toBe(0);
	});

	it('reiht nichts ein, wenn kein Drucker zugewiesen ist -- ohne den Abschluss zu verhindern', async () => {
		expect(await enqueueAndCount(await setup(true, false))).toBe(0);
	});
});
