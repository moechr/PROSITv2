import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db.js';
import { computeRemainingStock } from '../menu/availability.js';

/**
 * Ein deployter Server bedient genau ein laufendes Fest (Ebene 11:
 * Event-Profil wird vorab importiert) — deshalb kein Event-Picker im
 * Frontend nötig, "das aktuelle Event" ist schlicht das zuletzt angelegte.
 * Mehrere gleichzeitig aktive Events sind kein Use-Case dieser Architektur.
 */
async function currentEventId(pool: ReturnType<typeof getPool>): Promise<string | null> {
	const { rows } = await pool.query<{ id: string }>('select id from events order by created_at desc limit 1');
	return rows[0]?.id ?? null;
}

export function registerMenuRoutes(app: FastifyInstance) {
	app.get('/menu', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const [products, edges, stations] = await Promise.all([
			pool.query<{
				id: string;
				name: string;
				category: string;
				price: string;
				stock: number | null;
				is_pseudo: boolean;
				avg_prep_seconds: string | null;
			}>(
				'select id, name, category, price, stock, is_pseudo, avg_prep_seconds from products where event_id = $1 order by sort_order, name',
				[eventId]
			),
			pool.query<{ product_id: string; ingredient_id: string }>(
				`select pi.product_id, pi.ingredient_id from product_ingredients pi
				 join products p on p.id = pi.product_id where p.event_id = $1`,
				[eventId]
			),
			pool.query<{ product_id: string; station_id: string }>(
				`select ps.product_id, ps.station_id from product_stations ps
				 join products p on p.id = ps.product_id where p.event_id = $1`,
				[eventId]
			)
		]);

		// Rohe Stückzahl statt nur eines booleschen "verfügbar" — der Kellner soll
		// beim Bestellen schon sehen, wie knapp es wird, nicht erst wenn es 0 ist.
		const remaining = computeRemainingStock(
			products.rows.map((p) => ({ id: p.id, stock: p.stock })),
			edges.rows.map((e) => ({ productId: e.product_id, ingredientId: e.ingredient_id }))
		);
		const stationByProduct = new Map<string, string>();
		for (const row of stations.rows) {
			if (!stationByProduct.has(row.product_id)) stationByProduct.set(row.product_id, row.station_id);
		}

		const visible = products.rows
			.filter((p) => !p.is_pseudo)
			.map((p) => {
				// Achtung: `?? null` statt `?? 0` — ein echtes `null` (unbegrenzt) ist
				// hier ein legitimer Wert, kein "fehlt", und darf nicht zu 0
				// (ausverkauft) verfälscht werden. `??` behandelt beide gleich, deshalb
				// nicht `?? 0`. `undefined` (Map hat gar keinen Eintrag) kommt in der
				// Praxis nie vor, da computeRemainingStock für jedes Eingabeprodukt
				// einen Eintrag setzt.
				const stock = remaining.get(p.id) ?? null;
				return {
					id: p.id,
					name: p.name,
					category: p.category,
					price: Number(p.price),
					available: stock === null || stock > 0,
					stock,
					stationId: stationByProduct.get(p.id) ?? null,
					// Ebene 7 "geschätzte Wartezeit pro Gericht" -- null, solange noch
					// nie eine Position dieses Produkts abgeschlossen wurde.
					avgPrepSeconds: p.avg_prep_seconds === null ? null : Number(p.avg_prep_seconds)
				};
			});

		return reply.send({ products: visible });
	});

	app.get('/sitzplan', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const [rooms, tables] = await Promise.all([
			pool.query<{ id: string; label: string }>(
				'select id, label from rooms where event_id = $1 order by sort_order, label',
				[eventId]
			),
			pool.query<{ id: string; room_id: string; label: string; table_number: number | null; billing_mode: string }>(
				'select id, room_id, label, table_number, billing_mode from tables where event_id = $1 order by table_number nulls last, label',
				[eventId]
			)
		]);

		const tablesByRoom = new Map<string, typeof tables.rows>();
		for (const table of tables.rows) {
			const list = tablesByRoom.get(table.room_id);
			if (list) list.push(table);
			else tablesByRoom.set(table.room_id, [table]);
		}

		const result = rooms.rows.map((room) => ({
			id: room.id,
			label: room.label,
			tables: (tablesByRoom.get(room.id) ?? []).map((t) => ({
				id: t.id,
				label: t.label,
				tableNumber: t.table_number,
				billingMode: t.billing_mode
			}))
		}));

		return reply.send({ rooms: result });
	});

	app.get('/stations', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const { rows } = await pool.query<{ id: string; name: string; print_timing: string; print_instance_id: string | null }>(
			'select id, name, print_timing, print_instance_id from stations where event_id = $1 order by sort_order, name',
			[eventId]
		);
		return reply.send({
			stations: rows.map((s) => ({
				id: s.id,
				name: s.name,
				printTiming: s.print_timing,
				printInstanceId: s.print_instance_id
			}))
		});
	});

	/**
	 * Umschalter für die Sofortabrechnung (Ebene 1): "Flag am Tisch", kein
	 * eigenes Admin-UI dafür nötig — der Kellner stellt einen Tisch/Stand
	 * selbst um, direkt aus der Tischansicht heraus. Wirkt sich nur auf
	 * künftige Bestellungen aus (löst kein rückwirkendes Verhalten für schon
	 * offene Positionen aus).
	 */
	app.patch('/tables/:tableId/billing-mode', async (request, reply) => {
		const params = z.object({ tableId: z.string().uuid() }).safeParse(request.params);
		const body = z.object({ billingMode: z.enum(['tab', 'sofort']) }).safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rowCount } = await pool.query('update tables set billing_mode = $2 where id = $1', [
			params.data.tableId,
			body.data.billingMode
		]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });

		return reply.send({ tableId: params.data.tableId, billingMode: body.data.billingMode });
	});
}
