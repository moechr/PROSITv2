import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db.js';
import { commitAndPublish, discardPendingEvents } from '../events/bus.js';
import { bookOrder, UnknownTableError } from '../orders/bookOrder.js';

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
	app.post('/orders', async (request, reply) => {
		const parsed = orderSchema.safeParse(request.body);
		if (!parsed.success) {
			return reply.code(400).send({ error: 'invalid_body', details: parsed.error.flatten() });
		}

		const pool = getPool();
		const client = await pool.connect();
		try {
			await client.query('begin');
			const results = await bookOrder(client, parsed.data);
			await commitAndPublish(client);
			return reply.code(201).send({ orderId: parsed.data.id, lines: results });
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
}
