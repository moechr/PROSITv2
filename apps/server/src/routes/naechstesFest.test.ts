import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { buildApp } from '../app.js';
import { startScheduledBackup } from '../backup/scheduledBackup.js';

/**
 * "Nächstes Fest vorbereiten" (Ebene 11, Festprofil).
 *
 * Der Anlass: Ein Festprofil lässt sich bewusst NICHT über ein Event mit
 * Bestellungen legen. Damit stand ein benutztes System dem nächsten Fest im
 * Weg -- es gab keinen unterstützten Weg, die Historie des letzten Fests
 * loszuwerden.
 *
 * Getestet wird vor allem die SPERRE: Diese Aktion vernichtet die
 * Abrechnungsgrundlage eines ganzen Fests. Dass sie ohne eingerichtete
 * Sicherung gar nicht erst läuft, ist wichtiger als dass sie im Gutfall
 * funktioniert.
 */
/**
 * Der Gutfall legt eine echte Sicherung an und braucht dafür `pg_dump` auf
 * PATH -- in den Docker-Images vorhanden, auf einem blanken Windows-
 * Entwicklungsrechner nicht (gleiches Bild wie scheduledBackup.test.ts).
 * Die SPERREN laufen überall.
 */
const hatPgDump = spawnSync('pg_dump', ['--version']).error === undefined;

describe.skipIf(!process.env.DATABASE_URL)('Nächstes Fest vorbereiten', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let app: Awaited<ReturnType<typeof buildApp>>;
	let eventId: string;
	let tableId: string;
	let token: string;
	let backupDir: string;
	const stillesLog = { info: () => {}, error: () => {} };

	beforeAll(async () => {
		app = await buildApp();
		await app.ready();

		// Eigenes, NEUESTES Event -- `currentEventId()` nimmt immer das jüngste,
		// und genau darauf wirkt der Endpunkt.
		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('fest-reset-test') returning id"))
			.rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [
				eventId,
				'Testraum'
			])
		).rows[0].id;
		tableId = (
			await pool.query<{ id: string }>(
				'insert into tables (event_id, room_id, table_number) values ($1, $2, 1) returning id',
				[eventId, roomId]
			)
		).rows[0].id;

		const staffId = (
			await pool.query<{ id: string }>(
				`insert into staff (event_id, name, role, allowed_views)
				 values ($1, 'Reset-Admin', 'admin', array['verwaltung']) returning id`,
				[eventId]
			)
		).rows[0].id;
		token = (await app.inject({ method: 'POST', url: '/login', payload: { staffId } })).json().token;
	});

	afterAll(async () => {
		await app.close();
		await pool.query('delete from orders where event_id = $1', [eventId]);
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	afterEach(async () => {
		delete process.env.BACKUP_DIR;
		startScheduledBackup(process.env.DATABASE_URL, stillesLog)();
		if (backupDir) await rm(backupDir, { recursive: true, force: true });
	});

	/** Legt eine Bestellung samt Zahlung an -- das, was danach weg sein soll. */
	async function bestellungAnlegen(): Promise<void> {
		const productId = (
			await pool.query<{ id: string }>(
				'insert into products (event_id, name, price, stock) values ($1, $2, 3, 100) returning id',
				[eventId, `Reset-Produkt ${randomUUID()}`]
			)
		).rows[0].id;
		const orderId = randomUUID();
		await pool.query('insert into orders (id, event_id, table_id) values ($1, $2, $3)', [orderId, eventId, tableId]);
		await pool.query(
			`insert into order_lines (id, order_id, product_id, product_name, unit_price, qty)
			 values ($1, $2, $3, 'Reset-Produkt', 3, 1)`,
			[randomUUID(), orderId, productId]
		);
		await pool.query('insert into payments (table_id, amount) values ($1, 3)', [tableId]);
	}

	async function anzahlBestellungen(): Promise<number> {
		const { rows } = await pool.query<{ count: string }>('select count(*) from orders where event_id = $1', [eventId]);
		return Number(rows[0].count);
	}

	it('lehnt OHNE eingerichtete Sicherung ab -- und löscht nichts', async () => {
		await bestellungAnlegen();
		const vorher = await anzahlBestellungen();

		const res = await app.inject({
			method: 'POST',
			url: '/naechstes-fest',
			headers: { authorization: `Bearer ${token}` }
		});

		expect(res.statusCode).toBe(409);
		expect(res.json().error).toBe('kein_backup');
		expect(await anzahlBestellungen(), 'trotz Ablehnung wurde gelöscht').toBe(vorher);
	});

	it.skipIf(!hatPgDump)('sichert zuerst und löscht dann Bestellungen, Zahlungen und Mitteilungen', async () => {
		backupDir = await mkdtemp(join(tmpdir(), 'prosit-fest-reset-'));
		process.env.BACKUP_DIR = backupDir;
		startScheduledBackup(process.env.DATABASE_URL, stillesLog)();

		await bestellungAnlegen();
		await pool.query("insert into broadcasts (event_id, sender_name, message) values ($1, 'Test', 'Pommes sind aus')", [
			eventId
		]);
		await pool.query(
			`insert into telemetrie (id, event_id, lauf, art, von, bis, eingetroffen, device_id, daten)
			 select gen_random_uuid(), id, telemetrie_lauf, 'zaehler', now(), now(), now(), 'geraet', '{}' from events where id = $1`,
			[eventId]
		);
		const messlauf = async () =>
			(await pool.query<{ lauf: string }>('select telemetrie_lauf as lauf from events where id = $1', [eventId])).rows[0].lauf;
		const alterLauf = await messlauf();
		expect(await anzahlBestellungen()).toBeGreaterThan(0);

		const res = await app.inject({
			method: 'POST',
			url: '/naechstes-fest',
			headers: { authorization: `Bearer ${token}` }
		});

		expect(res.statusCode).toBe(200);
		expect(await anzahlBestellungen(), 'Bestellungen blieben stehen').toBe(0);

		const { rows: zahlungen } = await pool.query<{ count: string }>(
			'select count(*) from payments where table_id = $1',
			[tableId]
		);
		expect(Number(zahlungen[0].count), 'Zahlungen hängen an tables, nicht an orders -- sie müssen eigens weg').toBe(0);

		const { rowCount: messwerte } = await pool.query('select 1 from telemetrie where event_id = $1', [eventId]);
		expect(messwerte, 'Telemetrie des alten Fests blieb stehen').toBe(0);
		expect(await messlauf(), 'verspätete Pakete landeten im neuen Fest').not.toBe(alterLauf);

		// Der eigentliche Punkt: Es wurde WIRKLICH vorher gesichert.
		const dateien = (await readdir(backupDir)).filter((f) => f.endsWith('.sql'));
		expect(dateien.length, 'keine Sicherung vor dem Löschen angelegt').toBeGreaterThan(0);
		expect(res.json().gesichertAls).toBe(dateien[dateien.length - 1]);
	});

	it.skipIf(!hatPgDump)('lässt die Einrichtung unangetastet -- genau die wird beim nächsten Aufbau gebraucht', async () => {
		backupDir = await mkdtemp(join(tmpdir(), 'prosit-fest-reset-'));
		process.env.BACKUP_DIR = backupDir;
		startScheduledBackup(process.env.DATABASE_URL, stillesLog)();

		const vorherProdukte = (
			await pool.query<{ count: string }>('select count(*) from products where event_id = $1', [eventId])
		).rows[0].count;

		await app.inject({ method: 'POST', url: '/naechstes-fest', headers: { authorization: `Bearer ${token}` } });

		const nachherProdukte = (
			await pool.query<{ count: string }>('select count(*) from products where event_id = $1', [eventId])
		).rows[0].count;
		expect(nachherProdukte, 'die Speisekarte wurde mitgelöscht').toBe(vorherProdukte);

		const { rows: tische } = await pool.query<{ count: string }>('select count(*) from tables where event_id = $1', [
			eventId
		]);
		expect(Number(tische[0].count), 'die Tische wurden mitgelöscht').toBeGreaterThan(0);
	});

	it('verlangt Verwaltungsrecht', async () => {
		const kellnerId = (
			await pool.query<{ id: string }>(
				`insert into staff (event_id, name, role, allowed_views)
				 values ($1, $2, 'kellner', array['bedienung']) returning id`,
				[eventId, `Reset-Kellner ${randomUUID()}`]
			)
		).rows[0].id;
		const kellnerToken = (await app.inject({ method: 'POST', url: '/login', payload: { staffId: kellnerId } }))
			.json()
			.token;

		const res = await app.inject({
			method: 'POST',
			url: '/naechstes-fest',
			headers: { authorization: `Bearer ${kellnerToken}` }
		});
		expect(res.statusCode).toBe(403);
	});
});
