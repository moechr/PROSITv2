import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db.js';
import { commitAndPublish, discardPendingEvents } from '../events/bus.js';
import { logAction } from '../logging/actionLog.js';
import { appendOrderLines, bookOrder, UnknownOrderError, UnknownTableError } from '../orders/bookOrder.js';
import { fehlertext } from '../i18n/meldungen.js';

const orderLineSchema = z.object({
	id: z.string().uuid(),
	productId: z.string().uuid(),
	name: z.string().min(1),
	price: z.number().nonnegative(),
	qty: z.number().int().positive(),
	note: z.string().nullish(),
	priceOverride: z.number().nonnegative().nullish(),
	/**
	 * Zusammengestelltes Getränk (Migration 0037) -- die vom Bediener
	 * gewählten Zutaten. Fehlt bzw. leer bei jedem normalen Produkt; dann
	 * gilt weiterhin das feste Rezept (siehe bookOrder.ts).
	 *
	 * Obergrenze bewusst gesetzt: Ein Cocktail hat eine Handvoll Zutaten,
	 * keine hundert -- ohne Grenze wäre das eine offene Tür, über die sich
	 * mit einer einzigen Bestellung beliebig viele Datensätze anlegen ließen.
	 */
	components: z
		.array(z.object({ ingredientId: z.string().uuid(), qty: z.number().int().positive().max(99) }))
		.max(30)
		.nullish()
});

const orderSchema = z.object({
	id: z.string().uuid(),
	tableId: z.string().uuid(),
	staffId: z.string().uuid().nullish(),
	waiterName: z.string().nullish(),
	lines: z.array(orderLineSchema).min(1)
});

export function registerOrderRoutes(app: FastifyInstance) {
	app.post('/orders', async (request, reply) => {
		const parsed = orderSchema.safeParse(request.body);
		if (!parsed.success) {
			return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
		}

		/**
		 * "Wer hat bestellt" kommt aus dem geprüften Token, NICHT aus dem
		 * Request-Body (Ebene 11, Anmeldung). Vorher war `waiterName` ein
		 * reiner Client-Claim -- ein manipulierter Client konnte auf einen
		 * beliebigen anderen Namen bestellen, und das Transaktionsprotokoll
		 * hätte es genau so festgehalten. Das Feld bleibt im Schema geduldet
		 * (ältere Clients schicken es noch), wird hier aber überschrieben.
		 *
		 * `staffAuth` ist gesetzt, weil der globale Hook diese Route sperrt
		 * (auth/requireAuth.ts) -- ohne gültiges Token käme die Anfrage hier
		 * gar nicht an.
		 */
		const staffAuth = request.staffAuth!;
		const order = { ...parsed.data, waiterName: staffAuth.name, staffId: staffAuth.staffId };

		const pool = getPool();
		const client = await pool.connect();
		try {
			await client.query('begin');
			const results = await bookOrder(client, order);
			await commitAndPublish(client);

			// Nach dem Commit, siehe Kommentar bei logAction() -- der Tisch-Name
			// ist für ein lesbares Protokoll den einen zusätzlichen (schnellen,
			// indizierten) Lookup wert, eine rohe UUID hilft niemandem beim
			// Nachvollziehen.
			//
			// Über `client`, NICHT `pool.query`: Wer seine Verbindung noch hält
			// und eine zweite verlangt, legt unter Last den ganzen Server still.
			// Im Lasttest (2026-10-29) hielten zehn gleichzeitige Bestellungen
			// alle zehn Verbindungen des Pools und warteten jede auf eine elfte --
			// danach bestätigte der Server keine einzige Bestellung mehr.
			const { rows: tableRows } = await client.query<{ display_name: string }>(
				'select display_name from tables where id = $1',
				[parsed.data.tableId]
			);
			const gebucht = results.filter((r) => r.result === 'gebucht').length;
			const ausverkauft = results.length - gebucht;
			logAction('bestellt', {
				staff: parsed.data.waiterName,
				table: tableRows[0]?.display_name,
				qty: parsed.data.lines.length,
				product: parsed.data.lines.length === 1 ? parsed.data.lines[0].name : 'Positionen',
				detail: ausverkauft > 0 ? `${ausverkauft}× ausverkauft` : undefined
			});

			return reply.code(201).send({ orderId: parsed.data.id, lines: results });
		} catch (err) {
			await client.query('rollback');
			discardPendingEvents(client);
			if (err instanceof UnknownTableError) {
				return reply.code(404).send({ error: 'unknown_table', message: fehlertext(request, err) });
			}
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
	});

	/**
	 * Positionen an eine bestehende Bestellung anhängen -- der Ersatzartikel
	 * für etwas Ausverkauftes (hands-on gewünscht, 2026-08-13). Bewusst kein
	 * zweiter `POST /orders`: der Ersatz gehört zum selben Vorgang, sonst
	 * sieht die Ausgabe zwei Bestellungen für einen Tisch und der
	 * Zusammenhang zum Ersetzten ist weg.
	 */
	app.post('/orders/:id/lines', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = z.object({ lines: z.array(orderLineSchema).min(1) }).safeParse(request.body);
		if (!params.success || !body.success) {
			return reply.code(400).send({ error: 'invalid_body' });
		}

		const pool = getPool();
		const client = await pool.connect();
		try {
			await client.query('begin');
			const results = await appendOrderLines(client, params.data.id, body.data.lines);
			await commitAndPublish(client);

			logAction('ersatz_angehaengt', {
				qty: body.data.lines.length,
				product: body.data.lines.length === 1 ? body.data.lines[0].name : 'Positionen',
				detail: `an Bestellung ${params.data.id}`
			});

			return reply.code(201).send({ orderId: params.data.id, lines: results });
		} catch (err) {
			await client.query('rollback');
			discardPendingEvents(client);
			if (err instanceof UnknownOrderError) {
				return reply.code(404).send({ error: 'unknown_order', message: fehlertext(request, err) });
			}
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
	});
}
