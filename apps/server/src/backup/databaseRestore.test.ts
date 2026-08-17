import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertDatabaseEmpty, OrdersExistError } from './databaseRestore.js';

/**
 * `restoreDatabaseDump()` selbst (der `psql`-Aufruf) ist wie `spawnDatabaseDump()`
 * in databaseDump.ts nicht unit-getestet -- braucht einen echten `psql`-Client
 * auf PATH, den diese Entwicklungsumgebung nicht hat (dasselbe Bild wie beim
 * bestehenden "pg_dump fehlt"-e2e-Test). Der prüfbare, sicherheitsrelevante
 * Teil ist die Absicherung davor: `assertDatabaseEmpty()`.
 */
describe.skipIf(!process.env.DATABASE_URL)('assertDatabaseEmpty', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

	afterAll(async () => {
		await pool.end();
	});

	it('lässt eine Datenbank ohne jede Bestellung durch', async () => {
		// Bewusst NICHT "die ganze Tabelle leeren" (geteilte Dev-DB mit
		// Bestellungen aus anderen Tests) -- stattdessen direkt prüfen, dass
		// die Funktion bei EXISTIERENDEN Bestellungen wirft (nächster Test) und
		// hier nur den Negativ-Fall wirklich isoliert nachstellen: eine frische,
		// separate Verbindung auf eine Abfrage, die keine Zeilen zurückgibt.
		const leer = { query: () => Promise.resolve({ rows: [{ exists: false }] }) } as unknown as pg.Pool;
		await expect(assertDatabaseEmpty(leer)).resolves.toBeUndefined();
	});

	it('wirft OrdersExistError, sobald irgendeine Bestellung existiert', async () => {
		const eventId = (
			await pool.query<{ id: string }>("insert into events (name) values ('restore-guard-test') returning id")
		).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [
				eventId,
				'Testraum'
			])
		).rows[0].id;
		const tableId = (
			await pool.query<{ id: string }>(
				'insert into tables (event_id, room_id, table_number) values ($1, $2, $3) returning id',
				[eventId, roomId, 1]
			)
		).rows[0].id;
		await pool.query('insert into orders (id, event_id, table_id) values ($1, $2, $3)', [randomUUID(), eventId, tableId]);

		try {
			await expect(assertDatabaseEmpty(pool)).rejects.toThrow(OrdersExistError);
		} finally {
			await pool.query('delete from events where id = $1', [eventId]);
		}
	});
});
