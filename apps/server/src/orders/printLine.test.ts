import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bookOrder, type IncomingOrder } from './bookOrder.js';
import { LineNotFoundError } from './cancelLine.js';
import { NotPrintableError, printLine, printLines } from './printLine.js';

describe.skipIf(!process.env.DATABASE_URL)('printLine', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let tableId: string;
	let productId: string;

	async function bookedLine(qty: number, note: string | null = null): Promise<string> {
		const order: IncomingOrder = {
			id: randomUUID(),
			tableId,
			lines: [{ id: randomUUID(), productId, name: 'Testprodukt', price: 5, qty, note: note ?? undefined }]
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
			await pool.query<{ id: string }>("insert into events (name) values ('print-test') returning id")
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
		productId = (
			await pool.query<{ id: string }>(
				'insert into products (event_id, name, price, stock) values ($1, $2, $3, $4) returning id',
				[eventId, 'Testprodukt', 5, null]
			)
		).rows[0].id;
	});

	afterAll(async () => {
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	it('schließt eine Position mit qty=1 direkt ab, egal ob scope "one" oder "all"', async () => {
		const lineId = await bookedLine(1);
		await withClient((client) => printLine(client, lineId, 'one'));

		const { rows } = await pool.query<{ qty: number; status: string; printed_count: number }>(
			'select qty, status, printed_count from order_lines where id = $1',
			[lineId]
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ qty: 1, status: 'fertig', printed_count: 1 });
	});

	// Seit bookOrder.ts jede Einheit als eigene Zeile mit qty=1 anlegt
	// (2026-08-04), kann `bookedLine()` selbst keine qty>1-Zeile mehr
	// erzeugen -- die folgenden drei Tests simulieren stattdessen gezielt
	// eine ALTE, noch nicht migrierte mengenbasierte Zeile per direktem
	// UPDATE, um den weiterhin vorhandenen Abwärtskompatibilitäts-Pfad in
	// printLine.ts (Abspalten bei qty>1) abzudecken.
	async function legacyMultiQtyLine(qty: number, note: string | null = null): Promise<string> {
		const lineId = await bookedLine(1, note);
		await pool.query('update order_lines set qty = $2 where id = $1', [lineId, qty]);
		return lineId;
	}

	it('scope "one" spaltet bei einer alten qty>1-Zeile (Abwärtskompatibilität) eine fertige Einheit ab und lässt den Rest offen', async () => {
		const lineId = await legacyMultiQtyLine(3, 'extra scharf');
		await withClient((client) => printLine(client, lineId, 'one'));

		const { rows } = await pool.query<{ qty: number; status: string; note: string | null }>(
			'select qty, status, note from order_lines where order_id = (select order_id from order_lines where id = $1) order by qty',
			[lineId]
		);
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatchObject({ qty: 1, status: 'fertig', note: 'extra scharf' });
		expect(rows[1]).toMatchObject({ qty: 2, status: 'offen', note: 'extra scharf' });
	});

	it('scope "all" schließt eine alte qty>1-Zeile (Abwärtskompatibilität) auf einmal ab, ohne eine Zeile abzuspalten', async () => {
		const lineId = await legacyMultiQtyLine(4);
		await withClient((client) => printLine(client, lineId, 'all'));

		const { rows } = await pool.query<{ qty: number; status: string }>(
			'select qty, status from order_lines where order_id = (select order_id from order_lines where id = $1)',
			[lineId]
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ qty: 4, status: 'fertig' });
	});

	it('zählt printed_count bei jedem weiteren Druck der Restzeile hoch (Abwärtskompatibilität)', async () => {
		const lineId = await legacyMultiQtyLine(3);
		await withClient((client) => printLine(client, lineId, 'one'));
		await withClient((client) => printLine(client, lineId, 'all')); // Rest (jetzt qty=2) fertig drucken

		const { rows } = await pool.query<{ printed_count: number }>(
			'select printed_count from order_lines where id = $1',
			[lineId]
		);
		expect(rows[0].printed_count).toBe(1); // ein weiterer Druck dieser (Rest-)Zeile
	});

	it('lehnt einen erneuten Druck einer bereits fertigen Position ab', async () => {
		const lineId = await bookedLine(1);
		await withClient((client) => printLine(client, lineId, 'all'));

		await expect(withClient((client) => printLine(client, lineId, 'all'))).rejects.toThrow(NotPrintableError);
	});

	it('lehnt den Druck einer stornierten Position ab', async () => {
		const lineId = await bookedLine(1);
		await pool.query("update order_lines set status = 'storniert' where id = $1", [lineId]);

		await expect(withClient((client) => printLine(client, lineId, 'all'))).rejects.toThrow(NotPrintableError);
	});

	it('wirft für eine unbekannte Position', async () => {
		await expect(withClient((client) => printLine(client, randomUUID(), 'all'))).rejects.toThrow(LineNotFoundError);
	});
});

describe.skipIf(!process.env.DATABASE_URL)('printLines (Batch)', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let tableId: string;
	let productId: string;

	async function bookedLine(qty: number): Promise<string> {
		const order: IncomingOrder = {
			id: randomUUID(),
			tableId,
			lines: [{ id: randomUUID(), productId, name: 'Testprodukt', price: 5, qty }]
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
			await pool.query<{ id: string }>("insert into events (name) values ('print-batch-test') returning id")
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
		productId = (
			await pool.query<{ id: string }>(
				'insert into products (event_id, name, price, stock) values ($1, $2, $3, $4) returning id',
				[eventId, 'Testprodukt', 5, null]
			)
		).rows[0].id;
	});

	afterAll(async () => {
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	it('schließt mehrere Zeilen in einer Transaktion ab und vergibt denselben finished_at-Zeitstempel', async () => {
		const lineIds = [await bookedLine(1), await bookedLine(1), await bookedLine(1)];

		const client = await pool.connect();
		try {
			await client.query('begin');
			await printLines(client, lineIds, 'all');
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ id: string; status: string; finished_at: Date }>(
			'select id, status, finished_at from order_lines where id = any($1::uuid[])',
			[lineIds]
		);
		expect(rows).toHaveLength(3);
		expect(rows.every((r) => r.status === 'fertig')).toBe(true);
		// .getTime(): Date-Objekte sind bei gleichem Zeitpunkt trotzdem
		// unterschiedliche Referenzen, ein Set aus den Objekten selbst wäre
		// hier immer "3 verschieden", auch wenn der Zeitstempel identisch ist.
		const distinctTimestamps = new Set(rows.map((r) => r.finished_at.getTime()));
		expect(distinctTimestamps.size).toBe(1); // alle drei teilen sich exakt denselben Zeitstempel
	});

	it('macht die ganze Transaktion rückgängig, wenn eine Zeile im Batch bereits abgeschlossen ist', async () => {
		const okLine = await bookedLine(1);
		const alreadyDoneLine = await bookedLine(1);
		await pool.query("update order_lines set status = 'fertig' where id = $1", [alreadyDoneLine]);

		const client = await pool.connect();
		try {
			await client.query('begin');
			await expect(printLines(client, [okLine, alreadyDoneLine], 'all')).rejects.toThrow(NotPrintableError);
		} finally {
			await client.query('rollback');
			client.release();
		}

		const { rows } = await pool.query<{ status: string }>('select status from order_lines where id = $1', [okLine]);
		expect(rows[0].status).toBe('offen'); // nicht fälschlich doch abgeschlossen
	});
});
