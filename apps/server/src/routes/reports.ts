import type { FastifyInstance } from 'fastify';
import { getPool } from '../db.js';
import { buildOrdersCsv } from '../reports/buildOrdersCsv.js';
import { buildReportSummary } from '../reports/buildReportSummary.js';
import { ortsDatum } from '../zeit.js';

/** Dieselbe "das aktuelle Event"-Konvention wie in menu.ts/admin.ts/backup.ts -- siehe dortige Begründung. */
async function currentEventId(pool: ReturnType<typeof getPool>): Promise<string | null> {
	const { rows } = await pool.query<{ id: string }>('select id from events order by created_at desc limit 1');
	return rows[0]?.id ?? null;
}

/**
 * Auswertungen auf Abruf (Ebene 11, hands-on gemeldet, 2026-08-08: "ich
 * möchte in Prosit auf wunsch auswertungen machen können... das kann in
 * der verwaltungsseite in einem eigenen reiter sein") -- dünner Route-
 * Wrapper, die eigentliche Logik lebt testbar in reports/buildReportSummary.ts
 * und reports/buildOrdersCsv.ts (gleiches Muster wie backup.ts).
 */
export function registerReportRoutes(app: FastifyInstance) {
	app.get('/reports/summary', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const summary = await buildReportSummary(pool, eventId);
		return reply.send(summary);
	});

	app.get('/reports/orders.csv', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const csv = await buildOrdersCsv(pool, eventId);
		const dateStamp = ortsDatum();
		reply.header('Content-Type', 'text/csv; charset=utf-8');
		reply.header('Content-Disposition', `attachment; filename="prosit-bestellungen-${dateStamp}.csv"`);
		return reply.send(csv);
	});
}
