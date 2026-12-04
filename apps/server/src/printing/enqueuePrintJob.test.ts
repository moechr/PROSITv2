import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enqueueEntryTickets, enqueuePrintJob, enqueueReprint, enqueueStornoTickets } from './enqueuePrintJob.js';
import { deliverableCondition } from './jobExpiry.js';

/**
 * Deckt ab, wann beim Fertigmarkieren ein Bon entsteht -- und wann bewusst
 * keiner (hands-on geklärt, 2026-08-11).
 *
 * Der Bon ist hier ein Laufzettel: die Bestellung kommt digital herein, wird
 * bearbeitet, und am Ende kommt der Zettel heraus, mit dem der Helfer sie an
 * den richtigen Tisch trägt. Eine Ausgabestelle kann stattdessen rein
 * digital arbeiten (`bon_mode = 'kein'`) -- dann darf gar kein Druckauftrag
 * entstehen, auch wenn ein Drucker zugewiesen ist.
 *
 * Dazu der Arbeitsbon-Modus (`'eingang'`, Migration 0025) samt Storno-Bon.
 */
describe.skipIf(!process.env.DATABASE_URL)('enqueuePrintJob', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let printInstanceId: string;
	let orderId: string;

	beforeAll(async () => {
		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('bon-test') returning id")).rows[0].id;
		printInstanceId = (
			await pool.query<{ id: string }>('insert into print_instances (event_id, name) values ($1, $2) returning id', [
				eventId,
				'Testdrucker'
			])
		).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [eventId, 'Raum'])
		).rows[0].id;
		const tableId = (
			await pool.query<{ id: string }>(
				'insert into tables (event_id, room_id, table_number) values ($1, $2, 1) returning id',
				[eventId, roomId]
			)
		).rows[0].id;
		// `orders.id` hat keinen Default -- sie kommt bewusst vom Client
		// (Idempotenz, siehe bookOrder.ts).
		orderId = randomUUID();
		await pool.query('insert into orders (id, event_id, table_id) values ($1, $2, $3)', [orderId, eventId, tableId]);
	});

	afterAll(async () => {
		// Reihenfolge zwingend: `order_lines.product_id` steht auf `on delete
		// restrict` (siehe menu.ts). Ein blosses "delete from events" scheitert
		// deshalb still am Produkt-Cascade -- und das Test-Event bleibt liegen.
		// Es waere dann sogar das JUENGSTE und damit fuer den ganzen Server
		// "das aktuelle Event" (currentEventId in admin.ts/menu.ts): die Demo
		// zeigte plötzlich Test-Stationen. Real passiert (2026-08-12).
		await pool.query('delete from print_jobs where order_line_id in (select id from order_lines where order_id = $1)', [orderId]);
		await pool.query('delete from order_lines where order_id = $1', [orderId]);
		await pool.query('delete from orders where id = $1', [orderId]);
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	/** Produkt samt eigener Ausgabestelle -- jeder Test bekommt seine eigene, kein geteilter Zustand. */
	async function setup(
		bonMode: 'kein' | 'fertigstellung' | 'eingang',
		withPrinter = true,
		releaseDelaySeconds = 0
	): Promise<string> {
		const stationId = (
			await pool.query<{ id: string }>(
				`insert into stations (event_id, name, bon_mode, print_instance_id, release_delay_seconds)
				 values ($1, $2, $3, $4, $5) returning id`,
				[eventId, `Station-${randomUUID().slice(0, 8)}`, bonMode, withPrinter ? printInstanceId : null, releaseDelaySeconds]
			)
		).rows[0].id;
		const productId = (
			await pool.query<{ id: string }>('insert into products (event_id, name, price) values ($1, $2, 1) returning id', [
				eventId,
				`Produkt-${randomUUID().slice(0, 8)}`
			])
		).rows[0].id;
		await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [productId, stationId]);
		return productId;
	}

	/** Legt eine eigene Bestellzeile an -- für enqueueAndCount()/enqueueReprintAndCount() unten. */
	async function neueZeile(productId: string): Promise<string> {
		// Auch `order_lines.id` kommt vom Client (Warenkorb-Position).
		const lineId = randomUUID();
		await pool.query(
			`insert into order_lines (id, order_id, product_id, product_name, unit_price, qty, result)
			 values ($1, $2, $3, 'x', 1, 1, 'gebucht')`,
			[lineId, orderId, productId]
		);
		return lineId;
	}

	async function enqueueAndCount(productId: string): Promise<number> {
		const lineId = await neueZeile(productId);
		const client = await pool.connect();
		try {
			await client.query('begin');
			await enqueuePrintJob(client, lineId, productId);
			await client.query('commit');
		} finally {
			client.release();
		}
		const { rows } = await pool.query<{ count: string }>('select count(*) from print_jobs where order_line_id = $1', [lineId]);
		return Number(rows[0].count);
	}

	async function enqueueReprintAndCount(productId: string): Promise<number> {
		const lineId = await neueZeile(productId);
		const client = await pool.connect();
		try {
			await client.query('begin');
			await enqueueReprint(client, lineId, productId);
			await client.query('commit');
		} finally {
			client.release();
		}
		const { rows } = await pool.query<{ count: string }>('select count(*) from print_jobs where order_line_id = $1', [lineId]);
		return Number(rows[0].count);
	}

	/**
	 * Der Ungeduld-Fall am ausgeschalteten Drucker (hands-on gemeldet,
	 * 2026-09-06: "es werden aber die bons wiederholt gedruckt").
	 *
	 * Es passiert sichtbar nichts, also drueckt der Helfer noch zweimal --
	 * und sobald der Drucker wieder da ist, kommen drei identische
	 * Laufzettel heraus. Drei Zettel fuer eine Position heisst, dass jemand
	 * dieselbe Bestellung zweimal an den Tisch traegt: schlechter als gar
	 * kein Zettel.
	 */
	describe('Nachdruck bei wartendem Auftrag', () => {
		async function reprint(lineId: string, productId: string) {
			const client = await pool.connect();
			try {
				await client.query('begin');
				const ergebnis = await enqueueReprint(client, lineId, productId);
				await client.query('commit');
				return ergebnis;
			} finally {
				client.release();
			}
		}
		async function anzahl(lineId: string): Promise<number> {
			const { rows } = await pool.query<{ count: string }>(
				'select count(*) from print_jobs where order_line_id = $1',
				[lineId]
			);
			return Number(rows[0].count);
		}

		it('erzeugt keinen zweiten Auftrag, solange der erste noch nicht gedruckt ist', async () => {
			const productId = await setup('fertigstellung');
			const lineId = await neueZeile(productId);

			const erste = await reprint(lineId, productId);
			expect(erste.eingereiht).toBe(1);

			const zweite = await reprint(lineId, productId);
			expect(zweite.eingereiht, 'zweiter Klick darf keinen Bon erzeugen').toBe(0);
			expect(zweite.schonInWarteschlange).toBe(1);
			expect(await anzahl(lineId), 'nach drei Klicks trotzdem genau ein Zettel').toBe(1);

			await reprint(lineId, productId);
			expect(await anzahl(lineId)).toBe(1);
		});

		it('erlaubt einen neuen Nachdruck, sobald der erste tatsaechlich gedruckt ist', async () => {
			// Die Grenze verlaeuft bei "wartet noch", nicht bei "gab es schon
			// mal": Wer nach dem Druck eine zweite Kopie will, bekommt sie.
			const productId = await setup('fertigstellung');
			const lineId = await neueZeile(productId);
			await reprint(lineId, productId);
			await pool.query('update print_jobs set printed_at = now() where order_line_id = $1', [lineId]);

			const nochmal = await reprint(lineId, productId);
			expect(nochmal.eingereiht).toBe(1);
			expect(await anzahl(lineId)).toBe(2);
		});

		it('meldet getrennt, ob ueberhaupt ein Drucker zustaendig ist', async () => {
			// Beide Faelle ergeben "nichts eingereiht", bedeuten aber
			// Verschiedenes: Einrichtungsfehler gegen blosse Geduld. Ohne
			// diese Unterscheidung meldete die Route faelschlich "kein
			// Drucker zustaendig", sobald ein Auftrag noch wartete.
			const ohneDrucker = await setup('fertigstellung', false);
			const lineId = await neueZeile(ohneDrucker);
			const ergebnis = await reprint(lineId, ohneDrucker);
			expect(ergebnis.zustaendig).toBe(0);
			expect(ergebnis.eingereiht).toBe(0);
			expect(ergebnis.schonInWarteschlange).toBe(0);
		});
	});

	it('reiht den Laufzettel ein, wenn die Ausgabestelle drucken soll', async () => {
		expect(await enqueueAndCount(await setup('fertigstellung'))).toBe(1);
	});

	it('reiht NICHTS ein, wenn die Ausgabestelle rein digital arbeitet -- auch mit zugewiesenem Drucker', async () => {
		// Der springende Punkt: der Drucker ist da, es soll trotzdem kein
		// Papier kommen. "Rein digital" ist eine Entscheidung, kein Mangel.
		expect(await enqueueAndCount(await setup('kein'))).toBe(0);
	});

	it('reiht nichts ein, wenn kein Drucker zugewiesen ist -- ohne den Abschluss zu verhindern', async () => {
		expect(await enqueueAndCount(await setup('fertigstellung', false))).toBe(0);
	});

	it('reiht beim Abschließen NICHTS ein, wenn die Station den Arbeitsbon-Modus hat', async () => {
		// Sonst käme der Zettel zweimal: einmal beim Eintreffen, einmal beim
		// Fertigmarkieren.
		expect(await enqueueAndCount(await setup('eingang'))).toBe(0);
	});

	/**
	 * Echter Bug gefunden und behoben (2026-08-17): `/order-lines/:id/reprint`
	 * rief bisher `enqueuePrintJob` direkt auf -- für eine 'eingang'-Station
	 * lieferte das immer 0, die Route meldete fälschlich "kein Drucker
	 * zuständig", obwohl einer zugeordnet war. Sichtbar geworden über zwei
	 * flackernde e2e-Tests, zunächst für eine Race gehalten. `enqueueReprint`
	 * ist der Fix: bewusst OHNE die `bon_mode`-Einschränkung, ein manueller
	 * Nachdruck ist eine bewusste Anforderung unabhängig vom automatischen Weg.
	 */
	describe('enqueueReprint (manueller Nachdruck)', () => {
		it('funktioniert bei einer fertigstellung-Station', async () => {
			expect(await enqueueReprintAndCount(await setup('fertigstellung'))).toBe(1);
		});

		it('funktioniert bei einer eingang-Station -- der eigentliche Bugfix', async () => {
			expect(await enqueueReprintAndCount(await setup('eingang'))).toBe(1);
		});

		it('funktioniert sogar bei einer rein digitalen Station, solange ein Drucker zugeordnet ist', async () => {
			// Ungewöhnliche Konfiguration (Drucker an einer 'kein'-Station), aber
			// kein Grund, eine ausdrückliche Bedienungsanfrage abzulehnen.
			expect(await enqueueReprintAndCount(await setup('kein'))).toBe(1);
		});

		it('reiht nichts ein, wenn kein Drucker zugewiesen ist', async () => {
			expect(await enqueueReprintAndCount(await setup('fertigstellung', false))).toBe(0);
		});
	});

	/** Legt eine Bestellzeile an und reiht die Arbeitsbons der Bestellung ein. */
	async function bookAndEnqueueEntry(productId: string): Promise<string> {
		const lineId = randomUUID();
		await pool.query(
			`insert into order_lines (id, order_id, product_id, product_name, unit_price, qty, result)
			 values ($1, $2, $3, 'x', 1, 1, 'gebucht')`,
			[lineId, orderId, productId]
		);
		const client = await pool.connect();
		try {
			await client.query('begin');
			await enqueueEntryTickets(client, orderId);
			await client.query('commit');
		} finally {
			client.release();
		}
		return lineId;
	}

	async function deliverableCount(lineId: string): Promise<number> {
		const { rows } = await pool.query<{ count: string }>(
			`select count(*) from print_jobs where order_line_id = $1 and ${deliverableCondition()}`,
			[lineId]
		);
		return Number(rows[0].count);
	}

	describe('Arbeitsbon (bon_mode = eingang)', () => {
		it('reiht beim Bestellen ein und liefert sofort aus, wenn es kein Änderungsfenster gibt', async () => {
			const lineId = await bookAndEnqueueEntry(await setup('eingang'));
			expect(await deliverableCount(lineId)).toBe(1);
		});

		it('hält den Bon während des Änderungsfensters zurück', async () => {
			// Der Kern: der Auftrag existiert, darf aber noch nicht heraus --
			// solange darf die Bedienung spurlos stornieren. Ohne diese Sperre
			// folgte auf jeden Storno im Fenster ein Storno-Bon: zwei Zettel
			// für nichts.
			const lineId = await bookAndEnqueueEntry(await setup('eingang', true, 300));
			const { rows } = await pool.query<{ count: string }>(
				'select count(*) from print_jobs where order_line_id = $1',
				[lineId]
			);
			expect(Number(rows[0].count), 'Auftrag wurde gar nicht erst angelegt').toBe(1);
			expect(await deliverableCount(lineId), 'Auftrag ging trotz Änderungsfenster raus').toBe(0);
		});

		it('zieht einen noch nicht gedruckten Bon beim Stornieren einfach zurück', async () => {
			const lineId = await bookAndEnqueueEntry(await setup('eingang', true, 300));
			const client = await pool.connect();
			try {
				await client.query('begin');
				const stornos = await enqueueStornoTickets(client, lineId);
				await client.query('commit');
				// Es kam nie Papier heraus -- also braucht es auch keinen Widerruf.
				expect(stornos).toBe(0);
			} finally {
				client.release();
			}
			const { rows } = await pool.query<{ count: string }>(
				'select count(*) from print_jobs where order_line_id = $1',
				[lineId]
			);
			expect(Number(rows[0].count), 'zurückgezogener Auftrag liegt noch da').toBe(0);
		});

		it('schickt einen Storno-Bon hinterher, wenn der Arbeitsbon schon gedruckt war', async () => {
			const lineId = await bookAndEnqueueEntry(await setup('eingang'));
			// Druck bestätigen -- ab jetzt hängt der Zettel in der Küche.
			await pool.query('update print_jobs set printed_at = now() where order_line_id = $1', [lineId]);

			const client = await pool.connect();
			try {
				await client.query('begin');
				const stornos = await enqueueStornoTickets(client, lineId);
				await client.query('commit');
				expect(stornos).toBe(1);
			} finally {
				client.release();
			}

			const { rows } = await pool.query<{ kind: string }>(
				"select kind from print_jobs where order_line_id = $1 and kind = 'storno'",
				[lineId]
			);
			expect(rows).toHaveLength(1);
		});

		it('erzeugt auch bei mehrfach gedrucktem Bon nur EINEN Storno je Drucker', async () => {
			// Ein nachgedruckter Bon soll nicht zu mehreren Widerrufen führen --
			// einer sagt alles Nötige.
			const lineId = await bookAndEnqueueEntry(await setup('eingang'));
			await pool.query('update print_jobs set printed_at = now() where order_line_id = $1', [lineId]);
			await pool.query(
				`insert into print_jobs (print_instance_id, order_line_id, kind, printed_at)
				 values ($1, $2, 'ticket', now())`,
				[printInstanceId, lineId]
			);

			const client = await pool.connect();
			try {
				await client.query('begin');
				expect(await enqueueStornoTickets(client, lineId)).toBe(1);
				await client.query('commit');
			} finally {
				client.release();
			}
		});
	});

	/**
	 * Sammelzettel beim Direktverkauf (Migration 0048, hands-on: Arbeitsbon je
	 * Teil ODER je Bestellung und Station, "konfigurierbar beide Optionen").
	 * Die Kernfragen: kommt EIN Zettel statt vieler, kommt er zum richtigen
	 * Zeitpunkt, und bleiben Storno/Nachdruck/Ersatzartikel dabei ehrlich.
	 */
	describe('Sammelzettel (Direktverkauf, dv_ticket_mode = sammel)', () => {
		let dvOrderId: string;
		/** Alle hier angelegten Bestellungen -- einzeln abräumen, siehe afterAll ganz oben. */
		const angelegt: string[] = [];

		beforeAll(async () => {
			await pool.query(
				`insert into bon_settings (event_id, dv_ticket_mode) values ($1, 'sammel')
				 on conflict (event_id) do update set dv_ticket_mode = 'sammel'`,
				[eventId]
			);
			const roomId = (
				await pool.query<{ id: string }>(
					'insert into rooms (event_id, label, is_direktverkauf) values ($1, $2, true) returning id',
					[eventId, 'Direktverkauf']
				)
			).rows[0].id;
			const tableId = (
				await pool.query<{ id: string }>(
					'insert into tables (event_id, room_id, table_number, is_direktverkauf) values ($1, $2, 9013, true) returning id',
					[eventId, roomId]
				)
			).rows[0].id;
			dvOrderId = randomUUID();
			await pool.query('insert into orders (id, event_id, table_id) values ($1, $2, $3)', [dvOrderId, eventId, tableId]);
		});

		afterAll(async () => {
			// Dieselbe zwingende Reihenfolge wie ganz oben: übrig gebliebene
			// Positionen hielten sonst das Test-Event fest, und es wäre das
			// jüngste -- für den ganzen Server "das aktuelle Event". Sammelzettel
			// hängen an der Bestellung (order_id) und gehen mit ihr.
			const alle = [dvOrderId, ...angelegt];
			await pool.query(
				'delete from print_jobs where order_line_id in (select id from order_lines where order_id = any($1::uuid[]))',
				[alle]
			);
			await pool.query('delete from order_lines where order_id = any($1::uuid[])', [alle]);
			await pool.query('delete from orders where id = any($1::uuid[])', [alle]);
			await pool.query('delete from bon_settings where event_id = $1', [eventId]);
		});

		/** Jede Prüfung bekommt ihre eigene DV-Bestellung -- sonst sähe die eine die Zettel der anderen. */
		async function neueDvBestellung(): Promise<string> {
			const tableId = (await pool.query<{ table_id: string }>('select table_id from orders where id = $1', [dvOrderId]))
				.rows[0].table_id;
			const id = randomUUID();
			await pool.query('insert into orders (id, event_id, table_id) values ($1, $2, $3)', [id, eventId, tableId]);
			angelegt.push(id);
			return id;
		}

		async function dvZeile(order: string, productId: string, status = 'offen'): Promise<string> {
			const lineId = randomUUID();
			await pool.query(
				`insert into order_lines (id, order_id, product_id, product_name, unit_price, qty, result, status)
				 values ($1, $2, $3, 'x', 1, 1, 'gebucht', $4)`,
				[lineId, order, productId, status]
			);
			return lineId;
		}

		async function inTransaktion<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
			const client = await pool.connect();
			try {
				await client.query('begin');
				const ergebnis = await fn(client);
				await client.query('commit');
				return ergebnis;
			} finally {
				client.release();
			}
		}

		async function auftraege(order: string) {
			const { rows } = await pool.query<{ id: string; kind: string; order_line_ids: string[] | null; station_id: string }>(
				`select id, kind, order_line_ids, station_id from print_jobs
				 where order_id = $1 or order_line_id in (select id from order_lines where order_id = $1)
				 order by created_at`,
				[order]
			);
			return rows;
		}

		/** Zweites Produkt an DERSELBEN Station wie `productId`. */
		async function weiteresProduktGleicheStation(productId: string): Promise<string> {
			const stationId = (
				await pool.query<{ station_id: string }>('select station_id from product_stations where product_id = $1', [
					productId
				])
			).rows[0].station_id;
			const zweites = (
				await pool.query<{ id: string }>('insert into products (event_id, name, price) values ($1, $2, 1) returning id', [
					eventId,
					`Produkt-${randomUUID().slice(0, 8)}`
				])
			).rows[0].id;
			await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [zweites, stationId]);
			return zweites;
		}

		it('Eingang: EIN Zettel mit allen Teilen der Station statt einem je Teil', async () => {
			const bratwurst = await setup('eingang');
			const pommes = await weiteresProduktGleicheStation(bratwurst);
			const order = await neueDvBestellung();
			const zeilen = [await dvZeile(order, bratwurst), await dvZeile(order, bratwurst), await dvZeile(order, pommes)];

			await inTransaktion((c) => enqueueEntryTickets(c, order));

			const jobs = await auftraege(order);
			expect(jobs).toHaveLength(1);
			expect(jobs[0].kind).toBe('sammel');
			expect([...jobs[0].order_line_ids!].sort()).toEqual([...zeilen].sort());
		});

		it('Eingang: je Station ein eigener Zettel', async () => {
			const kueche = await setup('eingang');
			const theke = await setup('eingang');
			const order = await neueDvBestellung();
			await dvZeile(order, kueche);
			await dvZeile(order, theke);

			await inTransaktion((c) => enqueueEntryTickets(c, order));

			const jobs = await auftraege(order);
			expect(jobs.map((j) => j.kind)).toEqual(['sammel', 'sammel']);
			expect(new Set(jobs.map((j) => j.station_id)).size).toBe(2);
		});

		it('Tischbestellungen bleiben auch im Sammelmodus beim Zettel je Teil', async () => {
			const productId = await setup('eingang');
			const lineId = await neueZeile(productId);
			await inTransaktion((c) => enqueueEntryTickets(c, orderId, [lineId]));
			const { rows } = await pool.query<{ kind: string }>('select kind from print_jobs where order_line_id = $1', [lineId]);
			expect(rows.map((r) => r.kind)).toEqual(['ticket']);
		});

		it('Tische mit table_ticket_mode = sammel (Migration 0053): EIN Zettel je Station, unabhängig vom DV-Schalter', async () => {
			await pool.query(
				"update bon_settings set table_ticket_mode = 'sammel', dv_ticket_mode = 'je_position' where event_id = $1",
				[eventId]
			);
			try {
				const bier = await setup('eingang');
				const tischId = (await pool.query<{ table_id: string }>('select table_id from orders where id = $1', [orderId]))
					.rows[0].table_id;
				const order = randomUUID();
				await pool.query('insert into orders (id, event_id, table_id) values ($1, $2, $3)', [order, eventId, tischId]);
				angelegt.push(order);
				const zeilen = [await dvZeile(order, bier), await dvZeile(order, bier), await dvZeile(order, bier)];

				await inTransaktion((c) => enqueueEntryTickets(c, order));

				const jobs = await auftraege(order);
				expect(jobs).toHaveLength(1);
				expect(jobs[0].kind).toBe('sammel');
				expect([...jobs[0].order_line_ids!].sort()).toEqual([...zeilen].sort());

				// Der DV steht jetzt auf "je Teil" -- seine Bestellung bekommt drei Zettel.
				const dv = await neueDvBestellung();
				await dvZeile(dv, bier);
				await dvZeile(dv, bier);
				await inTransaktion((c) => enqueueEntryTickets(c, dv));
				expect((await auftraege(dv)).map((j) => j.kind)).toEqual(['ticket', 'ticket']);
			} finally {
				await pool.query(
					"update bon_settings set table_ticket_mode = 'je_position', dv_ticket_mode = 'sammel' where event_id = $1",
					[eventId]
				);
			}
		});

		it('Fertigstellung: kein Zettel, solange an der Station noch etwas offen ist -- dann einer mit allem', async () => {
			const bratwurst = await setup('fertigstellung');
			const pommes = await weiteresProduktGleicheStation(bratwurst);
			const order = await neueDvBestellung();
			const erste = await dvZeile(order, bratwurst);
			const zweite = await dvZeile(order, pommes);

			await pool.query("update order_lines set status = 'fertig', finished_at = now() where id = $1", [erste]);
			await inTransaktion((c) => enqueuePrintJob(c, erste, bratwurst));
			expect(await auftraege(order), 'Zettel kam, obwohl die Pommes noch fehlen').toHaveLength(0);

			await pool.query("update order_lines set status = 'fertig', finished_at = now() where id = $1", [zweite]);
			await inTransaktion((c) => enqueuePrintJob(c, zweite, pommes));
			const jobs = await auftraege(order);
			expect(jobs).toHaveLength(1);
			expect([...jobs[0].order_line_ids!].sort()).toEqual([erste, zweite].sort());
		});

		it('Fertigstellung: ein später ergänzter Ersatzartikel bekommt seinen eigenen Zettel, ohne die anderen zu wiederholen', async () => {
			const productId = await setup('fertigstellung');
			const order = await neueDvBestellung();
			const erste = await dvZeile(order, productId, 'fertig');
			await inTransaktion((c) => enqueuePrintJob(c, erste, productId));

			const ersatz = await dvZeile(order, productId, 'fertig');
			await inTransaktion((c) => enqueuePrintJob(c, ersatz, productId));

			const jobs = await auftraege(order);
			expect(jobs.map((j) => j.order_line_ids)).toEqual([[erste], [ersatz]]);
		});

		it('Storno vor dem Druck: das Teil fliegt vom Zettel, das letzte Teil nimmt den ganzen Auftrag mit', async () => {
			const productId = await setup('eingang', true, 300);
			const order = await neueDvBestellung();
			const erste = await dvZeile(order, productId);
			const zweite = await dvZeile(order, productId);
			await inTransaktion((c) => enqueueEntryTickets(c, order));

			expect(await inTransaktion((c) => enqueueStornoTickets(c, erste))).toBe(0);
			expect((await auftraege(order)).map((j) => j.order_line_ids)).toEqual([[zweite]]);

			expect(await inTransaktion((c) => enqueueStornoTickets(c, zweite))).toBe(0);
			expect(await auftraege(order), 'leerer Sammelzettel blieb liegen').toHaveLength(0);
		});

		it('Storno nach dem Druck: Storno-Bon für genau das eine Teil', async () => {
			const productId = await setup('eingang');
			const order = await neueDvBestellung();
			const erste = await dvZeile(order, productId);
			await dvZeile(order, productId);
			await inTransaktion((c) => enqueueEntryTickets(c, order));
			await pool.query("update print_jobs set printed_at = now() where order_id = $1 and kind = 'sammel'", [order]);

			expect(await inTransaktion((c) => enqueueStornoTickets(c, erste))).toBe(1);
			const { rows } = await pool.query<{ order_line_id: string }>(
				"select order_line_id from print_jobs where kind = 'storno' and order_line_id = $1",
				[erste]
			);
			expect(rows).toHaveLength(1);
		});

		it('Nachdruck: der ganze Zettel neu, aber kein zweiter, solange einer wartet', async () => {
			const productId = await setup('fertigstellung');
			const order = await neueDvBestellung();
			const erste = await dvZeile(order, productId, 'fertig');
			const zweite = await dvZeile(order, productId, 'fertig');

			const nachdruck = await inTransaktion((c) => enqueueReprint(c, erste, productId));
			expect(nachdruck.eingereiht).toBe(1);
			const jobs = await auftraege(order);
			expect(jobs[0].kind).toBe('sammel');
			expect([...jobs[0].order_line_ids!].sort()).toEqual([erste, zweite].sort());

			const nochmal = await inTransaktion((c) => enqueueReprint(c, zweite, productId));
			expect(nochmal.eingereiht).toBe(0);
			expect(nochmal.schonInWarteschlange).toBe(1);
		});
	});
});
