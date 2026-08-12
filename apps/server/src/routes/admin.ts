import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db.js';
import { eventBus } from '../events/bus.js';

/** Dieselbe "das aktuelle Event"-Konvention wie in menu.ts/orderStatus.ts/printing.ts -- siehe dortige Begründung. */
async function currentEventId(pool: ReturnType<typeof getPool>): Promise<string | null> {
	const { rows } = await pool.query<{ id: string }>('select id from events order by created_at desc limit 1');
	return rows[0]?.id ?? null;
}

/**
 * Verwaltungsbereiche, die weder zur Speisekarte/zum Sitzplan (menu.ts) noch
 * zur Druckwarteschlange (printing.ts) gehören (Ebene 11): Personal,
 * Stationen-Stammdaten (Name/Druckzeitpunkt/Änderungsfenster -- die
 * Drucker-*Zuordnung* einer Station bleibt bewusst in printing.ts, dort
 * schon vorhanden und getestet) und das Event-Profil selbst.
 */
export function registerAdminRoutes(app: FastifyInstance) {
	// ── Personal ──────────────────────────────────────────────────────────
	// Kein Passwort-Hashing, `pin` bleibt Klartext (Projekt-Entscheidung:
	// "kein Kassen-Login", siehe docs/architecture.md) -- dieselbe
	// `staff.pin`-Spalte, die es schon vor diesem Admin-UI gab.

	app.get('/staff', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const { rows } = await pool.query<{ id: string; name: string; role: string; pin: string | null }>(
			'select id, name, role, pin from staff where event_id = $1 order by name',
			[eventId]
		);
		return reply.send({ staff: rows.map((s) => ({ id: s.id, name: s.name, role: s.role, pin: s.pin })) });
	});

	const staffBody = z.object({
		name: z.string().min(1),
		role: z.enum(['kellner', 'station', 'admin']),
		pin: z.string().nullable()
	});

	app.post('/staff', async (request, reply) => {
		const body = staffBody.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const {
			rows: [row]
		} = await pool.query<{ id: string }>('insert into staff (event_id, name, role, pin) values ($1, $2, $3, $4) returning id', [
			eventId,
			body.data.name,
			body.data.role,
			body.data.pin
		]);
		return reply.code(201).send({ id: row.id });
	});

	app.patch('/staff/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = staffBody.safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rowCount } = await pool.query('update staff set name = $2, role = $3, pin = $4 where id = $1', [
			params.data.id,
			body.data.name,
			body.data.role,
			body.data.pin
		]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		return reply.send({ id: params.data.id });
	});

	/** `orders.staff_id`/`order_lines.finished_by`/`cancelled_by` stehen auf `on delete set null` -- unkritisch, kein Vorab-Check wie bei Produkten/Kategorien nötig. */
	app.delete('/staff/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rowCount } = await pool.query('delete from staff where id = $1', [params.data.id]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		return reply.send({ id: params.data.id });
	});

	// ── Stationen (Stammdaten) ───────────────────────────────────────────
	// Druckerzuordnung bleibt in printing.ts (PATCH /stations/:id/print-instance).

	const stationBody = z.object({
		name: z.string().min(1),
		/**
		 * Wann diese Ausgabestelle einen Bon druckt (Migration 0025):
		 * 'kein' rein digital, 'fertigstellung' Laufzettel beim Abschliessen,
		 * 'eingang' Arbeitsbon nach Ablauf des Aenderungsfensters.
		 */
		bonMode: z.enum(['kein', 'fertigstellung', 'eingang']),
		releaseDelaySeconds: z.number().int().min(0)
	});

	app.post('/stations', async (request, reply) => {
		const body = stationBody.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const {
			rows: [row]
		} = await pool.query<{ id: string }>(
			'insert into stations (event_id, name, bon_mode, release_delay_seconds) values ($1, $2, $3, $4) returning id',
			[eventId, body.data.name, body.data.bonMode, body.data.releaseDelaySeconds]
		);
		eventBus.publish({ type: 'menu' });
		return reply.code(201).send({ id: row.id });
	});

	app.patch('/stations/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = stationBody.safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rowCount } = await pool.query(
			'update stations set name = $2, bon_mode = $3, release_delay_seconds = $4 where id = $1',
			[params.data.id, body.data.name, body.data.bonMode, body.data.releaseDelaySeconds]
		);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		eventBus.publish({ type: 'menu' });
		return reply.send({ id: params.data.id });
	});

	/**
	 * `product_stations` steht auf `on delete cascade` -- betroffene Produkte
	 * verlieren also stumm ihre Zuordnung, kein DB-Fehler. Anders als beim
	 * Kategorie-Löschen (wo "ohne Kategorie" ein normaler, harmloser Zustand
	 * ist) bedeutet "kein Station mehr" hier: die Position taucht in KEINER
	 * Stations-Ansicht mehr auf, dauerhaft unsichtbar (derselbe Fall, den der
	 * Guardrail in db/seed.ts abfängt) -- deshalb vorab zählen und der UI für
	 * eine Warnung mitgeben, kein stiller Datenverlust wie beim Zutaten-Bug.
	 */
	app.delete('/stations/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rows: affected } = await pool.query<{ name: string }>(
			`select p.name from product_stations ps join products p on p.id = ps.product_id where ps.station_id = $1`,
			[params.data.id]
		);

		const { rowCount } = await pool.query('delete from stations where id = $1', [params.data.id]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		eventBus.publish({ type: 'menu' });
		return reply.send({ id: params.data.id, unroutedProducts: affected.map((r) => r.name) });
	});

	// ── Event-Profil ─────────────────────────────────────────────────────
	// Ein deployter Server bedient genau ein laufendes Fest (siehe die
	// currentEventId-Konvention oben) -- deshalb PATCH ohne :id, "das
	// aktuelle Event" ist implizit gemeint, genau wie bei jedem GET hier.

	app.get('/event', async (_request, reply) => {
		const pool = getPool();
		const { rows } = await pool.query<{
			id: string;
			name: string;
			hybrid_mode_enabled: boolean;
			sofortabrechnung_enabled: boolean;
			tip_as_change_enabled: boolean;
			grace_hold_enabled: boolean;
			keep_unprinted_visible: boolean;
			confirm_before_payment: boolean;
			direktverkauf_enabled: boolean;
			allow_oversell: boolean;
			prioritize_direktverkauf: boolean;
			table_entry_mode: string;
			pos_kasse_receipt_mode: string;
			pos_kasse_print_instance_id: string | null;
			verwaltung_pin: string | null;
		}>(
			`select id, name, hybrid_mode_enabled, sofortabrechnung_enabled, tip_as_change_enabled,
			        grace_hold_enabled, keep_unprinted_visible, confirm_before_payment, direktverkauf_enabled,
			        allow_oversell, prioritize_direktverkauf, table_entry_mode,
			        pos_kasse_receipt_mode, pos_kasse_print_instance_id, verwaltung_pin
			 from events order by created_at desc limit 1`
		);
		const event = rows[0];
		if (!event) return reply.code(404).send({ error: 'no_event' });
		return reply.send({
			id: event.id,
			name: event.name,
			hybridModeEnabled: event.hybrid_mode_enabled,
			sofortabrechnungEnabled: event.sofortabrechnung_enabled,
			tipAsChangeEnabled: event.tip_as_change_enabled,
			graceHoldEnabled: event.grace_hold_enabled,
			keepUnprintedVisible: event.keep_unprinted_visible,
			confirmBeforePayment: event.confirm_before_payment,
			direktverkaufEnabled: event.direktverkauf_enabled,
			allowOversell: event.allow_oversell,
			prioritizeDirektverkauf: event.prioritize_direktverkauf,
			tableEntryMode: event.table_entry_mode,
			posKasseReceiptMode: event.pos_kasse_receipt_mode,
			posKassePrintInstanceId: event.pos_kasse_print_instance_id,
			// Der PIN selbst geht NIE ans Netz -- jedes Gerät ruft /event ab
			// (catalog.svelte.ts), auch Bedienung/Ausgabe, die nie in die
			// Verwaltung kommen. Nur ob überhaupt einer gesetzt ist.
			verwaltungPinSet: event.verwaltung_pin !== null
		});
	});

	/**
	 * PIN-Sperre fürs Verwaltungsmenü (Ebene 11, hands-on gemeldet,
	 * 2026-08-08: "das verwaltungsmenü soll über eine pin gesperrt sein") --
	 * rein clientseitig durchgesetzt ((verwaltung)/+layout.svelte zeigt sonst
	 * eine Eingabemaske statt der Tabs/Inhalte), kein echter serverseitiger
	 * Schutz der übrigen Admin-Routen (siehe docs/architecture.md "kein
	 * Kassen-Login" -- PROSIT hat bewusst keine Sessions/Tokens). Schützt
	 * gegen zufälligen Zugriff (Neugier, unbeaufsichtigtes Gerät), nicht
	 * gegen jemanden, der gezielt die API selbst anspricht.
	 */
	app.post('/verwaltung-pin/verify', async (request, reply) => {
		const body = z.object({ pin: z.string() }).safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rows } = await pool.query<{ verwaltung_pin: string | null }>(
			'select verwaltung_pin from events order by created_at desc limit 1'
		);
		const stored = rows[0]?.verwaltung_pin ?? null;
		if (stored === null || stored !== body.data.pin) return reply.code(403).send({ ok: false });
		return reply.send({ ok: true });
	});

	/** Setzt/ändert/löscht den Verwaltungs-PIN -- `pin: null` deaktiviert die Sperre wieder. */
	app.patch('/verwaltung-pin', async (request, reply) => {
		const body = z.object({ pin: z.string().min(1).nullable() }).safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		await pool.query('update events set verwaltung_pin = $2 where id = $1', [eventId, body.data.pin]);
		return reply.send({ verwaltungPinSet: body.data.pin !== null });
	});

	/**
	 * Vier vormals geräte-lokale bzw. tischweise Einstellungen wandern hierher
	 * (Ebene 11, hands-on gemeldet, 2026-08-08: "die einstellung aus dem
	 * bezahldialog sollten in die verwaltung. die direktabrechnug soll global
	 * eingestellt werden können und nicht tischweise") -- ein `eventBus`-Publish
	 * ist hier nötig, anders als bei `hybridModeEnabled` bisher schon (dessen
	 * fehlendes Publish ein Altlast-Detail ist): diese vier Felder werden von
	 * jedem angemeldeten Gerät live konsumiert (catalog.svelte.ts), sollen sich
	 * also ohne Neuladen der Seite durchsetzen.
	 */
	app.patch('/event', async (request, reply) => {
		const body = z
			.object({
				name: z.string().min(1),
				hybridModeEnabled: z.boolean(),
				sofortabrechnungEnabled: z.boolean(),
				tipAsChangeEnabled: z.boolean(),
				graceHoldEnabled: z.boolean(),
				keepUnprintedVisible: z.boolean(),
				confirmBeforePayment: z.boolean(),
				direktverkaufEnabled: z.boolean(),
				/** Trotz zu geringem Bestand buchen -- der Bestand laeuft dann ins Negative (Migration 0022). */
				allowOversell: z.boolean(),
				/** Wartende Gäste beim Abarbeiten vorziehen (Migration 0024). */
				prioritizeDirektverkauf: z.boolean(),
				/** Womit die Tischauswahl aufgeht (Migration 0026). */
				tableEntryMode: z.enum(['liste', 'nummer']),
				posKasseReceiptMode: z.enum(['aus', 'pro_station', 'einzelbon']),
				posKassePrintInstanceId: z.string().uuid().nullable()
			})
			.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		await pool.query(
			`update events set name = $2, hybrid_mode_enabled = $3, sofortabrechnung_enabled = $4,
			        tip_as_change_enabled = $5, grace_hold_enabled = $6, keep_unprinted_visible = $7,
			        confirm_before_payment = $8, direktverkauf_enabled = $9, allow_oversell = $10,
			        prioritize_direktverkauf = $11, table_entry_mode = $12,
			        pos_kasse_receipt_mode = $13, pos_kasse_print_instance_id = $14
			 where id = $1`,
			[
				eventId,
				body.data.name,
				body.data.hybridModeEnabled,
				body.data.sofortabrechnungEnabled,
				body.data.tipAsChangeEnabled,
				body.data.graceHoldEnabled,
				body.data.keepUnprintedVisible,
				body.data.confirmBeforePayment,
				body.data.direktverkaufEnabled,
				body.data.allowOversell,
				body.data.prioritizeDirektverkauf,
				body.data.tableEntryMode,
				body.data.posKasseReceiptMode,
				body.data.posKassePrintInstanceId
			]
		);
		eventBus.publish({ type: 'menu' });
		return reply.send({ id: eventId, ...body.data });
	});
}
