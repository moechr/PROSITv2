import net from 'node:net';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { bookOrder } from '../orders/bookOrder.js';
import { cancelLine } from '../orders/cancelLine.js';
import { computeStationLoad } from '../menu/waitEstimate.js';
import { enqueueReprint } from './enqueuePrintJob.js';
import { altbestandAbschliessen, nachDruckAbschliessen } from './druckAbschluss.js';
import { runSpoolerOnce } from './spooler.js';

/**
 * Arbeitsbon schließt die Position ab (Migration 0055, hands-on 2026-12-12).
 *
 * Nachgestellt wird der Fall "Station arbeitet nur mit dem Bon, niemand hakt
 * am Display ab": Ohne den Haken bleibt die Position nach dem Druck `offen`
 * -- bei der Bedienung dauerhaft "in Bearbeitung". Mit dem Haken schließt der
 * BESTÄTIGTE Druck sie ab, auf beiden Wegen (Netzwerkdrucker über den
 * Spooler, Druck-Client über `DELETE /print-jobs/:id`).
 */
describe.skipIf(!process.env.DATABASE_URL)('Arbeitsbon schließt ab', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let tableId: string;
	let drucker: { port: number; close: () => Promise<void> };

	/** Nimmt Bytes an wie ein Bondrucker auf Port 9100 (siehe spooler.test.ts). */
	async function fakeDrucker(): Promise<{ port: number; close: () => Promise<void> }> {
		const server = net.createServer((socket) => socket.on('data', () => {}));
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		return {
			port: (server.address() as net.AddressInfo).port,
			close: () => new Promise<void>((resolve) => server.close(() => resolve()))
		};
	}

	// Unter dem Test-Timeout von vitest (5 s) bleiben, sonst läuft ein
	// gescheiterter Test im Hintergrund weiter und stört den nächsten.
	async function warteAuf(bedingung: () => Promise<boolean>, was: string, timeoutMs = 2500): Promise<void> {
		const ende = Date.now() + timeoutMs;
		while (Date.now() < ende) {
			if (await bedingung()) return;
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error(`Zeitüberschreitung beim Warten auf: ${was}`);
	}

	async function druckerAnlegen(transport: 'network' | 'agent', port = drucker.port): Promise<string> {
		const { rows } = await pool.query<{ id: string }>(
			'insert into print_instances (event_id, name, transport, host, port) values ($1, $2, $3, $4, $5) returning id',
			[
				eventId,
				`Drucker ${randomUUID().slice(0, 8)}`,
				transport,
				transport === 'network' ? '127.0.0.1' : null,
				transport === 'network' ? port : null
			]
		);
		return rows[0].id;
	}

	/** Station im Modus Arbeitsbon samt eigenem Produkt. */
	async function station(schliesstAb: boolean, druckerId: string | null): Promise<{ stationId: string; produktId: string }> {
		const stationId = (
			await pool.query<{ id: string }>(
				`insert into stations (event_id, name, bon_mode, arbeitsbon_schliesst_ab, print_instance_id, release_delay_seconds)
				 values ($1, $2, 'eingang', $3, $4, 0) returning id`,
				[eventId, `Theke ${randomUUID().slice(0, 8)}`, schliesstAb, druckerId]
			)
		).rows[0].id;
		const produktId = (
			await pool.query<{ id: string }>('insert into products (event_id, name, price) values ($1, $2, 4) returning id', [
				eventId,
				`Bier ${randomUUID().slice(0, 8)}`
			])
		).rows[0].id;
		await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [produktId, stationId]);
		return { stationId, produktId };
	}

	/** Bucht über den echten Weg -- legt dabei die Arbeitsbons an (enqueueEntryTickets). */
	async function buchen(...produktIds: string[]): Promise<string[]> {
		const orderId = randomUUID();
		const lines = produktIds.map((productId) => ({ id: randomUUID(), productId, name: 'x', price: 4, qty: 1 }));
		const client = await pool.connect();
		try {
			await client.query('begin');
			await bookOrder(client, { id: orderId, tableId, lines });
			await client.query('commit');
		} finally {
			client.release();
		}
		return lines.map((l) => l.id);
	}

	async function status(lineId: string): Promise<{ status: string; finished_at: Date | null }> {
		const { rows } = await pool.query<{ status: string; finished_at: Date | null }>(
			'select status, finished_at from order_lines where id = $1',
			[lineId]
		);
		return rows[0];
	}

	async function gedruckt(lineId: string): Promise<boolean> {
		const { rows } = await pool.query(
			'select 1 from print_jobs where (order_line_id = $1 or order_line_ids @> array[$1::uuid]) and printed_at is not null',
			[lineId]
		);
		return rows.length > 0;
	}

	/** Liefert über den Spooler aus und wartet, bis der Druck bestätigt ist (ein Dev-Server kann mitspoolen). */
	async function spoolen(lineId: string): Promise<void> {
		await runSpoolerOnce(pool);
		await warteAuf(() => gedruckt(lineId), 'Bon gedruckt');
	}

	beforeAll(async () => {
		drucker = await fakeDrucker();
		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('druckabschluss-test') returning id")).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [eventId, 'Saal'])
		).rows[0].id;
		tableId = (
			await pool.query<{ id: string }>('insert into tables (event_id, room_id, table_number) values ($1, $2, 5500) returning id', [
				eventId,
				roomId
			])
		).rows[0].id;
	});

	afterAll(async () => {
		// Reihenfolge wie in enqueuePrintJob.test.ts: order_lines.product_id
		// steht auf `on delete restrict`.
		await pool.query('delete from print_jobs where print_instance_id in (select id from print_instances where event_id = $1)', [
			eventId
		]);
		await pool.query('delete from order_lines where order_id in (select id from orders where event_id = $1)', [eventId]);
		await pool.query('delete from orders where event_id = $1', [eventId]);
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
		await drucker.close();
	});

	it('nachgestellt: ohne Haken bleibt die Position nach dem Druck offen', async () => {
		const { produktId } = await station(false, await druckerAnlegen('network'));
		const [zeile] = await buchen(produktId);
		await spoolen(zeile);
		expect((await status(zeile)).status).toBe('offen');
	});

	it('Netzwerkdrucker: der bestätigte Druck schließt die Position ab', async () => {
		const { produktId } = await station(true, await druckerAnlegen('network'));
		const [zeile] = await buchen(produktId);
		await spoolen(zeile);
		await warteAuf(async () => (await status(zeile)).status === 'fertig', 'Position fertig');
		expect((await status(zeile)).finished_at).not.toBeNull();
	});

	it('Druck-Client: die Bestätigung schließt ab, eine zweite ändert nichts', async () => {
		const { produktId } = await station(true, await druckerAnlegen('agent'));
		const [zeile] = await buchen(produktId);
		const { rows } = await pool.query<{ id: string }>('select id from print_jobs where order_line_id = $1', [zeile]);
		expect(rows).toHaveLength(1);
		expect((await status(zeile)).status, 'vor der Bestätigung').toBe('offen');

		const app = await buildApp();
		try {
			const erste = await app.inject({ method: 'DELETE', url: `/print-jobs/${rows[0].id}` });
			expect(erste.statusCode).toBe(200);
			const nachErster = await status(zeile);
			expect(nachErster.status).toBe('fertig');

			const zweite = await app.inject({ method: 'DELETE', url: `/print-jobs/${rows[0].id}` });
			expect(zweite.statusCode).toBe(404);
			expect((await status(zeile)).finished_at).toEqual(nachErster.finished_at);
		} finally {
			await app.close();
		}
		// buildApp lädt alle Routen; im vollen Lauf dauert das mehrere Sekunden.
	}, 20_000);

	it('Bon kam nie heraus: bleibt offen, der Nachdruck schließt ab', async () => {
		const aus = await fakeDrucker();
		const ausPort = aus.port;
		await aus.close();
		const druckerId = await druckerAnlegen('network', ausPort);
		const { produktId } = await station(true, druckerId);
		const [zeile] = await buchen(produktId);

		await runSpoolerOnce(pool);
		expect(await gedruckt(zeile)).toBe(false);
		expect((await status(zeile)).status).toBe('offen');

		// Auftrag verfällt (jobExpiry.ts), der Drucker ist wieder da, jemand druckt nach.
		await pool.query('update print_jobs set expired_at = now() where order_line_id = $1', [zeile]);
		await pool.query('update print_instances set port = $2 where id = $1', [druckerId, drucker.port]);
		const client = await pool.connect();
		try {
			await client.query('begin');
			expect((await enqueueReprint(client, zeile, produktId)).eingereiht).toBe(1);
			await client.query('commit');
		} finally {
			client.release();
		}
		await spoolen(zeile);
		await warteAuf(async () => (await status(zeile)).status === 'fertig', 'Position fertig nach Nachdruck');
	});

	it('Sammelzettel: alle Positionen auf dem Zettel werden fertig', async () => {
		await pool.query(
			`insert into bon_settings (event_id, table_ticket_mode) values ($1, 'sammel')
			 on conflict (event_id) do update set table_ticket_mode = 'sammel'`,
			[eventId]
		);
		try {
			const { produktId } = await station(true, await druckerAnlegen('network'));
			const zeilen = await buchen(produktId, produktId);
			const { rows } = await pool.query("select 1 from print_jobs where kind = 'sammel' and order_line_ids @> $1::uuid[]", [
				zeilen
			]);
			expect(rows, 'ein Sammelzettel für beide').toHaveLength(1);
			await spoolen(zeilen[0]);
			for (const zeile of zeilen) {
				await warteAuf(async () => (await status(zeile)).status === 'fertig', 'Sammelzettel-Position fertig');
			}
		} finally {
			await pool.query("update bon_settings set table_ticket_mode = 'je_position' where event_id = $1", [eventId]);
		}
	});

	it('Storno nach dem automatischen Abschluss bringt weiter einen Storno-Bon', async () => {
		const { produktId } = await station(true, await druckerAnlegen('agent'));
		const [zeile] = await buchen(produktId);
		await pool.query('update print_jobs set printed_at = now() where order_line_id = $1', [zeile]);
		// Über die Funktion statt die Route: Die Route deckt der Test oben ab.
		const client = await pool.connect();
		try {
			const { rows } = await client.query<{ id: string }>('select id from print_jobs where order_line_id = $1', [zeile]);
			await client.query('begin');
			await nachDruckAbschliessen(client, rows[0].id);
			await cancelLine(client, zeile);
			await client.query('commit');
		} finally {
			client.release();
		}
		expect((await status(zeile)).status).toBe('storniert');
		const { rows } = await pool.query("select 1 from print_jobs where order_line_id = $1 and kind = 'storno'", [zeile]);
		expect(rows).toHaveLength(1);
	});

	it('Storno im Moment der Druckbestätigung: kein Deadlock, der Storno geht durch und bekommt seinen Bon', async () => {
		// Die Bestätigung sperrt erst den Auftrag, der Storno erst die Zeile.
		// Wartete der Abschluss auf die Zeile, bildeten beide einen Kreis
		// ("deadlock detected") und der Storno scheiterte mit 500.
		const { produktId } = await station(true, await druckerAnlegen('agent'));
		const [zeile] = await buchen(produktId);
		const { rows: auftrag } = await pool.query<{ id: string }>('select id from print_jobs where order_line_id = $1', [zeile]);

		const t1 = await pool.connect();
		const t2 = await pool.connect();
		try {
			await t1.query('begin');
			await t1.query('update print_jobs set printed_at = now() where id = $1 and printed_at is null', [auftrag[0].id]);

			await t2.query('begin');
			const storno = cancelLine(t2, zeile).then(
				async () => {
					await t2.query('commit');
					return 'ok';
				},
				async (e: Error) => {
					await t2.query('rollback');
					return e.message;
				}
			);
			await new Promise((r) => setTimeout(r, 300)); // der Storno hält jetzt die Zeile

			await t1.query('savepoint abschluss');
			await nachDruckAbschliessen(t1, auftrag[0].id);
			await t1.query('commit');
			expect(await storno).toBe('ok');
		} finally {
			t1.release();
			t2.release();
		}
		expect((await status(zeile)).status).toBe('storniert');
		const { rows } = await pool.query("select 1 from print_jobs where order_line_id = $1 and kind = 'storno'", [zeile]);
		expect(rows, 'das Papier war schon draußen: Storno-Bon').toHaveLength(1);
	});

	it('hängt das Produkt auch an einer Station ohne Haken, bleibt die Position offen', async () => {
		const { produktId } = await station(true, await druckerAnlegen('network'));
		const ohneHaken = (
			await pool.query<{ id: string }>(
				"insert into stations (event_id, name, bon_mode) values ($1, 'Küche mit Display', 'fertigstellung') returning id",
				[eventId]
			)
		).rows[0].id;
		await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [produktId, ohneHaken]);
		const [zeile] = await buchen(produktId);
		await spoolen(zeile);
		expect((await status(zeile)).status).toBe('offen');
	});

	it('Altbestand: beim Einschalten werden schon gedruckte offene Positionen abgeschlossen', async () => {
		const { stationId, produktId } = await station(false, await druckerAnlegen('network'));
		const [gedruckteZeile, ungedruckt] = await buchen(produktId, produktId);
		await pool.query('update print_jobs set printed_at = now() where order_line_id = $1', [gedruckteZeile]);
		await pool.query('update print_jobs set expired_at = now() where order_line_id = $1', [ungedruckt]);

		const client = await pool.connect();
		try {
			expect(await altbestandAbschliessen(client, stationId, true), 'vor dem Speichern gezählt').toBe(1);
			await client.query('begin');
			await client.query('update stations set arbeitsbon_schliesst_ab = true where id = $1', [stationId]);
			expect(await altbestandAbschliessen(client, stationId, false)).toBe(1);
			await client.query('commit');
		} finally {
			client.release();
		}
		expect((await status(gedruckteZeile)).status).toBe('fertig');
		expect((await status(ungedruckt)).status, 'nie gedruckt -- muss am Display bleiben').toBe('offen');
	});

	it('Tempo und Wartezeit lassen solche Stationen aus', async () => {
		const { stationId, produktId } = await station(true, await druckerAnlegen('network'));
		const zeilen = await buchen(produktId, produktId, produktId);
		await pool.query("update order_lines set status = 'fertig', finished_at = now() where id = any($1::uuid[])", [zeilen]);
		const last = await computeStationLoad(pool, eventId);
		expect(last.paceSecondsByStation.has(stationId)).toBe(false);
	});
});
