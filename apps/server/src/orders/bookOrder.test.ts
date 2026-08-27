import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendOrderLines, bookOrder, UnknownOrderError, type IncomingOrder } from './bookOrder.js';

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
		// Bestellungen zuerst -- siehe seedDemo.ts für die Begründung
		// (order_line_components.ingredient_id ist `restrict`).
		await pool.query('delete from orders where event_id = $1', [eventId]);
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

	/**
	 * Schatten-Modus der vorausschauenden Wartezeit-Schätzung (Ebene 7,
	 * hands-on gewünscht 2026-08-18) -- die eigentliche Berechnung ist bereits
	 * in menu/waitEstimate.test.ts durchgetestet, hier nur die Verdrahtung:
	 * landet der beim Buchen berechnete Wert tatsächlich auf der neuen Zeile.
	 */
	describe('predicted_wait_seconds (Schatten-Modus)', () => {
		it('bleibt null ohne zugeordnete Station -- nichts zu schätzen', async () => {
			const productId = await createProductWithStock(5);
			const client = await pool.connect();
			try {
				await client.query('begin');
				const [{ lineId }] = await bookOrder(client, orderFor(productId, 1));
				await client.query('commit');

				const { rows } = await pool.query<{ predicted_wait_seconds: number | null }>(
					'select predicted_wait_seconds from order_lines where id = $1',
					[lineId]
				);
				expect(rows[0].predicted_wait_seconds).toBeNull();
			} finally {
				client.release();
			}
		});

		it('speichert eine Schätzung, sobald die Station ein verlässliches Tempo hat', async () => {
			const stationId = (
				await pool.query<{ id: string }>('insert into stations (event_id, name) values ($1, $2) returning id', [
					eventId,
					'Testschätzstation'
				])
			).rows[0].id;
			const productId = await createProductWithStock(50);
			await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [productId, stationId]);

			// Tempo etablieren: zwei Fertigmeldungen im Abstand einer Minute.
			const base = new Date();
			for (const offsetMs of [0, 60_000]) {
				const orderId = randomUUID();
				await pool.query('insert into orders (id, event_id, table_id, created_at) values ($1, $2, $3, $4)', [
					orderId,
					eventId,
					tableId,
					base
				]);
				await pool.query(
					`insert into order_lines (id, order_id, product_id, product_name, unit_price, qty, status, finished_at)
					values ($1, $2, $3, 'x', 1, 1, 'fertig', $4)`,
					[randomUUID(), orderId, productId, new Date(base.getTime() + offsetMs)]
				);
			}

			const client = await pool.connect();
			try {
				await client.query('begin');
				const [{ lineId }] = await bookOrder(client, orderFor(productId, 1));
				await client.query('commit');

				const { rows } = await pool.query<{ predicted_wait_seconds: number | null }>(
					'select predicted_wait_seconds from order_lines where id = $1',
					[lineId]
				);
				expect(rows[0].predicted_wait_seconds).not.toBeNull();
				expect(rows[0].predicted_wait_seconds).toBeGreaterThan(0);
			} finally {
				client.release();
			}
		});
	});

	describe('Ersatzartikel: appendOrderLines', () => {
		/** Legt eine gebuchte Bestellung an und liefert ihre ID. */
		async function bestellungMit(productId: string): Promise<string> {
			const order = orderFor(productId, 1);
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

		async function anhaengen(orderId: string, productId: string, qty = 1) {
			const client = await pool.connect();
			try {
				await client.query('begin');
				const ergebnis = await appendOrderLines(client, orderId, [
					{ id: randomUUID(), productId, name: 'Ersatz', price: 3, qty }
				]);
				await client.query('commit');
				return ergebnis;
			} finally {
				client.release();
			}
		}

		it('hängt den Ersatz an DIESELBE Bestellung, statt eine zweite anzulegen', async () => {
			// Der ganze Punkt: die Ausgabe soll einen Vorgang sehen, nicht zwei.
			const orderId = await bestellungMit(await createProductWithStock(5));
			await anhaengen(orderId, await createProductWithStock(5));

			const { rows } = await pool.query<{ count: string }>(
				'select count(*) from order_lines where order_id = $1',
				[orderId]
			);
			expect(Number(rows[0].count)).toBe(2);
			const bestellungen = await pool.query<{ count: string }>(
				'select count(*) from orders where table_id = $1 and id = $2',
				[tableId, orderId]
			);
			expect(Number(bestellungen.rows[0].count)).toBe(1);
		});

		it('bucht den Ersatz mit derselben Bestandsprüfung -- er kann selbst ausverkauft sein', async () => {
			const orderId = await bestellungMit(await createProductWithStock(5));
			const leer = await createProductWithStock(0);
			expect(await anhaengen(orderId, leer)).toEqual([{ lineId: expect.any(String), result: 'ausverkauft' }]);
		});

		it('markiert die neue Position als nachträglich (added_at), die alten nicht', async () => {
			// Daran hängen beide Fristen: Änderungsfenster der Station und
			// Arbeitsbon. Ohne die Markierung liefen sie ab der ursprünglichen
			// Bestellzeit und wären bei einem Ersatz sofort abgelaufen.
			const orderId = await bestellungMit(await createProductWithStock(5));
			await anhaengen(orderId, await createProductWithStock(5));

			const { rows } = await pool.query<{ added_at: Date | null }>(
				'select added_at from order_lines where order_id = $1 order by added_at nulls first',
				[orderId]
			);
			expect(rows[0].added_at).toBeNull();
			expect(rows[1].added_at).not.toBeNull();
		});

		it('markiert auch die zweite und dritte Einheit einer Position mit Menge > 1', async () => {
			// Eine Zeile mit qty>1 wird serverseitig aufgeteilt; nur die erste
			// behält die Client-ID. Würde added_at nachträglich über diese ID
			// gesetzt, blieben die übrigen Einheiten unmarkiert.
			const orderId = await bestellungMit(await createProductWithStock(5));
			await anhaengen(orderId, await createProductWithStock(5), 3);

			const { rows } = await pool.query<{ count: string }>(
				'select count(*) from order_lines where order_id = $1 and added_at is not null',
				[orderId]
			);
			expect(Number(rows[0].count)).toBe(3);
		});

		it('ist idempotent: derselbe Ersatz zweimal geschickt bucht nur einmal', async () => {
			const orderId = await bestellungMit(await createProductWithStock(5));
			const productId = await createProductWithStock(5);
			const zeile = { id: randomUUID(), productId, name: 'Ersatz', price: 3, qty: 1 };

			const client = await pool.connect();
			try {
				await client.query('begin');
				const erst = await appendOrderLines(client, orderId, [zeile]);
				await client.query('commit');
				await client.query('begin');
				const nochmal = await appendOrderLines(client, orderId, [zeile]);
				await client.query('commit');
				expect(nochmal).toEqual(erst);
			} finally {
				client.release();
			}

			const { rows } = await pool.query<{ count: string }>(
				'select count(*) from order_lines where order_id = $1',
				[orderId]
			);
			expect(Number(rows[0].count)).toBe(2);
		});

		it('lehnt eine unbekannte Bestellung ab, statt sie stillschweigend anzulegen', async () => {
			const client = await pool.connect();
			try {
				await client.query('begin');
				await expect(
					appendOrderLines(client, randomUUID(), [
						{ id: randomUUID(), productId: await createProductWithStock(1), name: 'x', price: 1, qty: 1 }
					])
				).rejects.toThrow(UnknownOrderError);
				await client.query('rollback');
			} finally {
				client.release();
			}
		});
	});
	/**
	 * Zusammengestellte Getränke (Migration 0037, hands-on gewünscht
	 * 2026-08-27). Der heikle Teil ist der Bestand: Anders als beim festen
	 * Rezept zieht hier ab, was die Bedienung GEWÄHLT hat -- und zwar mit der
	 * jeweiligen Menge. Eine frühere Fassung zog über `id = any(...)` pauschal
	 * einmal je Zutat ab; "2x Wodka" hätte damit nur eine Flasche belastet und
	 * der Bestand wäre über den Abend systematisch zu hoch geblieben.
	 */
	describe('zusammengestellte Getränke', () => {
		async function mixProdukt(): Promise<{ id: string; zutatId: string }> {
			const zutatId = (
				await pool.query<{ id: string }>(
					'insert into products (event_id, name, price, stock, is_pseudo) values ($1, $2, 0, 10, true) returning id',
					[eventId, `Mix-Zutat ${randomUUID()}`]
				)
			).rows[0].id;
			const id = (
				await pool.query<{ id: string }>(
					'insert into products (event_id, name, price, is_mixable) values ($1, $2, 7, true) returning id',
					[eventId, `Mixgetränk ${randomUUID()}`]
				)
			).rows[0].id;
			await pool.query('insert into product_ingredients (product_id, ingredient_id) values ($1, $2)', [id, zutatId]);
			return { id, zutatId };
		}

		/** bookOrder erwartet einen Client INNERHALB einer Transaktion (Savepoints) -- gleiche Klammer wie die Tests oben. */
		async function buche(order: IncomingOrder) {
			const client = await pool.connect();
			try {
				await client.query('begin');
				const result = await bookOrder(client, order);
				await client.query('commit');
				return result;
			} finally {
				client.release();
			}
		}

		async function bestand(id: string): Promise<number> {
			const { rows } = await pool.query<{ stock: number }>('select stock from products where id = $1', [id]);
			return rows[0].stock;
		}

		it('zieht jede gewählte Zutat mit IHRER Menge ab, nicht pauschal einmal', async () => {
			const { id, zutatId } = await mixProdukt();
			await buche({
				id: randomUUID(),
				tableId,
				lines: [
					{
						id: randomUUID(),
						productId: id,
						name: 'Mixgetränk',
						price: 7,
						qty: 1,
						components: [{ ingredientId: zutatId, qty: 3 }]
					}
				]
			});
			expect(await bestand(zutatId), '3x gewählt muss 3 abziehen').toBe(7);
		});

		it('multipliziert Zutatenmenge mit der Bestellmenge', async () => {
			const { id, zutatId } = await mixProdukt();
			await buche({
				id: randomUUID(),
				tableId,
				lines: [
					{
						id: randomUUID(),
						productId: id,
						name: 'Mixgetränk',
						price: 7,
						qty: 2,
						components: [{ ingredientId: zutatId, qty: 2 }]
					}
				]
			});
			expect(await bestand(zutatId), '2 Getränke à 2x Zutat = 4').toBe(6);
		});

		it('speichert die Zusammenstellung an JEDER Einheit, nicht nur an der ersten', async () => {
			const { id, zutatId } = await mixProdukt();
			const orderId = randomUUID();
			await buche({
				id: orderId,
				tableId,
				lines: [
					{
						id: randomUUID(),
						productId: id,
						name: 'Mixgetränk',
						price: 7,
						qty: 3,
						components: [{ ingredientId: zutatId, qty: 1 }]
					}
				]
			});
			const { rows } = await pool.query<{ count: string }>(
				`select count(*) from order_line_components olc
				 join order_lines ol on ol.id = olc.order_line_id
				 where ol.order_id = $1`,
				[orderId]
			);
			expect(Number(rows[0].count), 'jede der 3 Einheiten braucht ihre Zutaten').toBe(3);
		});

		it('meldet ausverkauft, wenn die gewählte Menge den Bestand übersteigt', async () => {
			const { id, zutatId } = await mixProdukt();
			await pool.query('update products set stock = 2 where id = $1', [zutatId]);
			const ergebnis = await buche({
				id: randomUUID(),
				tableId,
				lines: [
					{
						id: randomUUID(),
						productId: id,
						name: 'Mixgetränk',
						price: 7,
						qty: 1,
						components: [{ ingredientId: zutatId, qty: 5 }]
					}
				]
			});
			expect(ergebnis[0].result).toBe('ausverkauft');
			expect(await bestand(zutatId), 'abgelehnte Zeile darf nichts abziehen').toBe(2);
		});

		it('lässt ein normales Produkt unverändert -- ohne components gilt weiter das feste Rezept', async () => {
			await pool.query('update products set stock = 5 where id = $1', [ingredientAId]);
			await pool.query('update products set stock = 5 where id = $1', [ingredientBId]);
			await buche({
				id: randomUUID(),
				tableId,
				lines: [{ id: randomUUID(), productId: comboId, name: 'Kombi', price: 6, qty: 1 }]
			});
			expect(await bestand(ingredientAId)).toBe(4);
			expect(await bestand(ingredientBId)).toBe(4);
		});
	});
});
