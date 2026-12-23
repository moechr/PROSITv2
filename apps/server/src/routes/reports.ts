import type { FastifyInstance } from 'fastify';
import { getPool } from '../db.js';
import { berichtPdf } from '../reports/berichtPdf.js';
import { buildOrdersCsv } from '../reports/buildOrdersCsv.js';
import { buildReportSummary } from '../reports/buildReportSummary.js';
import { buildVerlauf } from '../reports/buildVerlauf.js';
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

	/** Zeitlicher Verlauf und Tische -- eigene Route, damit die Zahlenseite nicht jede Position mitlädt. */
	app.get('/reports/verlauf', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		return reply.send(await buildVerlauf(pool, eventId));
	});

	/** Festbericht als PDF. `?bedienungen=0` lässt Namen und Trinkgeld der Bedienungen weg. */
	app.get<{ Querystring: { bedienungen?: string; sprache?: string } }>('/reports/bericht.pdf', async (request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const [summary, verlauf, { rows }] = await Promise.all([
			buildReportSummary(pool, eventId),
			buildVerlauf(pool, eventId),
			pool.query<{ name: string }>('select name from events where id = $1', [eventId])
		]);
		const pdf = await berichtPdf(summary, verlauf, {
			festname: rows[0]?.name ?? '',
			sprache: request.query.sprache === 'en' ? 'en' : 'de',
			mitBedienungen: request.query.bedienungen !== '0',
			erstellt: new Date()
		});
		reply.header('Content-Type', 'application/pdf');
		reply.header('Content-Disposition', `attachment; filename="prosit-bericht-${ortsDatum()}.pdf"`);
		return reply.send(pdf);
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
