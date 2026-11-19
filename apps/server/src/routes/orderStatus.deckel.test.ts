import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';

/**
 * Deckel für offene Positionen je Station (Lasttest auf echter Hardware,
 * 2026-10-29: eine überlastete Theke sammelte 4.000-8.000 offene Positionen,
 * jeder Abruf lieferte alle). Gezeigt werden die in Arbeit befindlichen und
 * dann die ältesten; die Gesamtzahl kommt als Header.
 */
describe.skipIf(!process.env.DATABASE_URL)('Offene Positionen je Station gedeckelt', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let app: Awaited<ReturnType<typeof buildApp>>;
	let eventId: string;
	let theke: string;
	let kueche: string;
	let neuesteInArbeit: string;
	let juengsteOffene: string;
	let aeltesteOffene: string;

	/** `anzahl` offene Positionen, eine Bestellung je Minute, die älteste vor `anzahl + 10` Minuten. */
	async function offenePositionen(tableId: string, productId: string, anzahl: number): Promise<string[]> {
		const { rows } = await pool.query<{ id: string }>(
			`with bestellungen as (
				insert into orders (id, event_id, table_id, created_at)
				select gen_random_uuid(), $1, $2, now() - ((g + 10) || ' minutes')::interval from generate_series(1, $4::int) g
				returning id, created_at
			)
			insert into order_lines (id, order_id, product_id, product_name, unit_price, qty, status)
			select gen_random_uuid(), id, $3, 'Bier', 4, 1, 'offen' from bestellungen
			returning id`,
			[eventId, tableId, productId, anzahl]
		);
		const ids = rows.map((r) => r.id);
		const { rows: sortiert } = await pool.query<{ id: string }>(
			`select ol.id from order_lines ol join orders o on o.id = ol.order_id where ol.id = any($1::uuid[]) order by o.created_at`,
			[ids]
		);
		return sortiert.map((r) => r.id);
	}

	beforeAll(async () => {
		app = await buildApp();
		await app.ready();
		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('deckel-test') returning id")).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [eventId, 'Testraum'])
		).rows[0].id;
		const tableId = (
			await pool.query<{ id: string }>('insert into tables (event_id, room_id, table_number) values ($1, $2, 1) returning id', [
				eventId,
				roomId
			])
		).rows[0].id;
		async function stationMitProdukt(name: string): Promise<[string, string]> {
			const stationId = (
				await pool.query<{ id: string }>('insert into stations (event_id, name) values ($1, $2) returning id', [eventId, name])
			).rows[0].id;
			const productId = (
				await pool.query<{ id: string }>('insert into products (event_id, name, price, stock) values ($1, $2, 4, null) returning id', [
					eventId,
					name
				])
			).rows[0].id;
			await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [productId, stationId]);
			return [stationId, productId];
		}
		const [t, bier] = await stationMitProdukt('Theke');
		const [k, pizza] = await stationMitProdukt('Küche');
		theke = t;
		kueche = k;

		const thekenPositionen = await offenePositionen(tableId, bier, 230);
		aeltesteOffene = thekenPositionen[0];
		juengsteOffene = thekenPositionen[thekenPositionen.length - 2];
		// Die jüngste ist schon in Arbeit -- die darf nicht hinter dem Deckel verschwinden.
		neuesteInArbeit = thekenPositionen[thekenPositionen.length - 1];
		await pool.query("update order_lines set status = 'in_arbeit', started_at = now() where id = $1", [neuesteInArbeit]);
		await offenePositionen(tableId, pizza, 3);
	});

	afterAll(async () => {
		await pool.query('delete from orders where event_id = $1', [eventId]);
		await pool.query('delete from events where id = $1', [eventId]);
		await app.close();
		await pool.end();
	});

	it('liefert in Arbeit befindliche und die ältesten offenen, mit der Gesamtzahl im Header', async () => {
		const antwort = await app.inject({ method: 'GET', url: `/stations/${theke}/open-lines` });
		expect(antwort.statusCode).toBe(200);
		const ids = antwort.json<{ line: { lineId: string } }[]>().map((l) => l.line.lineId);
		expect(ids).toHaveLength(200);
		expect(ids).toContain(neuesteInArbeit);
		expect(ids).toContain(aeltesteOffene);
		expect(ids).not.toContain(juengsteOffene);
		expect(antwort.headers['x-open-lines-total']).toBe('230');
		expect(antwort.headers['x-open-lines-limit']).toBe('200');
	});

	it('deckelt in der Supervisions-Ansicht je Station, eine volle Theke verdrängt die Küche nicht', async () => {
		const antwort = await app.inject({ method: 'GET', url: '/stations/open-lines/all' });
		expect(antwort.statusCode).toBe(200);
		const zeilen = antwort.json<{ line: { stationId: string } }[]>();
		expect(zeilen.filter((z) => z.line.stationId === theke)).toHaveLength(200);
		expect(zeilen.filter((z) => z.line.stationId === kueche)).toHaveLength(3);
		expect(antwort.headers['x-open-lines-total']).toBe('233');
	});
});
