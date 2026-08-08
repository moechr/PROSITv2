import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bookOrder, type IncomingOrder } from './bookOrder.js';
import { AlreadyServedError, cancelLine, LineNotFoundError } from './cancelLine.js';

describe.skipIf(!process.env.DATABASE_URL)('cancelLine', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let tableId: string;

	async function createProductWithStock(stock: number | null): Promise<string> {
		const { rows } = await pool.query<{ id: string }>(
			'insert into products (event_id, name, price, stock) values ($1, $2, $3, $4) returning id',
			[eventId, 'Testprodukt', 5, stock]
		);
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
			await pool.query<{ id: string }>("insert into events (name) values ('cancel-test') returning id")
		).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [
				eventId,
				'Testraum'
			])
		).rows[0].id;
		tableId = (
			await pool.query<{ id: string }>(
				'insert into tables (event_id, room_id, table_number) values ($1, $2, $3) returning id',
				[eventId, roomId, 1]
			)
		).rows[0].id;
	});

	afterAll(async () => {
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	it('gibt den Bestand einer gebuchten Position beim Stornieren zurück', async () => {
		const productId = await createProductWithStock(5);
		const lineId = await bookedLine(productId, 1);

		const client = await pool.connect();
		try {
			await client.query('begin');
			await cancelLine(client, lineId);
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ stock: number; status: string }>(
			'select p.stock, ol.status from products p join order_lines ol on ol.product_id = p.id where ol.id = $1',
			[lineId]
		);
		expect(rows[0].stock).toBe(5); // 5 - 1 gebucht, + 1 zurückgebucht
		expect(rows[0].status).toBe('storniert');
	});

	it('storniert bei mehreren bestellten Einheiten nur die eine betroffene Zeile, Geschwister-Einheiten bleiben unangetastet', async () => {
		// Seit der Aufteilung in echte Pro-Einheit-Zeilen (bookOrder.ts) erzeugt
		// eine Warenkorb-Zeile mit qty=3 drei eigenständige order_lines-Zeilen
		// mit je qty=1 -- cancelLine bekommt nur die ERSTE (die ID der
		// ursprünglichen Warenkorb-Zeile) und darf nur diese eine stornieren.
		const productId = await createProductWithStock(5);
		const lineId = await bookedLine(productId, 3);

		const client = await pool.connect();
		try {
			await client.query('begin');
			await cancelLine(client, lineId);
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ stock: number }>('select stock from products where id = $1', [productId]);
		expect(rows[0].stock).toBe(3); // 5 - 3 gebucht, + 1 durch das eine Storno zurück

		const siblings = await pool.query<{ status: string }>(
			'select status from order_lines where product_id = $1 order by status',
			[productId]
		);
		expect(siblings.rows).toHaveLength(3);
		expect(siblings.rows.filter((r) => r.status === 'offen')).toHaveLength(2);
		expect(siblings.rows.filter((r) => r.status === 'storniert')).toHaveLength(1);
	});

	it('bucht bei einer ausverkauften Position nichts zurück (es wurde nie dekrementiert)', async () => {
		const productId = await createProductWithStock(0);
		const lineId = await bookedLine(productId, 1); // wird 'ausverkauft'

		const client = await pool.connect();
		try {
			await client.query('begin');
			await cancelLine(client, lineId);
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ stock: number }>('select stock from products where id = $1', [productId]);
		expect(rows[0].stock).toBe(0);
	});

	it('ist idempotent: ein zweites Stornieren derselben Position bucht nicht doppelt zurück', async () => {
		const productId = await createProductWithStock(5);
		const lineId = await bookedLine(productId, 1);

		const client = await pool.connect();
		try {
			await client.query('begin');
			await cancelLine(client, lineId);
			await cancelLine(client, lineId);
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ stock: number }>('select stock from products where id = $1', [productId]);
		expect(rows[0].stock).toBe(5); // nicht 6
	});

	it('lehnt das Stornieren einer bereits servierten Position ab', async () => {
		const productId = await createProductWithStock(5);
		const lineId = await bookedLine(productId, 1);
		await pool.query("update order_lines set status = 'serviert' where id = $1", [lineId]);

		const client = await pool.connect();
		try {
			await client.query('begin');
			await expect(cancelLine(client, lineId)).rejects.toThrow(AlreadyServedError);
		} finally {
			await client.query('rollback');
			client.release();
		}
	});

	it('wirft für eine unbekannte Position', async () => {
		const client = await pool.connect();
		try {
			await client.query('begin');
			await expect(cancelLine(client, randomUUID())).rejects.toThrow(LineNotFoundError);
		} finally {
			await client.query('rollback');
			client.release();
		}
	});
});
