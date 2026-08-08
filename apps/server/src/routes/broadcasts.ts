import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db.js';
import { eventBus } from '../events/bus.js';

/** Dieselbe "das aktuelle Event"-Konvention wie in menu.ts/orderStatus.ts/printing.ts/admin.ts -- siehe dortige Begründung. */
async function currentEventId(pool: ReturnType<typeof getPool>): Promise<string | null> {
	const { rows } = await pool.query<{ id: string }>('select id from events order by created_at desc limit 1');
	return rows[0]?.id ?? null;
}

/**
 * Broadcast-Nachrichten an alle (Ebene 11, Backlog-Idee): keine
 * Empfänger-Auswahl, kein serverseitiges Gelesen/Ungelesen -- "gelesen"
 * lebt rein clientseitig (siehe broadcast.svelte.ts). Wiederverwendet
 * dasselbe grobkörnige SSE-Muster wie 'orders'/'menu' (events/bus.ts):
 * ein `POST` publiziert nur "es gibt Neues", jeder Client lädt danach
 * seinerseits `GET /broadcasts` neu.
 */
export function registerBroadcastRoutes(app: FastifyInstance) {
	app.get('/broadcasts', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		// Absteigend aus der DB (neueste zuerst, für ein einfaches LIMIT), dann
		// fürs Anzeigen als Chat-Verlauf (älteste zuerst, neueste unten) wieder
		// umgedreht.
		const { rows } = await pool.query<{ id: string; sender_name: string; message: string; created_at: Date }>(
			'select id, sender_name, message, created_at from broadcasts where event_id = $1 order by created_at desc limit 50',
			[eventId]
		);
		return reply.send({
			broadcasts: rows
				.map((r) => ({ id: r.id, senderName: r.sender_name, message: r.message, createdAt: r.created_at.getTime() }))
				.reverse()
		});
	});

	const broadcastBody = z.object({
		senderName: z.string().min(1).max(60),
		message: z.string().min(1).max(500)
	});

	app.post('/broadcasts', async (request, reply) => {
		const body = broadcastBody.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const {
			rows: [row]
		} = await pool.query<{ id: string; created_at: Date }>(
			'insert into broadcasts (event_id, sender_name, message) values ($1, $2, $3) returning id, created_at',
			[eventId, body.data.senderName, body.data.message]
		);
		eventBus.publish({ type: 'broadcast' });
		return reply.code(201).send({ id: row.id, createdAt: row.created_at.getTime() });
	});
}
