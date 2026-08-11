import net from 'node:net';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { bookOrder, type IncomingOrder } from '../orders/bookOrder.js';
import { runSpoolerOnce, sendToNetworkPrinter } from './spooler.js';

/**
 * Deckt den serverseitigen Druck-Spooler ab (Ebene 8,
 * Druckserver-Architektur, 2026-08-10) -- den Weg bis unmittelbar vor die
 * Hardware.
 *
 * **Fake-Drucker statt echtem Gerät:** ein `net.createServer()`, der genau
 * das tut, was ein Netzwerk-Bondrucker auf Port 9100 tut -- eine TCP-
 * Verbindung annehmen, Bytes entgegennehmen, nichts zurücksenden. Damit ist
 * alles testbar, was PROSIT selbst verantwortet (verbindet der Spooler
 * überhaupt? schickt er die richtigen ESC/POS-Bytes? markiert er den Job
 * danach als gedruckt? was passiert, wenn der Drucker aus ist?); nur die
 * Frage, ob ein konkretes Gerätemodell diese Bytes auch wie erwartet
 * interpretiert, bleibt der echten Hardware vorbehalten.
 */
describe.skipIf(!process.env.DATABASE_URL)('spooler (transport=network)', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let tableId: string;
	let bierId: string;
	let stationId: string;

	/**
	 * Nimmt Verbindungen an und sammelt alles Empfangene -- das Gegenstück zu
	 * einem echten Bondrucker. `waitForData()` wartet explizit, bis wirklich
	 * etwas angekommen ist: ob das Empfangen auf der Serverseite vor oder nach
	 * dem 'close' auf der Clientseite gemeldet wird, ist nicht spezifiziert,
	 * und ein Test darf sich nicht auf diese Reihenfolge verlassen.
	 */
	async function startFakePrinter(): Promise<{
		port: number;
		received: () => Buffer;
		waitForData: (timeoutMs?: number) => Promise<Buffer>;
		close: () => Promise<void>;
	}> {
		const chunks: Buffer[] = [];
		let onData: (() => void) | null = null;
		const server = net.createServer((socket) => {
			socket.on('data', (chunk: Buffer) => {
				chunks.push(chunk);
				onData?.();
			});
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const port = (server.address() as net.AddressInfo).port;
		return {
			port,
			received: () => Buffer.concat(chunks),
			waitForData: (timeoutMs = 2000) =>
				new Promise<Buffer>((resolve, reject) => {
					if (chunks.length > 0) return resolve(Buffer.concat(chunks));
					const timer = setTimeout(() => reject(new Error('Fake-Drucker hat nichts empfangen')), timeoutMs);
					onData = () => {
						clearTimeout(timer);
						resolve(Buffer.concat(chunks));
					};
				}),
			close: () => new Promise<void>((resolve) => server.close(() => resolve()))
		};
	}

	/** Freier Port, auf dem garantiert NICHTS lauscht -- simuliert einen ausgeschalteten Drucker. */
	async function closedPort(): Promise<number> {
		const printer = await startFakePrinter();
		const port = printer.port;
		await printer.close();
		return port;
	}

	async function createInstance(patch: {
		transport: string;
		host?: string | null;
		port?: number | null;
	}): Promise<string> {
		const { rows } = await pool.query<{ id: string }>(
			'insert into print_instances (event_id, name, transport, host, port) values ($1, $2, $3, $4, $5) returning id',
			[eventId, `Drucker ${randomUUID().slice(0, 8)}`, patch.transport, patch.host ?? null, patch.port ?? null]
		);
		return rows[0].id;
	}

	/** Bucht eine Bestellung und schließt sie ab -- erzeugt dadurch echte 'ticket'-Jobs über den normalen Weg. */
	async function bookAndFinish(): Promise<string> {
		const order: IncomingOrder = {
			id: randomUUID(),
			tableId,
			lines: [{ id: randomUUID(), productId: bierId, name: 'Bier 0,5l', price: 4, qty: 1 }]
		};
		const client = await pool.connect();
		try {
			await client.query('begin');
			await bookOrder(client, order);
			await client.query('commit');
		} finally {
			client.release();
		}
		const { rows } = await pool.query<{ id: string }>('select id from order_lines where order_id = $1', [order.id]);
		return rows[0].id;
	}

	/** Reiht einen Job direkt ein (ohne den Umweg über printLine), gezielt an einer Instanz. */
	async function enqueueTicketJob(printInstanceId: string, orderLineId: string): Promise<string> {
		const { rows } = await pool.query<{ id: string }>(
			"insert into print_jobs (print_instance_id, order_line_id, kind) values ($1, $2, 'ticket') returning id",
			[printInstanceId, orderLineId]
		);
		return rows[0].id;
	}

	beforeAll(async () => {
		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('spooler-test') returning id")).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [eventId, 'Saal'])
		).rows[0].id;
		tableId = (
			await pool.query<{ id: string }>('insert into tables (event_id, room_id, table_number) values ($1, $2, 9100) returning id', [
				eventId,
				roomId
			])
		).rows[0].id;
		bierId = (
			await pool.query<{ id: string }>('insert into products (event_id, name, price, stock) values ($1, $2, $3, null) returning id', [
				eventId,
				'Bier 0,5l',
				4
			])
		).rows[0].id;
		stationId = (
			await pool.query<{ id: string }>('insert into stations (event_id, name) values ($1, $2) returning id', [eventId, 'Theke'])
		).rows[0].id;
		await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [bierId, stationId]);
	});

	afterEach(async () => {
		await pool.query(
			'delete from print_jobs where print_instance_id in (select id from print_instances where event_id = $1)',
			[eventId]
		);
	});

	afterAll(async () => {
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	it('sendToNetworkPrinter schickt die Bytes wirklich über TCP raus', async () => {
		const printer = await startFakePrinter();
		try {
			await sendToNetworkPrinter('127.0.0.1', printer.port, Buffer.from([0x1b, 0x40, 0x41, 0x42]));
			expect(await printer.waitForData()).toEqual(Buffer.from([0x1b, 0x40, 0x41, 0x42]));
		} finally {
			await printer.close();
		}
	});

	it('sendToNetworkPrinter wartet nicht auf die Zeitüberschreitung, wenn der Drucker etwas zurückschickt', async () => {
		// Real gemessen (2026-08-11): 5010 ms je Bon gegen eine Gegenstelle,
		// die antwortet, gegenüber 1 ms gegen eine stumme. Ursache war die
		// ungelesene Antwort -- eine angehaltene Leseseite lässt 'end'/'close'
		// nie eintreten, der Socket lief in die Zeitüberschreitung. Der Bon war
		// längst gedruckt, nur die Bestätigung kam 5 Sekunden zu spät.
		const server = net.createServer((socket) => {
			socket.on('data', () => {});
			socket.on('end', () => socket.end('OK\n'));
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const port = (server.address() as net.AddressInfo).port;

		try {
			const started = Date.now();
			await sendToNetworkPrinter('127.0.0.1', port, Buffer.from([0x41, 0x42]), 3000);
			expect(Date.now() - started).toBeLessThan(1000);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});

	it('sendToNetworkPrinter wertet einen Drucker, der die Verbindung offen lässt, als Erfolg (kein Doppeldruck)', async () => {
		// Etliche Bondrucker nehmen den Auftrag entgegen, antworten nichts und
		// schließen die Verbindung nicht von sich aus. Würde erst 'close' als
		// Erfolg zählen, liefe das in die Zeitüberschreitung -> Job gilt als
		// fehlgeschlagen -> wird erneut zugestellt -> DOPPELT gedruckt.
		const chunks: Buffer[] = [];
		const server = net.createServer((socket) => {
			socket.on('data', (chunk: Buffer) => chunks.push(chunk));
			// bewusst kein socket.end() -- Verbindung bleibt offen
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const port = (server.address() as net.AddressInfo).port;

		try {
			await expect(sendToNetworkPrinter('127.0.0.1', port, Buffer.from([0x41, 0x42]), 300)).resolves.toBeUndefined();
			expect(Buffer.concat(chunks)).toEqual(Buffer.from([0x41, 0x42]));
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});

	it('sendToNetworkPrinter meldet einen Fehler, wenn nichts lauscht (Drucker aus)', async () => {
		const port = await closedPort();
		await expect(sendToNetworkPrinter('127.0.0.1', port, Buffer.from([0x41]))).rejects.toThrow();
	});

	it('druckt einen wartenden Job am Netzwerkdrucker und markiert ihn als gedruckt', async () => {
		const printer = await startFakePrinter();
		try {
			const instanceId = await createInstance({ transport: 'network', host: '127.0.0.1', port: printer.port });
			const lineId = await bookAndFinish();
			const jobId = await enqueueTicketJob(instanceId, lineId);

			await runSpoolerOnce(pool);

			const { rows } = await pool.query<{ printed_at: Date | null }>('select printed_at from print_jobs where id = $1', [jobId]);
			expect(rows[0].printed_at).not.toBeNull();

			// Der Drucker hat echte ESC/POS-Bytes gesehen, inkl. Produktname im Klartext.
			const received = await printer.waitForData();
			expect(received.length).toBeGreaterThan(0);
			expect(received.toString('latin1')).toContain('Bier 0,5l');
			// ESC @ (Initialisierung) am Anfang, GS V (Schnitt) irgendwo am Ende.
			expect(received.subarray(0, 2)).toEqual(Buffer.from([0x1b, 0x40]));
			expect(received.includes(Buffer.from([0x1d, 0x56]))).toBe(true);
		} finally {
			await printer.close();
		}
	});

	it('setzt last_seen_at und räumt einen alten Fehler weg, wenn der Druck klappt', async () => {
		const printer = await startFakePrinter();
		try {
			const instanceId = await createInstance({ transport: 'network', host: '127.0.0.1', port: printer.port });
			await pool.query("update print_instances set last_error = 'alter Fehler', last_error_at = now() where id = $1", [
				instanceId
			]);
			const lineId = await bookAndFinish();
			await enqueueTicketJob(instanceId, lineId);

			await runSpoolerOnce(pool);

			const { rows } = await pool.query<{ last_seen_at: Date | null; last_error: string | null }>(
				'select last_seen_at, last_error from print_instances where id = $1',
				[instanceId]
			);
			expect(rows[0].last_seen_at).not.toBeNull();
			expect(rows[0].last_error).toBeNull();
		} finally {
			await printer.close();
		}
	});

	it('ausgeschalteter Drucker: Job bleibt liegen, attempts/last_error werden gesetzt, kein Crash', async () => {
		const port = await closedPort();
		const instanceId = await createInstance({ transport: 'network', host: '127.0.0.1', port });
		const lineId = await bookAndFinish();
		const jobId = await enqueueTicketJob(instanceId, lineId);

		await expect(runSpoolerOnce(pool)).resolves.not.toThrow();

		const { rows: jobRows } = await pool.query<{ printed_at: Date | null; attempts: number }>(
			'select printed_at, attempts from print_jobs where id = $1',
			[jobId]
		);
		// Nicht gedruckt, aber auch NICHT verloren -- ein ausgeschalteter Drucker
		// soll nachdrucken, sobald er wieder da ist.
		expect(jobRows[0].printed_at).toBeNull();
		expect(jobRows[0].attempts).toBe(1);

		const { rows: instanceRows } = await pool.query<{ last_error: string | null }>(
			'select last_error from print_instances where id = $1',
			[instanceId]
		);
		expect(instanceRows[0].last_error).not.toBeNull();
	});

	it("rührt Jobs von 'manual'- und 'agent'-Druckern nicht an", async () => {
		const manualId = await createInstance({ transport: 'manual' });
		const agentId = await createInstance({ transport: 'agent' });
		const lineId = await bookAndFinish();
		const manualJob = await enqueueTicketJob(manualId, lineId);
		const agentJob = await enqueueTicketJob(agentId, lineId);

		await runSpoolerOnce(pool);

		const { rows } = await pool.query<{ id: string; printed_at: Date | null }>(
			'select id, printed_at from print_jobs where id = any($1::uuid[])',
			[[manualJob, agentJob]]
		);
		expect(rows).toHaveLength(2);
		// Beide bleiben unangetastet in der Warteschlange -- 'manual' wird in der
		// Verwaltung bestätigt, 'agent' von einem lokalen Prozess abgeholt.
		expect(rows.every((r) => r.printed_at === null)).toBe(true);
	});

	it('bleibt bei einer Bestellung ohne druckbare Positionen nicht hängen', async () => {
		const printer = await startFakePrinter();
		try {
			const instanceId = await createInstance({ transport: 'network', host: '127.0.0.1', port: printer.port });
			const orderId = randomUUID();
			await pool.query('insert into orders (id, event_id, table_id) values ($1, $2, $3)', [orderId, eventId, tableId]);
			const { rows } = await pool.query<{ id: string }>(
				"insert into print_jobs (print_instance_id, order_id, kind) values ($1, $2, 'receipt') returning id",
				[instanceId, orderId]
			);

			await runSpoolerOnce(pool);

			// Hier kommt ein (leerer) Bon heraus, KEIN Übersprungen-Fall: eine
			// existierende Bestellung ohne Positionen liefert laut
			// renderReceipt.test.ts bewusst weiterhin einen gültigen Bon. Der
			// null-Zweig im Spooler ("Daten weg") ist reine Absicherung und über
			// die DB gar nicht herstellbar -- order_id/order_line_id sind
			// Fremdschlüssel mit on delete cascade, mit der Bestellung
			// verschwindet also auch der Job. Worauf es hier ankommt: der Job
			// bleibt nicht unbegrenzt in der Warteschlange stecken.
			const { rows: after } = await pool.query<{ printed_at: Date | null }>('select printed_at from print_jobs where id = $1', [
				rows[0].id
			]);
			expect(after[0].printed_at).not.toBeNull();
		} finally {
			await printer.close();
		}
	});
});
