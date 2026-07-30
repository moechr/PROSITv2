import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bookOrder, type IncomingOrder } from './bookOrder.js';
import { editLine, InsufficientStockError, NotEditableError } from './editLine.js';
import { LineNotFoundError } from './cancelLine.js';

describe.skipIf(!process.env.DATABASE_URL)('editLine', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let tableId: string;
	/** Station mit langer Freigabeverzögerung, damit Testzeilen sicher noch im Änderungsfenster sind. */
	let openStationId: string;
	/** Station mit release_delay_seconds = 0 -> sofort freigegeben, für den "nicht mehr änderbar"-Fall. */
	let releasedStationId: string;

	async function createProductWithStock(stock: number | null, stationId: string): Promise<string> {
		const { rows } = await pool.query<{ id: string }>(
			'insert into products (event_id, name, price, stock) values ($1, $2, $3, $4) returning id',
			[eventId, 'Testprodukt', 5, stock]
		);
		await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [
			rows[0].id,
			stationId
		]);
		return rows[0].id;
	}

	async function bookedLine(productId: string, qty: number): Promise<string> {
		const order: IncomingOrder = {
			id: randomUUID(),
			tableId,
			lines: [{ id: randomUUID(), productId, name: 'x', price: 1, qty }]
		};
		const client = await pool.connect();
		try {
			await client.query('begin');
			const [result] = await bookOrder(client, order);
			await client.query('commit');
			return result.lineId;
		} finally {
			client.release();
		}
	}

	beforeAll(async () => {
		eventId = (
			await pool.query<{ id: string }>("insert into events (name) values ('edit-test') returning id")
		).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [
				eventId,
				'Testraum'
			])
		).rows[0].id;
		tableId = (
			await pool.query<{ id: string }>(
				'insert into tables (event_id, room_id, label) values ($1, $2, $3) returning id',
				[eventId, roomId, 'T1']
			)
		).rows[0].id;
		openStationId = (
			await pool.query<{ id: string }>(
				'insert into stations (event_id, name, release_delay_seconds) values ($1, $2, 3600) returning id',
				[eventId, 'Offene Station']
			)
		).rows[0].id;
		releasedStationId = (
			await pool.query<{ id: string }>(
				'insert into stations (event_id, name, release_delay_seconds) values ($1, $2, 0) returning id',
				[eventId, 'Freigegebene Station']
			)
		).rows[0].id;
	});

	afterAll(async () => {
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	it('erhöht die Menge und dekrementiert den zusätzlichen Bestand atomar', async () => {
		const productId = await createProductWithStock(5, openStationId);
		const lineId = await bookedLine(productId, 2);

		const client = await pool.connect();
		try {
			await client.query('begin');
			await editLine(client, lineId, { qty: 5, note: null, priceOverride: null });
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ stock: number; qty: number }>(
			'select p.stock, ol.qty from products p join order_lines ol on ol.product_id = p.id where ol.id = $1',
			[lineId]
		);
		expect(rows[0].stock).toBe(0); // 5 - 5
		expect(rows[0].qty).toBe(5);
	});

	it('verringert die Menge und bucht die Differenz zurück', async () => {
		const productId = await createProductWithStock(5, openStationId);
		const lineId = await bookedLine(productId, 3);

		const client = await pool.connect();
		try {
			await client.query('begin');
			await editLine(client, lineId, { qty: 1, note: null, priceOverride: null });
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ stock: number; qty: number }>(
			'select p.stock, ol.qty from products p join order_lines ol on ol.product_id = p.id where ol.id = $1',
			[lineId]
		);
		expect(rows[0].stock).toBe(4); // 5 - 3 gebucht, + 2 zurück
		expect(rows[0].qty).toBe(1);
	});

	it('lehnt eine Mengenerhöhung ab, wenn nicht genug Bestand da ist, ohne etwas zu verändern', async () => {
		const productId = await createProductWithStock(3, openStationId);
		const lineId = await bookedLine(productId, 2); // Bestand jetzt 1

		const client = await pool.connect();
		try {
			await client.query('begin');
			await expect(editLine(client, lineId, { qty: 10, note: null, priceOverride: null })).rejects.toThrow(
				InsufficientStockError
			);
		} finally {
			await client.query('rollback');
			client.release();
		}

		const { rows } = await pool.query<{ stock: number; qty: number }>(
			'select p.stock, ol.qty from products p join order_lines ol on ol.product_id = p.id where ol.id = $1',
			[lineId]
		);
		expect(rows[0].stock).toBe(1);
		expect(rows[0].qty).toBe(2);
	});

	it('übernimmt Sonderwunsch und Preis-Override ohne Mengenänderung, ohne den Bestand anzurühren', async () => {
		const productId = await createProductWithStock(5, openStationId);
		const lineId = await bookedLine(productId, 2);

		const client = await pool.connect();
		try {
			await client.query('begin');
			await editLine(client, lineId, { qty: 2, note: 'ohne Zwiebeln', priceOverride: 3.5 });
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{
			stock: number;
			note: string | null;
			price_override: string | null;
			unit_price: string;
		}>(
			'select p.stock, ol.note, ol.price_override, ol.unit_price from products p join order_lines ol on ol.product_id = p.id where ol.id = $1',
			[lineId]
		);
		expect(rows[0].stock).toBe(3); // unverändert bis auf die ursprüngliche Buchung
		expect(rows[0].note).toBe('ohne Zwiebeln');
		expect(Number(rows[0].price_override)).toBe(3.5);
		expect(Number(rows[0].unit_price)).toBe(3.5);
	});

	it('lehnt das Bearbeiten einer bereits freigegebenen (an der Station sichtbaren) Position ab', async () => {
		const productId = await createProductWithStock(5, releasedStationId);
		const lineId = await bookedLine(productId, 1);

		const client = await pool.connect();
		try {
			await client.query('begin');
			await expect(editLine(client, lineId, { qty: 2, note: null, priceOverride: null })).rejects.toThrow(
				NotEditableError
			);
		} finally {
			await client.query('rollback');
			client.release();
		}
	});

	it('lehnt das Bearbeiten einer schon gestarteten Position ab, auch wenn sie noch nicht freigegeben ist', async () => {
		const productId = await createProductWithStock(5, openStationId);
		const lineId = await bookedLine(productId, 1);
		await pool.query("update order_lines set status = 'in_arbeit' where id = $1", [lineId]);

		const client = await pool.connect();
		try {
			await client.query('begin');
			await expect(editLine(client, lineId, { qty: 2, note: null, priceOverride: null })).rejects.toThrow(
				NotEditableError
			);
		} finally {
			await client.query('rollback');
			client.release();
		}
	});

	it('wirft für eine unbekannte Position', async () => {
		const client = await pool.connect();
		try {
			await client.query('begin');
			await expect(editLine(client, randomUUID(), { qty: 1, note: null, priceOverride: null })).rejects.toThrow(
				LineNotFoundError
			);
		} finally {
			await client.query('rollback');
			client.release();
		}
	});
});
