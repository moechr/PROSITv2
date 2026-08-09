import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bookOrder, type IncomingOrder } from '../orders/bookOrder.js';
import { enqueueReceiptJobs } from './enqueuePrintJob.js';
import { loadReceiptData } from './renderReceipt.js';

/**
 * Deckt den Abholschein-Auslöser ab (Ebene 11, hands-on gemeldet,
 * 2026-08-10) -- `enqueueReceiptJobs()` selbst (isoliert von `payTable.ts`s
 * Aufruf-Stelle, die eigenen Erfolg/Misserfolg unabhängig davon hat) und
 * `loadReceiptData()`, das den tatsächlich zu druckenden Inhalt liefert.
 */
describe.skipIf(!process.env.DATABASE_URL)('enqueueReceiptJobs / loadReceiptData', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let tableId: string;
	let bierId: string;
	let currywurstId: string;
	let thekeId: string;
	let kuecheId: string;
	let thekeDruckerId: string;
	let kuecheDruckerId: string;
	let stationOhneDruckerId: string;

	async function bookedOrder(lines: { productId: string; name: string; qty: number; note?: string }[]): Promise<string> {
		const order: IncomingOrder = {
			id: randomUUID(),
			tableId,
			lines: lines.map((l) => ({ id: randomUUID(), productId: l.productId, name: l.name, price: 1, qty: l.qty, note: l.note }))
		};
		const client = await pool.connect();
		try {
			await client.query('begin');
			await bookOrder(client, order);
			await client.query('commit');
		} finally {
			client.release();
		}
		return order.id;
	}

	async function withClient<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
		const client = await pool.connect();
		try {
			await client.query('begin');
			const result = await fn(client);
			await client.query('commit');
			return result;
		} catch (err) {
			await client.query('rollback');
			throw err;
		} finally {
			client.release();
		}
	}

	beforeAll(async () => {
		eventId = (
			await pool.query<{ id: string }>("insert into events (name) values ('receipt-test') returning id")
		).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label, is_direktverkauf) values ($1, $2, true) returning id', [
				eventId,
				'Bon-Verkauf'
			])
		).rows[0].id;
		tableId = (
			await pool.query<{ id: string }>('insert into tables (event_id, room_id, table_number) values ($1, $2, 9000) returning id', [
				eventId,
				roomId
			])
		).rows[0].id;
		bierId = (
			await pool.query<{ id: string }>('insert into products (event_id, name, price, stock) values ($1, $2, $3, $4) returning id', [
				eventId,
				'Bier 0,5l',
				4,
				null
			])
		).rows[0].id;
		currywurstId = (
			await pool.query<{ id: string }>('insert into products (event_id, name, price, stock) values ($1, $2, $3, $4) returning id', [
				eventId,
				'Currywurst',
				7.5,
				null
			])
		).rows[0].id;
		thekeDruckerId = (
			await pool.query<{ id: string }>('insert into print_instances (event_id, name) values ($1, $2) returning id', [
				eventId,
				'Theke-Drucker'
			])
		).rows[0].id;
		kuecheDruckerId = (
			await pool.query<{ id: string }>('insert into print_instances (event_id, name) values ($1, $2) returning id', [
				eventId,
				'Kuechen-Drucker'
			])
		).rows[0].id;
		thekeId = (
			await pool.query<{ id: string }>('insert into stations (event_id, name, print_instance_id) values ($1, $2, $3) returning id', [
				eventId,
				'Theke',
				thekeDruckerId
			])
		).rows[0].id;
		kuecheId = (
			await pool.query<{ id: string }>('insert into stations (event_id, name, print_instance_id) values ($1, $2, $3) returning id', [
				eventId,
				'Kueche',
				kuecheDruckerId
			])
		).rows[0].id;
		stationOhneDruckerId = (
			await pool.query<{ id: string }>('insert into stations (event_id, name) values ($1, $2) returning id', [eventId, 'Ohne Drucker'])
		).rows[0].id;
		await pool.query('insert into product_stations (product_id, station_id) values ($1, $2), ($3, $4), ($3, $5)', [
			bierId,
			thekeId,
			currywurstId,
			kuecheId,
			stationOhneDruckerId
		]);
	});

	afterAll(async () => {
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	it("mode 'aus' reiht keinen Job ein", async () => {
		const orderId = await bookedOrder([{ productId: bierId, name: 'Bier 0,5l', qty: 1 }]);
		await withClient((client) => enqueueReceiptJobs(client, orderId, 'aus', null));

		const { rows } = await pool.query('select id from print_jobs where order_id = $1', [orderId]);
		expect(rows).toHaveLength(0);
	});

	it("mode 'pro_station' reiht einen Job pro betroffener Station ein, ALLE am selben konfigurierten POS-Kasse-Drucker (nicht am jeweils eigenen Stationsdrucker)", async () => {
		const orderId = await bookedOrder([
			{ productId: bierId, name: 'Bier 0,5l', qty: 2 },
			{ productId: currywurstId, name: 'Currywurst', qty: 1 }
		]);
		await withClient((client) => enqueueReceiptJobs(client, orderId, 'pro_station', kuecheDruckerId));

		const { rows } = await pool.query<{ station_id: string; print_instance_id: string; kind: string }>(
			'select station_id, print_instance_id, kind from print_jobs where order_id = $1 order by station_id',
			[orderId]
		);
		// Theke (Bier) + Kueche (Currywurst) + "Ohne Drucker" (Currywurst ist laut
		// beforeAll auch dieser druckerlosen Station zugeordnet) -- anders als
		// beim alten (falschen) Verhalten spielt eine EIGENE Druckerzuordnung der
		// Station hier keine Rolle mehr, jede betroffene Station bekommt ein Job.
		expect(rows).toHaveLength(3);
		expect(rows.every((r) => r.kind === 'receipt')).toBe(true);
		// ALLE Jobs landen am konfigurierten POS-Kasse-Drucker (kuecheDruckerId),
		// NICHT an der jeweils eigenen Stationsdruckerzuordnung (thekeDruckerId für Theke).
		expect(rows.every((r) => r.print_instance_id === kuecheDruckerId)).toBe(true);
		const stationIds = rows.map((r) => r.station_id).sort();
		expect(stationIds).toEqual([kuecheId, stationOhneDruckerId, thekeId].sort());
	});

	it("mode 'pro_station' ohne konfigurierten Drucker reiht still keinen Job ein (kein Fehler)", async () => {
		const orderId = await bookedOrder([{ productId: bierId, name: 'Bier 0,5l', qty: 1 }]);
		await expect(withClient((client) => enqueueReceiptJobs(client, orderId, 'pro_station', null))).resolves.not.toThrow();

		const { rows } = await pool.query('select id from print_jobs where order_id = $1', [orderId]);
		expect(rows).toHaveLength(0);
	});

	it("mode 'einzelbon' reiht genau einen Job ohne station_id ein, wenn ein Drucker konfiguriert ist", async () => {
		const orderId = await bookedOrder([
			{ productId: bierId, name: 'Bier 0,5l', qty: 1 },
			{ productId: currywurstId, name: 'Currywurst', qty: 1 }
		]);
		await withClient((client) => enqueueReceiptJobs(client, orderId, 'einzelbon', thekeDruckerId));

		const { rows } = await pool.query<{ station_id: string | null; print_instance_id: string }>(
			'select station_id, print_instance_id from print_jobs where order_id = $1',
			[orderId]
		);
		expect(rows).toHaveLength(1);
		expect(rows[0].station_id).toBeNull();
		expect(rows[0].print_instance_id).toBe(thekeDruckerId);
	});

	it("mode 'einzelbon' ohne konfigurierten Drucker reiht still keinen Job ein (kein Fehler)", async () => {
		const orderId = await bookedOrder([{ productId: bierId, name: 'Bier 0,5l', qty: 1 }]);
		await expect(withClient((client) => enqueueReceiptJobs(client, orderId, 'einzelbon', null))).resolves.not.toThrow();

		const { rows } = await pool.query('select id from print_jobs where order_id = $1', [orderId]);
		expect(rows).toHaveLength(0);
	});

	it('loadReceiptData fasst gleiche Positionen zusammen (jede Einheit ist serverseitig eine eigene Zeile)', async () => {
		const orderId = await bookedOrder([{ productId: bierId, name: 'Bier 0,5l', qty: 3 }]);
		const data = await loadReceiptData(pool, orderId, null);

		expect(data).not.toBeNull();
		expect(data!.lines).toHaveLength(1);
		expect(data!.lines[0]).toMatchObject({ productName: 'Bier 0,5l', qty: 3, unitPrice: 1 });
		expect(data!.total).toBeCloseTo(3); // bookedOrder() bucht bewusst zum festen Testpreis 1, nicht zum echten Produktpreis
	});

	it('loadReceiptData filtert auf eine Station, wenn eine gesetzt ist', async () => {
		const orderId = await bookedOrder([
			{ productId: bierId, name: 'Bier 0,5l', qty: 2 },
			{ productId: currywurstId, name: 'Currywurst', qty: 1 }
		]);

		const thekeData = await loadReceiptData(pool, orderId, thekeId);
		expect(thekeData!.lines).toHaveLength(1);
		expect(thekeData!.lines[0].productName).toBe('Bier 0,5l');
		expect(thekeData!.stationName).toBe('Theke');

		const allData = await loadReceiptData(pool, orderId, null);
		expect(allData!.lines).toHaveLength(2);
		expect(allData!.stationName).toBeNull();
	});

	it('loadReceiptData liefert null für eine unbekannte Order', async () => {
		const data = await loadReceiptData(pool, randomUUID(), null);
		expect(data).toBeNull();
	});
});
