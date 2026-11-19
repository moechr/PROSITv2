import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bookOrder, type IncomingOrder } from './bookOrder.js';
import { cancelLine } from './cancelLine.js';
import {
	getTableBill,
	getTableOverview,
	InvalidSelectionError,
	PaymentIdConflictError,
	payTableLines,
	TableNotFoundError
} from './payTable.js';

describe.skipIf(!process.env.DATABASE_URL)('payTable', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let stationId: string;

	/** Jeder Aufruf braucht eine eigene, im Event eindeutige Tischnummer (unique(event_id, table_number)). */
	let nextTableNumber = 1;
	async function createTable(): Promise<string> {
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [
				eventId,
				'Testraum'
			])
		).rows[0].id;
		return (
			await pool.query<{ id: string }>(
				'insert into tables (event_id, room_id, table_number) values ($1, $2, $3) returning id',
				[eventId, roomId, nextTableNumber++]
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

	/**
	 * Bucht `qty` Einheiten und gibt ALLE dabei entstandenen order_lines-IDs
	 * zurück -- seit bookOrder.ts jede Einheit als eigene Zeile mit qty=1
	 * anlegt (2026-08-04), reicht eine einzelne lineId nicht mehr, um "die
	 * ganze bestellte Menge" anzusprechen.
	 */
	async function orderUnits(tableId: string, productId: string, qty: number, price: number): Promise<string[]> {
		const incoming: IncomingOrder = {
			id: randomUUID(),
			tableId,
			lines: [{ id: randomUUID(), productId, name: 'x', price, qty }]
		};
		const client = await pool.connect();
		try {
			await client.query('begin');
			await bookOrder(client, incoming);
			await client.query('commit');
		} finally {
			client.release();
		}
		const { rows } = await pool.query<{ id: string }>('select id from order_lines where order_id = $1 order by id', [
			incoming.id
		]);
		return rows.map((r) => r.id);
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
		await orderUnits(tableId, productA, 2, 3.5); // 2 Zeilen à 3.50 = 7.00
		await orderUnits(tableId, productB, 3, 2); // 3 Zeilen à 2.00 = 6.00

		const client = await pool.connect();
		try {
			const bill = await getTableBill(client, tableId);
			expect(bill.lines).toHaveLength(5); // 2 + 3 echte Pro-Einheit-Zeilen
			expect(bill.total).toBe(13);
			expect(bill.lines.every((l) => l.openQty === 1)).toBe(true);
		} finally {
			client.release();
		}
	});

	it('klammert stornierte und bereits bezahlte Positionen aus', async () => {
		const tableId = await createTable();
		const productId = await createProduct(4);
		const [cancelledLineId] = await orderUnits(tableId, productId, 1, 4);
		await orderUnits(tableId, productId, 2, 4); // bleibt offen, 2 Zeilen à 4.00 = 8.00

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
			expect(bill.lines).toHaveLength(2);
			expect(bill.total).toBe(8);
		} finally {
			client.release();
		}
	});

	it('kassiert eine Mehrfach-Auswahl (mehrere Zeilen desselben Artikels) inkl. Trinkgeld auf einmal', async () => {
		const tableId = await createTable();
		const productId = await createProduct(5);
		const lineIds = await orderUnits(tableId, productId, 2, 5); // 2 Zeilen à 5.00 = 10.00

		const client = await pool.connect();
		try {
			await client.query('begin');
			const result = await payTableLines(
				client,
				tableId,
				lineIds.map((lineId) => ({ lineId, qty: 1 })),
				1.5,
				'Christoph'
			);
			await client.query('commit');
			expect(result.amount).toBe(10);
			expect(result.tipAmount).toBe(1.5);
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ paid_qty: number; qty: number; paid_at: string | null }>(
			'select paid_qty, qty, paid_at from order_lines where id = any($1::uuid[])',
			[lineIds]
		);
		expect(rows.every((r) => r.paid_qty === 1 && r.paid_at !== null)).toBe(true);

		const { rows: paymentRows } = await pool.query<{ amount: string; tip_amount: string; waiter_name: string }>(
			'select amount, tip_amount, waiter_name from payments where table_id = $1',
			[tableId]
		);
		expect(paymentRows).toHaveLength(1);
		expect(Number(paymentRows[0].amount)).toBe(10);
		expect(Number(paymentRows[0].tip_amount)).toBe(1.5);
		expect(paymentRows[0].waiter_name).toBe('Christoph');

		// Zweiter Kassiervorgang mit derselben Zeile (voll bezahlt): nicht mehr genug offene Menge -> Ablehnung.
		const client2 = await pool.connect();
		try {
			await client2.query('begin');
			await expect(
				payTableLines(client2, tableId, [{ lineId: lineIds[0], qty: 1 }], 0, null)
			).rejects.toThrow(InvalidSelectionError);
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

	it('erlaubt Teilbeträge: nur einen Teil der Zeilen eines Artikels in einem Vorgang kassieren, Rest bleibt offen', async () => {
		const tableId = await createTable();
		const productId = await createProduct(2.5);
		const lineIds = await orderUnits(tableId, productId, 4, 2.5); // 4 Zeilen à 2.50 = 10.00 gesamt

		const client = await pool.connect();
		try {
			await client.query('begin');
			const result = await payTableLines(client, tableId, [{ lineId: lineIds[0], qty: 1 }], 0, null); // nur 1 von 4 Zeilen
			await client.query('commit');
			expect(result.amount).toBe(2.5);
		} finally {
			client.release();
		}

		const verifyClient = await pool.connect();
		try {
			const bill = await getTableBill(verifyClient, tableId);
			expect(bill.lines).toHaveLength(3);
			expect(bill.lines.every((l) => l.openQty === 1)).toBe(true);
			expect(bill.total).toBe(7.5);
		} finally {
			verifyClient.release();
		}

		const { rows } = await pool.query<{ paid_at: string | null }>(
			'select paid_at from order_lines where id = $1',
			[lineIds[0]]
		);
		expect(rows[0].paid_at).not.toBeNull(); // diese eine Zeile ist voll bezahlt (qty=1)
	});

	/**
	 * Die verlorene Antwort (Code-Review 2026-10-29): Die erste Anfrage kam
	 * an, nur die Antwort nicht -- die Bedienung tippt erneut. Bei einer
	 * Teilzahlung (Rest noch offen) wurde bisher still ein zweites Mal kassiert.
	 */
	it('bucht dieselbe Zahlungs-ID nur einmal -- die Wiederholung liefert das erste Ergebnis', async () => {
		const tableId = await createTable();
		const productId = await createProduct(3);
		const lineIds = await orderUnits(tableId, productId, 3, 3);
		const paymentId = randomUUID();

		async function zahlen(tip: number) {
			const client = await pool.connect();
			try {
				await client.query('begin');
				const result = await payTableLines(client, tableId, [{ lineId: lineIds[0], qty: 1 }], tip, 'Anna', paymentId);
				await client.query('commit');
				return result;
			} finally {
				client.release();
			}
		}

		const erste = await zahlen(1);
		expect(erste).toEqual({ amount: 3, tipAmount: 1 });
		const zweite = await zahlen(1);
		expect(zweite).toEqual({ amount: 3, tipAmount: 1, wiederholt: true });

		const { rows } = await pool.query<{ anzahl: string }>('select count(*) as anzahl from payments where table_id = $1', [tableId]);
		expect(Number(rows[0].anzahl)).toBe(1);
		const verifyClient = await pool.connect();
		try {
			expect((await getTableBill(verifyClient, tableId)).total).toBe(6);
		} finally {
			verifyClient.release();
		}
	});

	it('zwei gleichzeitige Anfragen mit derselben Zahlungs-ID buchen ebenfalls nur einmal', async () => {
		const tableId = await createTable();
		const productId = await createProduct(2);
		const lineIds = await orderUnits(tableId, productId, 3, 2);
		const paymentId = randomUUID();

		const zahlen = async () => {
			const client = await pool.connect();
			try {
				await client.query('begin');
				const result = await payTableLines(client, tableId, [{ lineId: lineIds[0], qty: 1 }], 0, null, paymentId);
				await client.query('commit');
				return result;
			} catch (err) {
				await client.query('rollback');
				throw err;
			} finally {
				client.release();
			}
		};
		const ergebnisse = await Promise.all([zahlen(), zahlen()]);
		expect(ergebnisse.filter((e) => e.wiederholt)).toHaveLength(1);
		const { rows } = await pool.query<{ anzahl: string }>('select count(*) as anzahl from payments where table_id = $1', [tableId]);
		expect(Number(rows[0].anzahl)).toBe(1);
	});

	it('lehnt eine Zahlungs-ID ab, die schon zu einem anderen Tisch gehört', async () => {
		const tableA = await createTable();
		const tableB = await createTable();
		const productId = await createProduct(2);
		const [lineA] = await orderUnits(tableA, productId, 1, 2);
		const [lineB] = await orderUnits(tableB, productId, 1, 2);
		const paymentId = randomUUID();

		const client = await pool.connect();
		try {
			await client.query('begin');
			await payTableLines(client, tableA, [{ lineId: lineA, qty: 1 }], 0, null, paymentId);
			await client.query('commit');
			await client.query('begin');
			await expect(payTableLines(client, tableB, [{ lineId: lineB, qty: 1 }], 0, null, paymentId)).rejects.toThrow(
				PaymentIdConflictError
			);
			await client.query('rollback');
		} finally {
			client.release();
		}
	});

	it('lehnt eine Auswahl ab, die zu einem anderen Tisch gehört, ohne etwas zu ändern', async () => {
		const tableA = await createTable();
		const tableB = await createTable();
		const productId = await createProduct(3);
		const [lineId] = await orderUnits(tableA, productId, 1, 3);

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
		await orderUnits(tableId, productId, 2, 6); // 2 Zeilen à 6.00 = 12.00, noch offen
		const [lineB] = await orderUnits(tableId, productId, 1, 6); // 1 Zeile, wird gleich als Sofortabrechnung bezahlt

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
			// Nur die ersten beiden Zeilen sind noch unbezahlt -> 12.00, nicht 18.00.
			expect(overview[tableId].openTotal).toBe(12);
			// Alle drei Zeilen sind unabhängig vom Bezahlstatus noch 'offen' (in Bearbeitung) -> 3.
			expect(overview[tableId].activeCount).toBe(3);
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
