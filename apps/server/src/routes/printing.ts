import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db.js';
import { eventBus } from '../events/bus.js';
import { buildEscPosBytes } from '../printing/escpos.js';
import { renderPreviewText } from '../printing/escposPreview.js';
import { loadReceiptData, renderReceipt } from '../printing/renderReceipt.js';
import { DEFAULT_BON_SETTINGS, loadBonSettings, loadTicketData, renderTicket, type BonSettings } from '../printing/renderTicket.js';

/** Dieselbe "das aktuelle Event" -Konvention wie in menu.ts/orderStatus.ts -- siehe dortige Begründung. */
async function currentEventId(pool: ReturnType<typeof getPool>): Promise<string | null> {
	const { rows } = await pool.query<{ id: string }>('select id from events order by created_at desc limit 1');
	return rows[0]?.id ?? null;
}

/**
 * Druck-Warteschlange + Bon-Layout (Ebene 8). Modell abgeleitet aus einer
 * echten Analyse von OrderSprinters printserver/printqueue.php (siehe
 * docs/architecture.md) -- server-vermittelte Pull-Warteschlange:
 * `print_instances` ist eine reine Namens-/Routing-Indirektion (beliebig
 * viele Stationen dürfen dieselbe Instanz teilen), ein eigenständiger,
 * lokaler Druck-Client pollt `GET /print-instances/:id/next-jobs` und
 * bestätigt mit `DELETE /print-jobs/:id` -- genau wie javaprinter/printserver
 * das dort tut. Der eigentliche lokale Client (Bytes an eine reale
 * USB/Netzwerk-Drucker-Verbindung senden) ist NICHT Teil dieser Route --
 * hier wird nur die Warteschlange selbst bedient, siehe docs/architecture.md
 * für den offen gebliebenen Rest.
 */
export function registerPrintingRoutes(app: FastifyInstance) {
	app.get('/print-instances', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const { rows } = await pool.query<{ id: string; name: string }>(
			'select id, name from print_instances where event_id = $1 order by name',
			[eventId]
		);
		return reply.send({ printInstances: rows });
	});

	app.post('/print-instances', async (request, reply) => {
		const body = z.object({ name: z.string().min(1) }).safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const { rows } = await pool.query<{ id: string }>(
			'insert into print_instances (event_id, name) values ($1, $2) returning id',
			[eventId, body.data.name]
		);
		return reply.code(201).send({ id: rows[0].id, name: body.data.name });
	});

	app.delete('/print-instances/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		// Stationen, die auf diese Instanz zeigten, verlieren die Zuordnung
		// (on delete set null, siehe Migration) statt selbst gelöscht zu werden --
		// "Drucker entfernt" heißt "keinem Drucker mehr zugeordnet", nicht
		// "Station weg".
		const { rowCount } = await pool.query('delete from print_instances where id = $1', [params.data.id]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		return reply.send({ id: params.data.id });
	});

	/** Ordnet eine Station einem Drucker zu (oder löst die Zuordnung, `printInstanceId: null`). */
	app.patch('/stations/:id/print-instance', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = z.object({ printInstanceId: z.string().uuid().nullable() }).safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rowCount } = await pool.query('update stations set print_instance_id = $2 where id = $1', [
			params.data.id,
			body.data.printInstanceId
		]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		return reply.send({ id: params.data.id, printInstanceId: body.data.printInstanceId });
	});

	/**
	 * Poll-Endpunkt für einen lokalen Druck-Client -- liefert sowohl eine
	 * Klartext-Vorschau (`preview`, auch für den Software-Simulator/die
	 * Admin-Oberfläche nützlich) als auch die fertigen ESC/POS-Bytes
	 * base64-kodiert (`escposBase64`), damit ein realer Client sie ohne
	 * eigene Rendering-Logik direkt an den Drucker weiterreichen kann.
	 */
	app.get('/print-instances/:id/next-jobs', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rows: instanceRows } = await pool.query<{ event_id: string }>(
			'select event_id from print_instances where id = $1',
			[params.data.id]
		);
		if (!instanceRows[0]) return reply.code(404).send({ error: 'not_found' });

		const settings = await loadBonSettings(pool, instanceRows[0].event_id);
		const { rows: jobRows } = await pool.query<{
			id: string;
			order_line_id: string | null;
			order_id: string | null;
			station_id: string | null;
			kind: string;
			created_at: Date;
		}>(
			`select id, order_line_id, order_id, station_id, kind, created_at from print_jobs
			where print_instance_id = $1 and printed_at is null
			order by created_at
			limit 20`,
			[params.data.id]
		);

		const jobs = [];
		for (const job of jobRows) {
			// 'ticket' = Arbeitsbon einer einzelnen Position (Fertigstellung an
			// der Station), 'receipt' = Abholschein einer ganzen Bestellung
			// (Kassieren an der POS-Kasse, siehe renderReceipt.ts) -- beide
			// teilen sich dieselbe Warteschlange/Poll-API, unterscheiden sich
			// nur in Datenquelle und Layout.
			const ops =
				job.kind === 'receipt'
					? await (async () => {
							if (!job.order_id) return null;
							const data = await loadReceiptData(pool, job.order_id, job.station_id);
							return data ? renderReceipt(data, settings) : null;
						})()
					: await (async () => {
							if (!job.order_line_id) return null;
							const data = await loadTicketData(pool, job.order_line_id);
							return data ? renderTicket(data, settings) : null;
						})();
			if (!ops) continue; // Position/Bestellung inzwischen gelöscht (sollte praktisch nie vorkommen) -- Job trotzdem überspringen statt zu crashen.
			jobs.push({
				id: job.id,
				createdAt: job.created_at.getTime(),
				preview: renderPreviewText(ops),
				escposBase64: buildEscPosBytes(ops).toString('base64')
			});
		}

		return reply.send({ jobs });
	});

	app.delete('/print-jobs/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rowCount } = await pool.query('update print_jobs set printed_at = now() where id = $1 and printed_at is null', [
			params.data.id
		]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });

		// Ohne das hier hätte die Station kein Signal, dass sich ihr Druckstatus
		// geändert hat (hands-on gemeldet, 2026-08-05: "der Status des
		// erfolgreichen Drucks wird erst bei einem Reload aktualisiert") --
		// das Bestätigen passiert typischerweise auf einem ANDEREN Gerät (der
		// Verwaltung), die Station selbst weiß von diesem Request nichts, ohne
		// dass hier dasselbe "orders"-Event wie bei jeder anderen
		// Statusänderung ausgelöst wird.
		eventBus.publish({ type: 'orders' });

		return reply.send({ id: params.data.id });
	});

	app.get('/bon-settings', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const settings = await loadBonSettings(pool, eventId);
		return reply.send(settings);
	});

	const bonSettingsBody = z.object({
		headerText: z.string(),
		footerText: z.string(),
		showPrices: z.boolean(),
		showWaiter: z.boolean()
	});

	app.patch('/bon-settings', async (request, reply) => {
		const body = bonSettingsBody.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		await pool.query(
			`insert into bon_settings (event_id, header_text, footer_text, show_prices, show_waiter, updated_at)
			values ($1, $2, $3, $4, $5, now())
			on conflict (event_id) do update set
				header_text = excluded.header_text,
				footer_text = excluded.footer_text,
				show_prices = excluded.show_prices,
				show_waiter = excluded.show_waiter,
				updated_at = now()`,
			[eventId, body.data.headerText, body.data.footerText, body.data.showPrices, body.data.showWaiter]
		);
		return reply.send(body.data);
	});

	/**
	 * Vorschau mit Beispieldaten, ohne eine echte order_line zu brauchen --
	 * für den "wie sieht mein Bon aus"-Effekt beim Bearbeiten der Einstellungen
	 * in der Verwaltung, live bei jeder Änderung, bevor sie gespeichert wird.
	 */
	app.post('/bon-settings/preview', async (request, reply) => {
		const body = bonSettingsBody.partial().safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const settings: BonSettings = { ...DEFAULT_BON_SETTINGS, ...body.data };
		const now = new Date();
		const ops = renderTicket(
			{
				productName: 'Currywurst mit Pommes',
				note: 'extra scharf',
				unitPrice: 6.5,
				tableLabel: 'Tisch 7',
				waiterName: 'Manuel',
				shortLineId: 'A3F2',
				// Beispieldaten ohne echte Position -- "bestellt" ein paar Minuten
				// vor "gedruckt", damit die Vorschau auch zeigt, dass beide Zeiten
				// unterschiedlich sein können, nicht nur zwei identische Stempel.
				orderedAt: new Date(now.getTime() - 6 * 60_000),
				printedAt: now
			},
			settings
		);
		return reply.send({ preview: renderPreviewText(ops) });
	});
}
