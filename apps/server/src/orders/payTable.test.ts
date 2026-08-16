import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bookOrder, type IncomingOrder } from './bookOrder.js';
import { cancelLine } from './cancelLine.js';
import {
	fetchLastPayments,
	getTableBill,
	getTableOverview,
	InvalidSelectionError,
	PaymentNotFoundError,
	payTableLines,
	TableNotFoundError,
	undoPayment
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
				'Manuel'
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
		expect(paymentRows[0].waiter_name).toBe('Manuel');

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

	describe('undoPayment', () => {
		// Hands-on gewünscht, 2026-08-16: "wenn abkassiert sollte es die
		// möglichkeit geben, das rückgängig zu machen".

		it('nimmt paid_qty zurück und öffnet die Position wieder', async () => {
			const tableId = await createTable();
			const productId = await createProduct(4);
			const [lineId] = await orderUnits(tableId, productId, 1, 4);

			const payClient = await pool.connect();
			let paymentId: string;
			try {
				await payClient.query('begin');
				const result = await payTableLines(payClient, tableId, [{ lineId, qty: 1 }], 0.5, 'Manuel');
				await payClient.query('commit');
				expect(result.amount).toBe(4);
				const { rows } = await pool.query<{ id: string }>(
					'select id from payments where table_id = $1 order by paid_at desc limit 1',
					[tableId]
				);
				paymentId = rows[0].id;
			} finally {
				payClient.release();
			}

			// Vorher: bezahlt.
			const vorher = await pool.query<{ paid_qty: number; paid_at: Date | null }>(
				'select paid_qty, paid_at from order_lines where id = $1',
				[lineId]
			);
			expect(vorher.rows[0].paid_qty).toBe(1);
			expect(vorher.rows[0].paid_at).not.toBeNull();

			const undoClient = await pool.connect();
			try {
				await undoClient.query('begin');
				const result = await undoPayment(undoClient, paymentId);
				await undoClient.query('commit');
				expect(result).toEqual({ tableId, amount: 4 });
			} finally {
				undoClient.release();
			}

			// Nachher: wieder offen, kein Zahlungsdatum mehr, die Zahlung selbst weg.
			const nachher = await pool.query<{ paid_qty: number; paid_at: Date | null }>(
				'select paid_qty, paid_at from order_lines where id = $1',
				[lineId]
			);
			expect(nachher.rows[0].paid_qty).toBe(0);
			expect(nachher.rows[0].paid_at).toBeNull();
			const { rowCount } = await pool.query('select 1 from payments where id = $1', [paymentId]);
			expect(rowCount).toBe(0);
		});

		it('öffnet bei einer Teilzahlung nur den zurückgenommenen Anteil', async () => {
			const tableId = await createTable();
			const productId = await createProduct(2);
			const lineIds = await orderUnits(tableId, productId, 4, 2);

			const payClient = await pool.connect();
			let paymentId: string;
			try {
				await payClient.query('begin');
				// Nur 3 von 4 Einheiten bezahlen -- die Zeile bleibt "in Bearbeitung"
				// auf Bestandsebene unberührt, aber teilweise bezahlt.
				await payTableLines(
					payClient,
					tableId,
					lineIds.slice(0, 3).map((lineId) => ({ lineId, qty: 1 })),
					0,
					null
				);
				await payClient.query('commit');
				const { rows } = await pool.query<{ id: string }>(
					'select id from payments where table_id = $1 order by paid_at desc limit 1',
					[tableId]
				);
				paymentId = rows[0].id;
			} finally {
				payClient.release();
			}

			const undoClient = await pool.connect();
			try {
				await undoClient.query('begin');
				await undoPayment(undoClient, paymentId);
				await undoClient.query('commit');
			} finally {
				undoClient.release();
			}

			const { rows } = await pool.query<{ paid_qty: number }>(
				'select paid_qty from order_lines where id = any($1::uuid[])',
				[lineIds]
			);
			expect(rows.every((r) => r.paid_qty === 0)).toBe(true);
		});

		it('wirft für eine unbekannte Zahlung', async () => {
			const client = await pool.connect();
			try {
				await client.query('begin');
				await expect(undoPayment(client, randomUUID())).rejects.toThrow(PaymentNotFoundError);
			} finally {
				await client.query('rollback');
				client.release();
			}
		});
	});

	describe('fetchLastPayments', () => {
		it('liefert je Tisch nur die NEUESTE Zahlung', async () => {
			const tableId = await createTable();
			const productId = await createProduct(3);
			const lineIds = await orderUnits(tableId, productId, 2, 3);

			for (const lineId of lineIds) {
				const client = await pool.connect();
				try {
					await client.query('begin');
					await payTableLines(client, tableId, [{ lineId, qty: 1 }], 0, null);
					await client.query('commit');
				} finally {
					client.release();
				}
			}

			const letzte = await fetchLastPayments(pool, [tableId]);
			const eintrag = letzte.get(tableId);
			expect(eintrag).toBeDefined();
			expect(eintrag!.amount).toBe(3); // die zweite, neuere Zahlung -- nicht die Summe beider.
		});

		it('liefert eine leere Karte ohne Tisch-IDs, statt eine Abfrage ins Leere zu schicken', async () => {
			const leer = await fetchLastPayments(pool, []);
			expect(leer.size).toBe(0);
		});

		it('fehlt ein Tisch ganz in der Karte, wenn dort nie bezahlt wurde', async () => {
			const tableId = await createTable();
			const letzte = await fetchLastPayments(pool, [tableId]);
			expect(letzte.has(tableId)).toBe(false);
		});
	});
});
