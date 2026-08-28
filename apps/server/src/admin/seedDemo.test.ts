import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { seedDemoEvent } from './seedDemo.js';

/**
 * Deckt genau den Fall ab, der `routes/demo.ts` ("Demodaten füllen")
 * überhaupt erst nötig gemacht hat: der manuelle Reset muss beliebig oft
 * WIEDERHOLBAR auf einem bereits gefüllten Event laufen, anders als der
 * DB-Restore (backup/databaseRestore.test.ts), der genau das verhindern
 * soll.
 */
describe.skipIf(!process.env.DATABASE_URL)('seedDemoEvent', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	const eventName = `Testfest-${crypto.randomUUID()}`;

	afterAll(async () => {
		await pool.query('delete from events where name = $1', [eventName]);
		await pool.end();
	});

	it('legt ein vollständiges Event mit Räumen, Tischen, Stationen und Produkten an', async () => {
		const { eventId, summary } = await seedDemoEvent(pool, eventName);

		expect(eventId).toBeTruthy();
		expect(summary).toContain(eventName);

		const {
			rows: [{ count: tableCount }]
		} = await pool.query<{ count: string }>('select count(*) from tables where event_id = $1', [eventId]);
		expect(Number(tableCount)).toBe(10);

		const {
			rows: [{ count: productCount }]
		} = await pool.query<{ count: string }>('select count(*) from products where event_id = $1 and is_pseudo = false', [eventId]);
		expect(Number(productCount)).toBe(16);
	});

	/**
	 * Hands-on gewünscht (2026-08-29): "füge in der demo immer auch ein paar
	 * dieser produkte zur auswahl zum bestellen hinzu" -- ohne diesen Test
	 * könnte ein künftiger Umbau des Seeds die beiden zusammenstellbaren
	 * Produkte stillschweigend wieder verlieren, und in der Demo/Werkbank
	 * gäbe es den Baukasten-Weg dann nirgends zum Ausprobieren.
	 */
	it('legt mindestens zwei bestellbare, zusammenstellbare Produkte mit Auswahlliste an', async () => {
		const { eventId } = await seedDemoEvent(pool, eventName);

		const { rows } = await pool.query<{ id: string; name: string }>(
			'select id, name from products where event_id = $1 and is_pseudo = false and is_mixable = true',
			[eventId]
		);
		expect(rows.length).toBeGreaterThanOrEqual(2);

		for (const product of rows) {
			const { rowCount } = await pool.query('select 1 from product_ingredients where product_id = $1', [product.id]);
			expect(rowCount, `${product.name} hat keine Auswahlliste`).toBeGreaterThan(0);
		}
	});

	it('läuft ein zweites Mal auf demselben Namen sauber durch (ersetzt statt zu duplizieren)', async () => {
		const first = await seedDemoEvent(pool, eventName);
		const second = await seedDemoEvent(pool, eventName);

		expect(second.eventId).not.toBe(first.eventId);

		const { rowCount } = await pool.query('select id from events where name = $1', [eventName]);
		expect(rowCount).toBe(1);

		const { rowCount: oldTables } = await pool.query('select id from tables where event_id = $1', [first.eventId]);
		expect(oldTables).toBe(0);
	});
});
