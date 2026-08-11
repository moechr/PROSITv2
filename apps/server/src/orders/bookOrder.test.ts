import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bookOrder, type IncomingOrder } from './bookOrder.js';

/**
 * Integrationstest gegen echte Postgres, wie in der Teststrategie
 * gefordert (docs/architecture.md: "Race Condition auf letzte verfügbare
 * Einheit gezielt provozieren"). Braucht DATABASE_URL + eine migrierte DB
 * (docker compose up -d && npm run migrate) — ohne das übersprungen statt
 * rot, damit `npm test` ohne lokales Postgres nicht grundlos scheitert.
 */
describe.skipIf(!process.env.DATABASE_URL)('bookOrder', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let tableId: string;
	let comboId: string; // referenziert zwei Zutaten, für den Zutaten-Traversal-Test
	let ingredientAId: string;
	let ingredientBId: string;

	/** Jeder Test, der Bestand verbraucht, bekommt sein eigenes Produkt statt geteilten Zustand. */
	async function createProductWithStock(stock: number): Promise<string> {
		const { rows } = await pool.query<{ id: string }>(
			'insert into products (event_id, name, price, stock) values ($1, $2, $3, $4) returning id',
			[eventId, 'Testprodukt', 5, stock]
		);
		return rows[0].id;
	}

	beforeAll(async () => {
		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('test') returning id")).rows[0]
			.id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [
				eventId,
				'Testraum'
			])
		).rows[0].id;
		tableId = (
			await pool.query<{ id: string }>(
				'insert into tables (event_id, room_id, table_number) values ($1, $2, $3) returning id',
				[eventId, roomId, 1]
			)
		).rows[0].id;

		ingredientAId = (
			await pool.query<{ id: string }>(
				'insert into products (event_id, name, price, stock, is_pseudo) values ($1, $2, $3, $4, true) returning id',
				[eventId, 'Zutat A', 0, 3]
			)
		).rows[0].id;
		ingredientBId = (
			await pool.query<{ id: string }>(
				'insert into products (event_id, name, price, stock, is_pseudo) values ($1, $2, $3, $4, true) returning id',
				[eventId, 'Zutat B', 0, 0]
			)
		).rows[0].id;
		comboId = (
			await pool.query<{ id: string }>(
				'insert into products (event_id, name, price) values ($1, $2, $3) returning id',
				[eventId, 'Kombiprodukt', 6]
			)
		).rows[0].id;
		await pool.query('insert into product_ingredients (product_id, ingredient_id) values ($1, $2), ($1, $3)', [
			comboId,
			ingredientAId,
			ingredientBId
		]);
	});

	afterAll(async () => {
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	function orderFor(productId: string, qty: number): IncomingOrder {
		return {
			id: randomUUID(),
			tableId,
			lines: [{ id: randomUUID(), productId, name: 'x', price: 1, qty }]
		};
	}

	it('bucht genau eine von zwei gleichzeitigen Bestellungen auf das letzte Stück', async () => {
		const productId = await createProductWithStock(1);
		const [clientA, clientB] = await Promise.all([pool.connect(), pool.connect()]);
		try {
			const orderA = orderFor(productId, 1);
			const orderB = orderFor(productId, 1);

			await clientA.query('begin');
			await clientB.query('begin');

			const [resultA, resultB] = await Promise.all([
				bookOrder(clientA, orderA).then(async (r) => {
					await clientA.query('commit');
					return r;
				}),
				bookOrder(clientB, orderB).then(async (r) => {
					await clientB.query('commit');
					return r;
				})
			]);

			const results = [resultA[0].result, resultB[0].result].sort();
			expect(results).toEqual(['ausverkauft', 'gebucht']);
		} finally {
			clientA.release();
			clientB.release();
		}
	});

	/**
	 * "Ausverkauftes trotzdem bestellbar" (Event-Einstellung `allow_oversell`,
	 * Migration 0022, hands-on gewünscht 2026-08-10). Der gezählte Bestand
	 * stimmt auf einem Fest regelmäßig nicht -- die Bedienung sieht die Ware
	 * stehen, das System sagt "ausverkauft", und der Verkauf steht.
	 */
	describe('allow_oversell', () => {
		async function setOversell(enabled: boolean) {
			await pool.query('update events set allow_oversell = $2 where id = $1', [eventId, enabled]);
		}

		afterAll(() => setOversell(false));

		it('lehnt ohne die Einstellung weiterhin ab -- die Bestandsführung soll bremsen, wo sie stimmt', async () => {
			await setOversell(false);
			const productId = await createProductWithStock(1);
			const client = await pool.connect();
			try {
				await client.query('begin');
				const result = await bookOrder(client, orderFor(productId, 5));
				await client.query('commit');
				expect(result[0].result).toBe('ausverkauft');
			} finally {
				client.release();
			}
			const { rows } = await pool.query<{ stock: number }>('select stock from products where id = $1', [productId]);
			expect(rows[0].stock).toBe(1); // unangetastet
		});

		it('bucht mit der Einstellung trotzdem und lässt den Bestand ins Minus laufen', async () => {
			await setOversell(true);
			const productId = await createProductWithStock(1);
			const client = await pool.connect();
			try {
				await client.query('begin');
				const result = await bookOrder(client, orderFor(productId, 5));
				await client.query('commit');
				expect(result[0].result).toBe('gebucht');
			} finally {
				client.release();
			}

			// -4 statt bei 0 zu klemmen: das ist die ehrliche Aussage "vier mehr
			// verkauft als gezählt" und genau der Hinweis, den die Nachzählung
			// braucht. Geklemmt wäre die Information weg.
			const { rows } = await pool.query<{ stock: number }>('select stock from products where id = $1', [productId]);
			expect(rows[0].stock).toBe(-4);
		});

		it('rührt Produkte ohne Bestandsführung auch dann nicht an', async () => {
			await setOversell(true);
			const { rows: created } = await pool.query<{ id: string }>(
				'insert into products (event_id, name, price, stock) values ($1, $2, $3, null) returning id',
				[eventId, 'Ohne Bestandsführung', 5]
			);
			const client = await pool.connect();
			try {
				await client.query('begin');
				const result = await bookOrder(client, orderFor(created[0].id, 3));
				await client.query('commit');
				expect(result[0].result).toBe('gebucht');
			} finally {
				client.release();
			}
			const { rows } = await pool.query<{ stock: number | null }>('select stock from products where id = $1', [
				created[0].id
			]);
			expect(rows[0].stock).toBeNull();
		});
	});

	it('lehnt ein Kombiprodukt ab, wenn nur eine von zwei Zutaten ausreicht, ohne die andere zu dekrementieren', async () => {
		const client = await pool.connect();
		try {
			await client.query('begin');
			const result = await bookOrder(client, orderFor(comboId, 1));
			await client.query('commit');
			expect(result[0].result).toBe('ausverkauft');

			const stockA = await pool.query<{ stock: number }>('select stock from products where id = $1', [
				ingredientAId
			]);
			expect(stockA.rows[0].stock).toBe(3); // unangetastet, obwohl A allein gereicht hätte
		} finally {
			client.release();
		}
	});

	it('ist idempotent: derselbe orderId liefert beim zweiten Aufruf dasselbe Ergebnis statt neu zu buchen', async () => {
		const productId = await createProductWithStock(5);
		const client = await pool.connect();
		try {
			const order = orderFor(productId, 1);

			await client.query('begin');
			const first = await bookOrder(client, order);
			await client.query('commit');

			await client.query('begin');
			const second = await bookOrder(client, order);
			await client.query('commit');

			expect(second).toEqual(first);
		} finally {
			client.release();
		}
	});
});
