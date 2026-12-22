import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db.js';
import { eventBus } from '../events/bus.js';
import { geteilt, GETEILT_MAX_ALTER_MS } from '../events/geteilteAntwort.js';
import { computeRemainingStock } from '../menu/availability.js';
import { computeStationLoad, estimateProductWaitSeconds } from '../menu/waitEstimate.js';
import { meldung } from '../i18n/meldungen.js';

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

/**
 * Postgres-Fehlercode 23503 = foreign_key_violation. Für die Verwaltung
 * (Ebene 11) relevant, weil dort erstmals wirklich gelöscht werden kann, was
 * anderswo `on delete restrict` referenziert (z. B. ein Produkt, das schon
 * bestellt wurde) -- ein sauberer 409 mit verständlicher Meldung statt eines
 * rohen 500, gleiches Prinzip wie die eigenen Fehlerklassen in
 * orders/cancelLine.ts & Co.
 */
function isForeignKeyViolation(err: unknown): boolean {
	return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23503';
}

/** Postgres-Fehlercode 23505 = unique_violation. Hier relevant für `tables`s `unique (event_id, table_number)` (Ebene 1: eventweit eindeutige Tischnummer-Schnelleingabe). */
function isUniqueViolation(err: unknown): boolean {
	return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

/**
 * Ein Produkt mit Zutaten hat keinen eigenen Bestand -- gebucht und
 * zurueckgebucht wird ueber die Blatt-Zutaten (`resolveLeafIngredientIds` in
 * orders/bookOrder.ts). Ein Zahlenwert an so einem Gericht wird nie geprueft
 * und taeuscht deshalb eine Absicherung vor, die es nicht gibt.
 *
 * Real vorgefunden (2026-08-12): "Schnitzel mit Pommes" stand auf 12, ohne
 * dass der Wert je gelesen wurde. Deshalb hier direkt an der Quelle auf null
 * setzen statt sich darauf zu verlassen, dass die Oberflaeche das Feld
 * ausblendet -- die API ist auch ohne sie erreichbar.
 */
export function effectiveStock(stock: number | null, ingredientIds: string[]): number | null {
	return ingredientIds.length > 0 ? null : stock;
}

/**
 * Die Speisekarte, wie jedes Gerät sie lädt -- für alle gleich, deshalb einmal
 * gerechnet und geteilt (events/geteilteAntwort.ts). `null` ohne Fest.
 */
async function speisekarte() {
	const pool = getPool();
	const eventId = await currentEventId(pool);
	if (!eventId) return null;

	const [products, edges, stations, waitData] = await Promise.all([
		pool.query<{
			id: string;
			name: string;
			category_id: string | null;
			price: string;
			stock: number | null;
			is_pseudo: boolean;
			is_mixable: boolean;
			mix_single: boolean;
			avg_prep_seconds: string | null;
		}>(
			'select id, name, category_id, price, stock, is_pseudo, is_mixable, mix_single, avg_prep_seconds from products where event_id = $1 order by sort_order, name',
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
		),
		// Nur für die Kachel gebraucht (`showPrepTimeOnMenu`), aber billig genug
		// (zwei kleine Abfragen, siehe waitEstimate.ts), um sie nicht extra per
		// Schalter abzuschalten -- ein Event ohne Fertigmeldungen liefert einfach
		// leere Maps, estimateProductWaitSeconds() fällt dann für jedes Produkt
		// auf `avgPrepSeconds` zurück.
		computeStationLoad(pool, eventId)
	]);

	// Rohe Stückzahl statt nur eines booleschen "verfügbar" — der Kellner soll
	// beim Bestellen schon sehen, wie knapp es wird, nicht erst wenn es 0 ist.
	const remaining = computeRemainingStock(
		products.rows.map((p) => ({ id: p.id, stock: p.stock })),
		edges.rows.map((e) => ({ productId: e.product_id, ingredientId: e.ingredient_id }))
	);
	// Auswahlliste je zusammenstellbarem Produkt (Migration 0037) -- dieselbe
	// `product_ingredients`-Kantenliste, die bei normalen Produkten das feste
	// Rezept ist, nur anders ausgelegt (siehe Migration).
	const auswahlJeProdukt = new Map<string, string[]>();
	for (const kante of edges.rows) {
		const bisher = auswahlJeProdukt.get(kante.product_id);
		if (bisher) bisher.push(kante.ingredient_id);
		else auswahlJeProdukt.set(kante.product_id, [kante.ingredient_id]);
	}
	const produktJeId = new Map(products.rows.map((p) => [p.id, p]));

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
			const stationId = stationByProduct.get(p.id) ?? null;
			return {
				id: p.id,
				name: p.name,
				categoryId: p.category_id,
				price: Number(p.price),
				available: stock === null || stock > 0,
				stock,
				stationId,
				// Ebene 7 "geschätzte Wartezeit pro Gericht" -- null, solange noch
				// nie eine Position dieses Produkts abgeschlossen wurde. Bleibt für
				// den Auswertungsbericht (buildReportSummary.ts) unverändert.
				avgPrepSeconds: p.avg_prep_seconds === null ? null : Number(p.avg_prep_seconds),
				// Vorausschauend, siehe waitEstimate.ts -- null ohne Station oder
				// ohne verlässliches aktuelles Tempo dieser Station.
				estimatedWaitSeconds: estimateProductWaitSeconds(waitData, stationId),
				/**
				 * Zusammenstellbares Getränk (Migration 0037): Die Bedienung
				 * wählt beim Bestellen aus `choices` aus, statt ein festes
				 * Rezept zu bekommen.
				 *
				 * `choices` steht NUR bei solchen Produkten -- bei einem
				 * normalen Kombiprodukt wäre dieselbe Kantenliste das interne
				 * Rezept und geht die Bedienung nichts an. Restmenge je Zutat
				 * kommt mit, damit eine leere Flasche schon in der Auswahl zu
				 * sehen ist statt erst als Ablehnung nach dem Absenden.
				 */
				isMixable: p.is_mixable,
				mixSingle: p.mix_single,
				choices: p.is_mixable
					? (auswahlJeProdukt.get(p.id) ?? []).map((zutatId) => {
							const zutat = produktJeId.get(zutatId);
							const zutatBestand = remaining.get(zutatId) ?? null;
							return {
								id: zutatId,
								name: zutat?.name ?? zutatId,
								available: zutatBestand === null || zutatBestand > 0,
								stock: zutatBestand
							};
						})
					: undefined
			};
		});

	return { products: visible };
}

export function registerMenuRoutes(app: FastifyInstance) {
	app.get('/menu', async (_request, reply) => {
		const antwort = await geteilt('menu', GETEILT_MAX_ALTER_MS, speisekarte);
		if (!antwort) return reply.code(404).send({ error: 'no_event' });
		return reply.send(antwort);
	});

	/**
	 * Kategorien-Verwaltung (Ebene 11, hands-on gemeldet, 2026-08-08: "eigene
	 * Kategorien-Tabelle mit fester Sortierung" statt reinem Freitext auf
	 * `products.category`, siehe db/migrations/0008_categories.sql) -- leer
	 * anlegbar, umbenennbar, per Auf/Ab-Tausch mit dem direkten Nachbarn neu
	 * sortierbar (kein volles Drag&Drop-Neuindizieren nötig, reicht für die
	 * bei einem Vereinsfest üblichen Handvoll Kategorien).
	 */
	app.get('/categories', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const { rows } = await pool.query<{ id: string; name: string; sort_order: number }>(
			'select id, name, sort_order from categories where event_id = $1 order by sort_order, name',
			[eventId]
		);
		return reply.send({ categories: rows.map((c) => ({ id: c.id, name: c.name, sortOrder: c.sort_order })) });
	});

	app.post('/categories', async (request, reply) => {
		const body = z.object({ name: z.string().min(1) }).safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const {
			rows: [{ max }]
		} = await pool.query<{ max: number | null }>('select max(sort_order) as max from categories where event_id = $1', [
			eventId
		]);
		const {
			rows: [category]
		} = await pool.query<{ id: string }>(
			'insert into categories (event_id, name, sort_order) values ($1, $2, $3) returning id',
			[eventId, body.data.name, (max ?? -1) + 1]
		);
		eventBus.publish({ type: 'menu' });
		return reply.code(201).send({ id: category.id });
	});

	app.patch('/categories/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = z.object({ name: z.string().min(1) }).safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rowCount } = await pool.query('update categories set name = $2 where id = $1', [
			params.data.id,
			body.data.name
		]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		eventBus.publish({ type: 'menu' });
		return reply.send({ id: params.data.id });
	});

	/** Tauscht die Sortierposition mit dem direkten Nachbarn -- schon ganz oben/unten heißt einfach "nichts zu tun", kein Fehler. */
	app.post('/categories/:id/move', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = z.object({ direction: z.enum(['up', 'down']) }).safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const {
			rows: [current]
		} = await pool.query<{ event_id: string; sort_order: number }>(
			'select event_id, sort_order from categories where id = $1',
			[params.data.id]
		);
		if (!current) return reply.code(404).send({ error: 'not_found' });

		const comparator = body.data.direction === 'up' ? '<' : '>';
		const order = body.data.direction === 'up' ? 'desc' : 'asc';
		const {
			rows: [neighbor]
		} = await pool.query<{ id: string; sort_order: number }>(
			`select id, sort_order from categories where event_id = $1 and sort_order ${comparator} $2 order by sort_order ${order} limit 1`,
			[current.event_id, current.sort_order]
		);
		if (!neighbor) return reply.send({ id: params.data.id });

		const client = await pool.connect();
		try {
			await client.query('begin');
			await client.query('update categories set sort_order = $2 where id = $1', [params.data.id, neighbor.sort_order]);
			await client.query('update categories set sort_order = $2 where id = $1', [neighbor.id, current.sort_order]);
			await client.query('commit');
			eventBus.publish({ type: 'menu' });
			return reply.send({ id: params.data.id });
		} catch (err) {
			await client.query('rollback');
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
	});

	/**
	 * Ganze Reihenfolge auf einmal, fürs Ziehen am Anfasser. Bewusst
	 * nachsichtig: Was in `ids` fehlt (auf einem anderen Gerät gerade erst
	 * angelegt), bleibt in seiner bisherigen Folge dahinter; fremde ids
	 * bewirken nichts.
	 */
	app.post('/categories/order', async (request, reply) => {
		const body = z.object({ ids: z.array(z.string().uuid()).min(1).max(1000) }).safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		await pool.query(
			`with ranked as (
				select id, row_number() over (order by array_position($2::uuid[], id) nulls last, sort_order, name) - 1 as rn
				from categories
				where event_id = $1
			)
			update categories c set sort_order = ranked.rn
			from ranked
			where c.id = ranked.id`,
			[eventId, body.data.ids]
		);
		eventBus.publish({ type: 'menu' });
		return reply.send({ ok: true });
	});

	/** `products.category_id … on delete set null` -- betroffene Produkte werden "ohne Kategorie" statt dass das Löschen blockiert, kein Vorab-Check nötig (anders als beim Löschen einer noch als Zutat verwendeten Produkt-Zeile weiter unten). */
	app.delete('/categories/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rowCount } = await pool.query('delete from categories where id = $1', [params.data.id]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		eventBus.publish({ type: 'menu' });
		return reply.send({ id: params.data.id });
	});

	app.get('/sitzplan', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const [rooms, tables] = await Promise.all([
			// is_direktverkauf-Raum (Ebene 11) bewusst ausgeblendet -- kein
			// normaler Tisch zum Bedienen, wird ausschließlich automatisch von
			// routes/direktverkauf.ts verwaltet (siehe dort).
			pool.query<{ id: string; label: string }>(
				'select id, label from rooms where event_id = $1 and not is_direktverkauf order by sort_order, label',
				[eventId]
			),
			// display_name ist eine generierte Spalte (0011_table_number_primary.sql)
			// -- eine Quelle der Wahrheit für "Tisch N" bzw. "Tisch N · Alias", von
			// hier bis zum Bon/zur Abarbeitung überall identisch. alias/tableNumber
			// zusätzlich roh mitgegeben, weil die Tischverwaltung sie einzeln
			// bearbeitbar braucht (siehe POST/PATCH /tables unten).
			pool.query<{ id: string; room_id: string; alias: string | null; table_number: number; display_name: string }>(
				'select id, room_id, alias, table_number, display_name from tables where event_id = $1 order by table_number',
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
				alias: t.alias,
				tableNumber: t.table_number,
				displayName: t.display_name
			}))
		}));

		return reply.send({ rooms: result });
	});

	// ── Räume & Tische (Ebene 11) ────────────────────────────────────────
	// Entspricht OrderSprinters "Raumplan". `PATCH
	// /tables/:tableId/billing-mode` (weiter unten) bleibt unverändert und
	// weiterhin der einzige Weg, den Abrechnungsmodus umzuschalten -- hier nur
	// Stammdaten (Label/Tischnummer/Raum-Zuordnung).

	const roomBody = z.object({ label: z.string().min(1) });

	app.post('/rooms', async (request, reply) => {
		const body = roomBody.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const {
			rows: [{ next_order }]
		} = await pool.query<{ next_order: number }>(
			'select coalesce(max(sort_order), -1) + 1 as next_order from rooms where event_id = $1',
			[eventId]
		);
		const {
			rows: [row]
		} = await pool.query<{ id: string }>('insert into rooms (event_id, label, sort_order) values ($1, $2, $3) returning id', [
			eventId,
			body.data.label,
			next_order
		]);
		eventBus.publish({ type: 'menu' });
		return reply.code(201).send({ id: row.id });
	});

	app.patch('/rooms/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = roomBody.safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rowCount } = await pool.query('update rooms set label = $2 where id = $1', [params.data.id, body.data.label]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		eventBus.publish({ type: 'menu' });
		return reply.send({ id: params.data.id });
	});

	/**
	 * `tables.room_id … on delete cascade` UND `orders.table_id … on delete
	 * cascade` (seit 0004_teardown_cascade.sql) -- ein Raum mit Tischen, die
	 * schon Bestellungen haben, würde beim Löschen also nicht nur die Tische,
	 * sondern durchkaskadierend auch deren komplette Bestellhistorie
	 * mitreißen, ganz ohne Fehler (dieselbe Cascade-Falle wie bei
	 * DELETE /products/:id, siehe dortiger Kommentar). Deshalb: vorab prüfen,
	 * ob irgendein Tisch dieses Raums schon Bestellungen hat, und wenn ja,
	 * das Löschen blockieren statt still Historie zu vernichten.
	 */
	app.delete('/rooms/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rows: withHistory } = await pool.query<{ display_name: string }>(
			`select distinct t.display_name from tables t join orders o on o.table_id = t.id where t.room_id = $1`,
			[params.data.id]
		);
		if (withHistory.length > 0) {
			return reply.code(409).send({
				error: 'has_history',
				message: meldung(request, 'raum.hatHistorie', { tische: withHistory.map((r) => r.display_name).join(', ') })
			});
		}

		const { rows: tables } = await pool.query<{ display_name: string }>('select display_name from tables where room_id = $1', [
			params.data.id
		]);

		const { rowCount } = await pool.query('delete from rooms where id = $1', [params.data.id]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		eventBus.publish({ type: 'menu' });
		return reply.send({ id: params.data.id, removedTables: tables.map((t) => t.display_name) });
	});

	/**
	 * `alias` ist bewusst optional (leer/`null` = kein Alias, es zählt nur die
	 * Tischnummer) -- `tableNumber` dagegen ist jetzt Pflicht (Ebene 11,
	 * hands-on gemeldet, 2026-08-08: "Die Tischnummer sollte ... überall das
	 * präsente sein... Basis soll überall die tischnummer sein"), vorher war
	 * es umgekehrt (label Pflicht, Tischnummer optional).
	 */
	const tableBody = z.object({
		roomId: z.string().uuid(),
		alias: z.string().trim().min(1).nullable(),
		tableNumber: z.number().int().min(1)
	});

	app.post('/tables', async (request, reply) => {
		const body = tableBody.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		try {
			const {
				rows: [row]
			} = await pool.query<{ id: string }>(
				'insert into tables (event_id, room_id, alias, table_number) values ($1, $2, $3, $4) returning id',
				[eventId, body.data.roomId, body.data.alias, body.data.tableNumber]
			);
			eventBus.publish({ type: 'menu' });
			return reply.code(201).send({ id: row.id });
		} catch (err) {
			if (isUniqueViolation(err)) {
				return reply.code(409).send({ error: 'table_number_taken', message: meldung(request, 'tisch.nummerVergeben') });
			}
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		}
	});

	app.patch('/tables/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = tableBody.safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		try {
			const { rowCount } = await pool.query(
				'update tables set room_id = $2, alias = $3, table_number = $4 where id = $1',
				[params.data.id, body.data.roomId, body.data.alias, body.data.tableNumber]
			);
			if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
			eventBus.publish({ type: 'menu' });
			return reply.send({ id: params.data.id });
		} catch (err) {
			if (isUniqueViolation(err)) {
				return reply.code(409).send({ error: 'table_number_taken', message: meldung(request, 'tisch.nummerVergeben') });
			}
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		}
	});

	/**
	 * Tische im Reihe/Tisch-Schema in einem Rutsch erzeugen (Ebene 11,
	 * hands-on gemeldet, 2026-08-08: "beim vereinsfeest werden z.B. bei den
	 * zehner/hunderter stellen die reihen angegeben und die einerstelle ist
	 * dann der tisch der reihe" -- die Tischnummer selbst kodiert die Reihe,
	 * kein eigenes "Reihe"-Datenmodell nötig). Die Liste der Tischnummern
	 * wird clientseitig aus Reihe-von/-bis × Tische-pro-Reihe errechnet
	 * (raeume/+page.svelte) -- diese Route nimmt nur noch die fertige Liste
	 * entgegen und fügt sie ein. Kein Alias nötig -- die Tischnummer selbst
	 * ist die primäre, vollständige Bezeichnung (Ebene 11, hands-on gemeldet:
	 * "Basis soll überall die tischnummer sein"). `on conflict do nothing`
	 * statt die ganze Anfrage bei der ersten Kollision abzubrechen: praktisch
	 * für wiederholtes "noch ein paar Reihen dazu", ohne vorher genau prüfen
	 * zu müssen, was schon existiert -- `skipped` meldet der UI, was
	 * übersprungen wurde, damit das kein stiller Vorgang bleibt.
	 */
	app.post('/tables/bulk', async (request, reply) => {
		const body = z
			.object({
				roomId: z.string().uuid(),
				tableNumbers: z.array(z.number().int().min(1)).min(1).max(500)
			})
			.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const values: unknown[] = [];
		const placeholders = body.data.tableNumbers
			.map((n, i) => {
				values.push(eventId, body.data.roomId, n);
				const base = i * 3;
				return `($${base + 1}, $${base + 2}, $${base + 3})`;
			})
			.join(', ');

		const { rows: inserted } = await pool.query<{ table_number: number }>(
			`insert into tables (event_id, room_id, table_number) values ${placeholders}
			 on conflict (event_id, table_number) do nothing
			 returning table_number`,
			values
		);
		const insertedNumbers = new Set(inserted.map((r) => r.table_number));
		const skipped = body.data.tableNumbers.filter((n) => !insertedNumbers.has(n));

		if (inserted.length > 0) eventBus.publish({ type: 'menu' });
		return reply.code(201).send({ created: inserted.length, skipped });
	});

	/** Gleiche Cascade-Falle wie oben bei den Räumen (`orders.table_id … on delete cascade`) -- vorab prüfen statt auf einen nie eintretenden 23503 zu warten. */
	app.delete('/tables/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rows: history } = await pool.query('select 1 from orders where table_id = $1 limit 1', [params.data.id]);
		if (history.length > 0) {
			return reply.code(409).send({
				error: 'has_history',
				message: meldung(request, 'tisch.hatHistorie')
			});
		}

		const { rowCount } = await pool.query('delete from tables where id = $1', [params.data.id]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		eventBus.publish({ type: 'menu' });
		return reply.send({ id: params.data.id });
	});

	app.get('/stations', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const { rows } = await pool.query<{
			id: string;
			name: string;
			bon_mode: string;
			print_instance_id: string | null;
			release_delay_seconds: number;
			arbeitsbon_schliesst_ab: boolean;
		}>(
			'select id, name, bon_mode, print_instance_id, release_delay_seconds, arbeitsbon_schliesst_ab from stations where event_id = $1 order by sort_order, name',
			[eventId]
		);
		return reply.send({
			stations: rows.map((s) => ({
				id: s.id,
				name: s.name,
				bonMode: s.bon_mode,
				printInstanceId: s.print_instance_id,
				releaseDelaySeconds: s.release_delay_seconds,
				// Nur bei bonMode 'eingang' wirksam (Migration 0055). Die Bedienung
				// zeigt dort "Bon gedruckt" statt "fertig".
				arbeitsbonSchliesstAb: s.arbeitsbon_schliesst_ab
			}))
		});
	});

	/**
	 * Admin-Sicht auf die Speisekarte (Ebene 11) -- anders als `/menu` oben
	 * OHNE den `!is_pseudo`-Filter (die Verwaltung muss Basis-Zutaten wie
	 * "Currywurst" ja gerade selbst bearbeiten/als Zutat zuweisen können) und
	 * mit den rohen `ingredientIds` statt der für die Bestellansicht schon
	 * aufgelösten Blatt-Verfügbarkeit.
	 */
	app.get('/products', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const [products, edges, stations] = await Promise.all([
			pool.query<{ id: string; name: string; category_id: string | null; price: string; stock: number | null; is_pseudo: boolean; is_mixable: boolean; mix_single: boolean }>(
				'select id, name, category_id, price, stock, is_pseudo, is_mixable, mix_single from products where event_id = $1 order by sort_order, name',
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

		const ingredientsByProduct = new Map<string, string[]>();
		for (const row of edges.rows) {
			const list = ingredientsByProduct.get(row.product_id);
			if (list) list.push(row.ingredient_id);
			else ingredientsByProduct.set(row.product_id, [row.ingredient_id]);
		}
		const stationByProduct = new Map<string, string>();
		for (const row of stations.rows) {
			if (!stationByProduct.has(row.product_id)) stationByProduct.set(row.product_id, row.station_id);
		}

		return reply.send({
			products: products.rows.map((p) => ({
				id: p.id,
				name: p.name,
				categoryId: p.category_id,
				price: Number(p.price),
				stock: p.stock,
				isPseudo: p.is_pseudo,
				isMixable: p.is_mixable,
				mixSingle: p.mix_single,
				stationId: stationByProduct.get(p.id) ?? null,
				ingredientIds: ingredientsByProduct.get(p.id) ?? []
			}))
		});
	});

	/**
	 * Speisekarten-Verwaltung (Ebene 11, aus dem OrderSprinter-Abgleich):
	 * Produkte waren bisher nur über `db/seed.ts` anlegbar. `stationId` ist
	 * hier bewusst ein einzelnes Feld (nicht die volle m:n-Möglichkeit aus
	 * `product_stations`) -- dieselbe Vereinfachung, die `catalog.svelte.ts`
	 * (`Product.stationId`) und `/menu` oben (`stationByProduct`, erster
	 * Treffer gewinnt) bereits fürs Lesen treffen. `ingredientIds` bildet
	 * `product_ingredients` komplett neu (löschen + neu einfügen) statt
	 * diffend zu aktualisieren -- bei der hier üblichen Anzahl (wenige
	 * Zutaten pro Kombiprodukt) unproblematisch einfacher als ein Diff.
	 */
	/**
	 * Komponenten (is_pseudo) sind der Speisekarte bewusst nicht untergeordnet
	 * (hands-on gemeldet, 2026-08-08: "die Komponenten sind übergeordnet ...
	 * darf nichts mit der Speisekarte zu tun haben") -- weder Kategorie noch
	 * Ausgabestelle ergeben für einen reinen Zutaten-Baustein einen Sinn (er
	 * wird nie selbst bestellt/an eine Station geroutet). Der `.transform()`
	 * erzwingt das serverseitig für BEIDE Felder, unabhängig davon, was das
	 * Frontend schickt -- dieselbe "nicht nur der UI vertrauen"-Haltung wie
	 * beim Zutaten-Lösch-Check weiter unten.
	 */
	const productBody = z
		.object({
			name: z.string().min(1),
			categoryId: z.string().uuid().nullable(),
			price: z.number().min(0),
			stock: z.number().int().nullable(),
			stationId: z.string().uuid().nullable(),
			isPseudo: z.boolean(),
			/** Zusammenstellbares Getränk (Migration 0037) -- `ingredientIds` ist dann die Auswahlliste, kein festes Rezept. */
			isMixable: z.boolean().default(false),
			/** Nur eine Auswahl, einfach (Migration 0056). Ohne Angabe bleibt beim Ändern der bisherige Wert. */
			mixSingle: z.boolean().optional(),
			ingredientIds: z.array(z.string().uuid())
		})
		.transform((data) => (data.isPseudo ? { ...data, categoryId: null, stationId: null } : data));

	app.post('/products', async (request, reply) => {
		const body = productBody.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const client = await pool.connect();
		try {
			await client.query('begin');
			// Neues Produkt hängt sich ans Ende seiner Kategorie an (bzw. "ohne
			// Kategorie"), statt wie vorher alle bei sort_order=0 zu kollidieren --
			// sonst würde POST /products/:id/move für ein frisch angelegtes
			// Produkt nie einen eindeutigen Nachbarn finden.
			const {
				rows: [{ next_order }]
			} = await client.query<{ next_order: number }>(
				'select coalesce(max(sort_order), -1) + 1 as next_order from products where event_id = $1 and category_id is not distinct from $2',
				[eventId, body.data.categoryId]
			);
			const {
				rows: [product]
			} = await client.query<{ id: string }>(
				'insert into products (event_id, name, category_id, price, stock, is_pseudo, is_mixable, sort_order, mix_single) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id',
				[
					eventId,
					body.data.name,
					body.data.categoryId,
					body.data.price,
					effectiveStock(body.data.stock, body.data.ingredientIds),
					body.data.isPseudo,
					body.data.isMixable,
					next_order,
					body.data.mixSingle ?? false
				]
			);
			if (body.data.stationId) {
				await client.query('insert into product_stations (product_id, station_id) values ($1, $2)', [
					product.id,
					body.data.stationId
				]);
			}
			for (const ingredientId of body.data.ingredientIds) {
				await client.query('insert into product_ingredients (product_id, ingredient_id) values ($1, $2)', [
					product.id,
					ingredientId
				]);
			}
			await client.query('commit');
			eventBus.publish({ type: 'menu' });
			return reply.code(201).send({ id: product.id });
		} catch (err) {
			await client.query('rollback');
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
	});

	app.patch('/products/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = productBody.safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const client = await pool.connect();
		try {
			await client.query('begin');

			const {
				rows: [existing]
			} = await client.query<{ event_id: string; category_id: string | null }>(
				'select event_id, category_id from products where id = $1',
				[params.data.id]
			);
			if (!existing) {
				await client.query('rollback');
				return reply.code(404).send({ error: 'not_found' });
			}

			// Nur bei einem tatsächlichen Kategoriewechsel ans Ende der neuen
			// Kategorie anhängen (gleiche Begründung wie bei POST /products) --
			// sonst würde jedes bloße Bearbeiten (z. B. nur der Preis) das Produkt
			// unerwartet ans Ende seiner unveränderten Kategorie schieben.
			const categoryChanged = existing.category_id !== body.data.categoryId;
			let sortOrder: number | null = null;
			if (categoryChanged) {
				const {
					rows: [{ next_order }]
				} = await client.query<{ next_order: number }>(
					'select coalesce(max(sort_order), -1) + 1 as next_order from products where event_id = $1 and category_id is not distinct from $2',
					[existing.event_id, body.data.categoryId]
				);
				sortOrder = next_order;
			}

			const { rowCount } = await client.query(
				categoryChanged
					? 'update products set name = $2, category_id = $3, price = $4, stock = $5, is_pseudo = $6, is_mixable = $8, sort_order = $7 where id = $1'
					: 'update products set name = $2, category_id = $3, price = $4, stock = $5, is_pseudo = $6, is_mixable = $7 where id = $1',
				categoryChanged
					? [
							params.data.id,
							body.data.name,
							body.data.categoryId,
							body.data.price,
							effectiveStock(body.data.stock, body.data.ingredientIds),
							body.data.isPseudo,
							sortOrder,
							body.data.isMixable
						]
					: [
							params.data.id,
							body.data.name,
							body.data.categoryId,
							body.data.price,
							effectiveStock(body.data.stock, body.data.ingredientIds),
							body.data.isPseudo,
							body.data.isMixable
						]
			);
			if (rowCount === 0) {
				await client.query('rollback');
				return reply.code(404).send({ error: 'not_found' });
			}
			if (body.data.mixSingle !== undefined) {
				await client.query('update products set mix_single = $2 where id = $1', [params.data.id, body.data.mixSingle]);
			}
			await client.query('delete from product_stations where product_id = $1', [params.data.id]);
			if (body.data.stationId) {
				await client.query('insert into product_stations (product_id, station_id) values ($1, $2)', [
					params.data.id,
					body.data.stationId
				]);
			}
			await client.query('delete from product_ingredients where product_id = $1', [params.data.id]);
			for (const ingredientId of body.data.ingredientIds) {
				await client.query('insert into product_ingredients (product_id, ingredient_id) values ($1, $2)', [
					params.data.id,
					ingredientId
				]);
			}
			await client.query('commit');
			eventBus.publish({ type: 'menu' });
			return reply.send({ id: params.data.id });
		} catch (err) {
			await client.query('rollback');
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
	});

	/**
	 * Verschiebt ein Produkt innerhalb seiner eigenen Kategorie (bzw. "ohne
	 * Kategorie") einen Platz nach oben/unten -- gleiches Auf/Ab-Nachbar-
	 * Tausch-Muster wie `POST /categories/:id/move` oben, hier zusätzlich
	 * `category_id is not distinct from` statt `=`, weil die Kategorie hier
	 * (anders als bei Kategorien selbst) `null` sein kann. Setzt voraus, dass
	 * `sort_order` innerhalb der Kategorie tatsächlich eindeutig ist -- siehe
	 * `0010_products_sort_backfill.sql` sowie das Anhängen-ans-Ende bei
	 * POST/PATCH /products oben.
	 */
	app.post('/products/:id/move', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = z.object({ direction: z.enum(['up', 'down']) }).safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const {
			rows: [current]
		} = await pool.query<{ event_id: string; category_id: string | null; sort_order: number }>(
			'select event_id, category_id, sort_order from products where id = $1',
			[params.data.id]
		);
		if (!current) return reply.code(404).send({ error: 'not_found' });

		const comparator = body.data.direction === 'up' ? '<' : '>';
		const order = body.data.direction === 'up' ? 'desc' : 'asc';
		const {
			rows: [neighbor]
		} = await pool.query<{ id: string; sort_order: number }>(
			`select id, sort_order from products
			 where event_id = $1 and category_id is not distinct from $2 and sort_order ${comparator} $3
			 order by sort_order ${order} limit 1`,
			[current.event_id, current.category_id, current.sort_order]
		);
		if (!neighbor) return reply.send({ id: params.data.id });

		const client = await pool.connect();
		try {
			await client.query('begin');
			await client.query('update products set sort_order = $2 where id = $1', [params.data.id, neighbor.sort_order]);
			await client.query('update products set sort_order = $2 where id = $1', [neighbor.id, current.sort_order]);
			await client.query('commit');
			eventBus.publish({ type: 'menu' });
			return reply.send({ id: params.data.id });
		} catch (err) {
			await client.query('rollback');
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
	});

	/**
	 * Ordnet alle Produkte einer Kategorie (bzw. "ohne Kategorie") in einem
	 * Rutsch alphabetisch neu (Ebene 11, hands-on gemeldet, 2026-08-08: "gerne
	 * auch mit einem button alphabetisch sortieren") -- einzelne Fensterfunktion
	 * statt N einzelner Auf/Ab-Aufrufe.
	 */
	app.post('/products/sort-alphabetical', async (request, reply) => {
		const body = z.object({ categoryId: z.string().uuid().nullable() }).safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		await pool.query(
			`with ranked as (
				select id, row_number() over (order by lower(name)) - 1 as rn
				from products
				where event_id = $1 and category_id is not distinct from $2
			)
			update products p set sort_order = ranked.rn
			from ranked
			where p.id = ranked.id`,
			[eventId, body.data.categoryId]
		);
		eventBus.publish({ type: 'menu' });
		return reply.send({ ok: true });
	});

	/** Wie `/categories/order`, innerhalb einer Kategorie (`null` = ohne Kategorie). */
	app.post('/products/order', async (request, reply) => {
		const body = z
			.object({ categoryId: z.string().uuid().nullable(), ids: z.array(z.string().uuid()).min(1).max(1000) })
			.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		await pool.query(
			`with ranked as (
				select id, row_number() over (order by array_position($3::uuid[], id) nulls last, sort_order, name) - 1 as rn
				from products
				where event_id = $1 and category_id is not distinct from $2
			)
			update products p set sort_order = ranked.rn
			from ranked
			where p.id = ranked.id`,
			[eventId, body.data.categoryId, body.data.ids]
		);
		eventBus.publish({ type: 'menu' });
		return reply.send({ ok: true });
	});

	/**
	 * Scheitert mit 409, wenn das Produkt schon einmal bestellt wurde
	 * (`order_lines.product_id … on delete restrict`, siehe
	 * db/migrations/0001_init.sql) -- ein bereits verkauftes Produkt aus der
	 * Bestellhistorie zu reißen wäre Datenverlust im Audit-Trail (Ebene 3),
	 * kein reiner Aufräumfall. Stattdessen bleibt "Bestand auf 0 setzen" bzw.
	 * Umbenennen der übliche Weg, ein Produkt "verschwinden" zu lassen.
	 *
	 * Zusätzlicher, eigener Vorab-Check auf `product_ingredients.ingredient_id`
	 * (nicht nur ein DB-Fehler wie beim Fall oben): diese FK steht seit
	 * `0003_ingredient_cascade.sql` bewusst auf CASCADE statt RESTRICT (damit
	 * ein komplettes Event-Teardown nicht an referenzierten Zutaten
	 * scheitert), die Migration selbst kündigt an, dass "Ingredient wird noch
	 * gebraucht" dafür eine "Anwendungsvalidierung fürs spätere Admin-UI"
	 * braucht -- genau diese Stelle. Ohne den Check hier würde ein Löschen
	 * schlicht (und ohne jede Fehlermeldung!) die Zutat aus jedem Kombigericht
	 * reißen, das sie referenziert (selbst real so passiert und wieder
	 * repariert, siehe Session-Notiz).
	 */
	app.delete('/products/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rows: usedBy } = await pool.query<{ name: string }>(
			`select p.name from product_ingredients pi join products p on p.id = pi.product_id where pi.ingredient_id = $1`,
			[params.data.id]
		);
		if (usedBy.length > 0) {
			return reply.code(409).send({
				error: 'ingredient_in_use',
				message: meldung(request, 'produkt.alsZutatVerwendet', { produkte: usedBy.map((r) => r.name).join(', ') })
			});
		}

		/**
		 * `order_lines.product_id` steht seit `0004_teardown_cascade.sql` auf
		 * `on delete cascade` (bewusst, damit ein komplettes Event-Löschen
		 * durchkaskadiert) -- ein rohes `delete from products` würde hier also
		 * NICHT mit 23503 scheitern, sondern still echte Bestellhistorie
		 * mitlöschen. Deshalb explizit vorab prüfen statt (wie vorher) auf den
		 * nie eintretenden FK-Fehler zu warten -- derselbe Fehlerklasse wie der
		 * schon behobene Zutaten-Cascade-Bug, hier aber mit echten
		 * Bestelldaten statt nur einer Zutatenliste.
		 */
		const { rows: ordered } = await pool.query('select 1 from order_lines where product_id = $1 limit 1', [params.data.id]);
		if (ordered.length > 0) {
			return reply.code(409).send({
				error: 'in_use',
				message: meldung(request, 'produkt.schonBestellt')
			});
		}

		try {
			const { rowCount } = await pool.query('delete from products where id = $1', [params.data.id]);
			if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
			eventBus.publish({ type: 'menu' });
			return reply.send({ id: params.data.id });
		} catch (err) {
			if (isForeignKeyViolation(err)) {
				return reply.code(409).send({
					error: 'in_use',
					message: meldung(request, 'produkt.schonBestellt')
				});
			}
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		}
	});

	// Sofortabrechnung ist seit Ebene 11 kein Tisch-Flag mehr, sondern eine
	// globale Event-Einstellung (siehe registerAdminRoutes' PATCH /event,
	// hands-on gemeldet 2026-08-08: "die direktabrechnug soll global
	// eingestellt werden können und nicht tischweise") -- kein
	// `PATCH /tables/:tableId/billing-mode` mehr.
}
