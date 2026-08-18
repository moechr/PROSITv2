import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../auth/requireAuth.js';
import { getPool } from '../db.js';
import { commitAndPublish, discardPendingEvents } from '../events/bus.js';
import { logAction } from '../logging/actionLog.js';
import { appendOrderLines, bookOrder, UnknownOrderError, UnknownTableError } from '../orders/bookOrder.js';

const orderLineSchema = z.object({
	id: z.string().uuid(),
	productId: z.string().uuid(),
	name: z.string().min(1),
	price: z.number().nonnegative(),
	qty: z.number().int().positive(),
	note: z.string().nullish(),
	priceOverride: z.number().nonnegative().nullish()
});

const orderSchema = z.object({
	id: z.string().uuid(),
	tableId: z.string().uuid(),
	staffId: z.string().uuid().nullish(),
	waiterName: z.string().nullish(),
	lines: z.array(orderLineSchema).min(1)
});

export function registerOrderRoutes(app: FastifyInstance) {
	/**
	 * Einzige gate'te Route in diesem Trial (siehe requireAuth.ts) -- die
	 * aussagekräftigste Stichprobe: hier entsteht die Bestellung, hier lohnt
	 * sich am meisten, dass "wer" nicht länger ein reiner Client-Claim ist.
	 * `waiterName` kommt deshalb NICHT mehr aus dem Request-Body, sondern aus
	 * dem geprüften Token (`request.staffAuth.name`) -- ein manipulierter
	 * Client könnte sich bisher als beliebige andere Person ausgeben.
	 */
	app.post('/orders', { preHandler: requireAuth }, async (request, reply) => {
		const parsed = orderSchema.safeParse(request.body);
		if (!parsed.success) {
			return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
		}
		const staffAuth = request.staffAuth!; // requireAuth beendet die Anfrage sonst schon vorher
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
			const { rows: tableRows } = await pool.query<{ display_name: string }>(
				'select display_name from tables where id = $1',
				[order.tableId]
			);
			const gebucht = results.filter((r) => r.result === 'gebucht').length;
			const ausverkauft = results.length - gebucht;
			logAction('bestellt', {
				staff: staffAuth.name,
				table: tableRows[0]?.display_name,
				qty: order.lines.length,
				product: order.lines.length === 1 ? order.lines[0].name : 'Positionen',
				detail: ausverkauft > 0 ? `${ausverkauft}× ausverkauft` : undefined
			});

			return reply.code(201).send({ orderId: order.id, lines: results });
		} catch (err) {
			await client.query('rollback');
			discardPendingEvents(client);
			if (err instanceof UnknownTableError) {
				return reply.code(404).send({ error: 'unknown_table', message: err.message });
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
				return reply.code(404).send({ error: 'unknown_order', message: err.message });
			}
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
	});
}
