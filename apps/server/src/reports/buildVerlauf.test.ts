import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildVerlauf } from './buildVerlauf.js';

describe.skipIf(!process.env.DATABASE_URL)('buildVerlauf', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;

	const einfuegen = async (sql: string, werte: unknown[]) => (await pool.query<{ id: string }>(`${sql} returning id`, werte)).rows[0].id;

	beforeAll(async () => {
		eventId = await einfuegen("insert into events (name) values ('verlauf-test')", []);
		const saal = await einfuegen('insert into rooms (event_id, label, sort_order) values ($1, $2, 0)', [eventId, 'Saal']);
		const theke = await einfuegen('insert into rooms (event_id, label, sort_order, is_direktverkauf) values ($1, $2, 1, true)', [eventId, 'Direktverkauf']);
		const tisch = await einfuegen('insert into tables (event_id, room_id, table_number) values ($1, $2, 7)', [eventId, saal]);
		const direkt = await einfuegen('insert into tables (event_id, room_id, table_number) values ($1, $2, 9001)', [eventId, theke]);
		const speisen = await einfuegen('insert into categories (event_id, name, sort_order) values ($1, $2, 0)', [eventId, 'Speisen']);
		const kueche = await einfuegen("insert into stations (event_id, name, sort_order, bon_mode) values ($1, 'Küche', 0, 'fertigstellung')", [eventId]);
		const ausschank = await einfuegen(
			"insert into stations (event_id, name, sort_order, bon_mode, arbeitsbon_schliesst_ab) values ($1, 'Ausschank', 1, 'eingang', true)",
			[eventId]
		);
		const wurst = await einfuegen('insert into products (event_id, name, category_id, price) values ($1, $2, $3, 4.5)', [eventId, 'Wurst', speisen]);
		const bier = await einfuegen('insert into products (event_id, name, price) values ($1, $2, 3)', [eventId, 'Bier']);
		await pool.query('insert into product_stations (product_id, station_id) values ($1, $2), ($3, $4)', [wurst, kueche, bier, ausschank]);

		const bestellung = async (tableId: string, um: string) => {
			const id = randomUUID();
			await pool.query('insert into orders (id, event_id, table_id, created_at) values ($1, $2, $3, $4)', [id, eventId, tableId, um]);
			return id;
		};
		const position = (order: string, produkt: string, preis: number, qty: number, rest: Record<string, unknown> = {}) => {
			const werte = { id: randomUUID(), order_id: order, product_id: produkt, product_name: 'x', unit_price: preis, qty, ...rest };
			const spalten = Object.keys(werte);
			const platzhalter = spalten.map((_, i) => '$' + (i + 1));
			return pool.query(`insert into order_lines (${spalten.join(', ')}) values (${platzhalter.join(', ')})`, Object.values(werte));
		};
		const a = await bestellung(tisch, '2026-06-01T17:00:00Z');
		await position(a, wurst, 4.5, 2, { status: 'fertig', finished_at: '2026-06-01T17:12:00Z' });
		await position(a, bier, 3, 1, { status: 'storniert' });
		await position(a, bier, 3, 1, { result: 'ausverkauft' });
		await position(a, bier, 3, 1, { added_at: '2026-06-01T17:30:00Z' });
		const b = await bestellung(direkt, '2026-06-01T17:05:00Z');
		await position(b, bier, 3, 1);
	});

	afterAll(async () => {
		await pool.query('delete from orders where event_id = $1', [eventId]);
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	it('liefert gebuchte Positionen in zeitlicher Folge, ohne Stornos und Ausverkauftes', async () => {
		const v = await buildVerlauf(pool, eventId);
		expect(v.kategorien).toEqual(['Speisen']);
		expect(v.stationen).toEqual([
			{ name: 'Küche', nurBon: false },
			{ name: 'Ausschank', nurBon: true }
		]);
		expect(v.tische.map((t) => [t.raum, t.direktverkauf])).toEqual([
			['Saal', false],
			['Direktverkauf', true]
		]);
		expect(v.positionen).toEqual([
			{
				bestellung: 0,
				tisch: 0,
				kategorie: 0,
				station: 0,
				bestellt: Date.parse('2026-06-01T17:00:00Z'),
				fertig: Date.parse('2026-06-01T17:12:00Z'),
				menge: 2,
				wert: 9
			},
			{ bestellung: 1, tisch: 1, kategorie: null, station: 1, bestellt: Date.parse('2026-06-01T17:05:00Z'), fertig: null, menge: 1, wert: 3 },
			// Nachträglich ergänzt: zählt zu seiner eigenen Zeit, nicht zu der der Bestellung.
			{ bestellung: 0, tisch: 0, kategorie: null, station: 1, bestellt: Date.parse('2026-06-01T17:30:00Z'), fertig: null, menge: 1, wert: 3 }
		]);
	});
});
