import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bookOrder, type IncomingOrder } from './bookOrder.js';
import { cancelLine } from './cancelLine.js';
import { getTableBill, getTableOverview, InvalidSelectionError, payTableLines, TableNotFoundError } from './payTable.js';

describe.skipIf(!process.env.DATABASE_URL)('payTable', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let stationId: string;

	async function createTable(): Promise<string> {
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [
				eventId,
				'Testraum'
			])
		).rows[0].id;
		return (
			await pool.query<{ id: string }>(
				'insert into tables (event_id, room_id, label) values ($1, $2, $3) returning id',
				[eventId, roomId, `T-${randomUUID().slice(0, 8)}`]
			)
		).rows[0].id;
	}

	async function createProduct(price: number): Promise<string> {
		const { rows } = await pool.query<{ id: string }>(
			'insert into products (event_id, name, price, stock) values ($1, $2, $3, null) returning id',
			[eventId, 'Testprodukt', price]
		);
		await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [rows[0].id, stationId]);
		return rows[0].id;
	}

	async function order(tableId: string, productId: string, qty: number, price: number): Promise<string> {
		const incoming: IncomingOrder = {
			id: randomUUID(),
			tableId,
			lines: [{ id: randomUUID(), productId, name: 'x', price, qty }]
		};
		const client = await pool.connect();
		try {
			await client.query('begin');
			const [result] = await bookOrder(client, incoming);
			await client.query('commit');
			return result.lineId;
		} finally {
			client.release();
		}
	}

	beforeAll(async () => {
		eventId = (
			await pool.query<{ id: string }>("insert into events (name) values ('pay-test') returning id")
		).rows[0].id;
		stationId = (
			await pool.query<{ id: string }>(
				'insert into stations (event_id, name, release_delay_seconds) values ($1, $2, 0) returning id',
				[eventId, 'Teststation']
			)
		).rows[0].id;
	});

	afterAll(async () => {
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	it('summiert nur offene, unbezahlte Positionen', async () => {
		const tableId = await createTable();
		const productA = await createProduct(3.5);
		const productB = await createProduct(2);
		await order(tableId, productA, 2, 3.5); // 7.00
		await order(tableId, productB, 3, 2); // 6.00

		const client = await pool.connect();
		try {
			const bill = await getTableBill(client, tableId);
			expect(bill.lines).toHaveLength(2);
			expect(bill.total).toBe(13);
			expect(bill.lines.every((l) => l.openQty > 0)).toBe(true);
		} finally {
			client.release();
		}
	});

	it('klammert stornierte und bereits bezahlte Positionen aus', async () => {
		const tableId = await createTable();
		const productId = await createProduct(4);
		const cancelledLineId = await order(tableId, productId, 1, 4);
		await order(tableId, productId, 2, 4); // bleibt offen, 8.00

		const cancelClient = await pool.connect();
		try {
			await cancelClient.query('begin');
			await cancelLine(cancelClient, cancelledLineId);
			await cancelClient.query('commit');
		} finally {
			cancelClient.release();
		}

		const client = await pool.connect();
		try {
			const bill = await getTableBill(client, tableId);
			expect(bill.lines).toHaveLength(1);
			expect(bill.total).toBe(8);
		} finally {
			client.release();
		}
	});

	it('kassiert die volle Auswahl inkl. Trinkgeld und schließt die Zeile vollständig ab', async () => {
		const tableId = await createTable();
		const productId = await createProduct(5);
		const lineId = await order(tableId, productId, 2, 5); // 10.00

		const client = await pool.connect();
		try {
			await client.query('begin');
			const result = await payTableLines(client, tableId, [{ lineId, qty: 2 }], 1.5, 'Manuel');
			await client.query('commit');
			expect(result.amount).toBe(10);
			expect(result.tipAmount).toBe(1.5);
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ paid_qty: number; qty: number; paid_at: string | null }>(
			'select paid_qty, qty, paid_at from order_lines where id = $1',
			[lineId]
		);
		expect(rows[0].paid_qty).toBe(2);
		expect(rows[0].paid_at).not.toBeNull();

		const { rows: paymentRows } = await pool.query<{ amount: string; tip_amount: string; waiter_name: string }>(
			'select amount, tip_amount, waiter_name from payments where table_id = $1',
			[tableId]
		);
		expect(paymentRows).toHaveLength(1);
		expect(Number(paymentRows[0].amount)).toBe(10);
		expect(Number(paymentRows[0].tip_amount)).toBe(1.5);
		expect(paymentRows[0].waiter_name).toBe('Manuel');

		// Zweiter Kassiervorgang mit derselben Zeile (voll bezahlt): nicht mehr genug offene Menge -> Ablehnung.
		const client2 = await pool.connect();
		try {
			await client2.query('begin');
			await expect(payTableLines(client2, tableId, [{ lineId, qty: 1 }], 0, null)).rejects.toThrow(
				InvalidSelectionError
			);
		} finally {
			await client2.query('rollback');
			client2.release();
		}

		const verifyClient = await pool.connect();
		try {
			const finalBill = await getTableBill(verifyClient, tableId);
			expect(finalBill.lines).toHaveLength(0);
		} finally {
			verifyClient.release();
		}
	});

	it('erlaubt Teilbeträge: nur ein Teil einer Zeile in einem Vorgang kassieren, Rest bleibt offen', async () => {
		const tableId = await createTable();
		const productId = await createProduct(2.5);
		const lineId = await order(tableId, productId, 4, 2.5); // 10.00 gesamt

		const client = await pool.connect();
		try {
			await client.query('begin');
			const result = await payTableLines(client, tableId, [{ lineId, qty: 1 }], 0, null); // nur 1 von 4
			await client.query('commit');
			expect(result.amount).toBe(2.5);
		} finally {
			client.release();
		}

		const verifyClient = await pool.connect();
		try {
			const bill = await getTableBill(verifyClient, tableId);
			expect(bill.lines).toHaveLength(1);
			expect(bill.lines[0].openQty).toBe(3);
			expect(bill.total).toBe(7.5);
		} finally {
			verifyClient.release();
		}

		const { rows } = await pool.query<{ paid_at: string | null }>('select paid_at from order_lines where id = $1', [
			lineId
		]);
		// Noch nicht vollständig bezahlt -> kein Abschlusszeitpunkt.
		expect(rows[0].paid_at).toBeNull();
	});

	it('lehnt eine Auswahl ab, die zu einem anderen Tisch gehört, ohne etwas zu ändern', async () => {
		const tableA = await createTable();
		const tableB = await createTable();
		const productId = await createProduct(3);
		const lineId = await order(tableA, productId, 1, 3);

		const client = await pool.connect();
		try {
			await client.query('begin');
			await expect(payTableLines(client, tableB, [{ lineId, qty: 1 }], 0, null)).rejects.toThrow(
				InvalidSelectionError
			);
		} finally {
			await client.query('rollback');
			client.release();
		}

		const { rows } = await pool.query<{ paid_qty: number }>('select paid_qty from order_lines where id = $1', [
			lineId
		]);
		expect(rows[0].paid_qty).toBe(0);
	});

	it('bündelt offenen Betrag und Anzahl noch aktiver Positionen je Tisch für die Tischübersicht', async () => {
		const tableId = await createTable();
		const productId = await createProduct(6);
		await order(tableId, productId, 2, 6); // 12.00, noch offen
		const lineB = await order(tableId, productId, 1, 6); // 6.00, wird gleich als Sofortabrechnung bezahlt

		const payClient = await pool.connect();
		try {
			await payClient.query('begin');
			await payTableLines(payClient, tableId, [{ lineId: lineB, qty: 1 }], 0, null);
			await payClient.query('commit');
		} finally {
			payClient.release();
		}

		const client = await pool.connect();
		try {
			const overview = await getTableOverview(client);
			// Nur lineA ist noch unbezahlt -> 12.00, nicht 18.00.
			expect(overview[tableId].openTotal).toBe(12);
			// Beide Zeilen sind unabhängig vom Bezahlstatus noch 'offen' (in Bearbeitung) -> 2.
			expect(overview[tableId].activeCount).toBe(2);
		} finally {
			client.release();
		}
	});

	it('wirft für einen unbekannten Tisch', async () => {
		const client = await pool.connect();
		try {
			await expect(getTableBill(client, randomUUID())).rejects.toThrow(TableNotFoundError);
		} finally {
			client.release();
		}
	});
});
