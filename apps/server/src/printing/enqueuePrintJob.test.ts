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
});
