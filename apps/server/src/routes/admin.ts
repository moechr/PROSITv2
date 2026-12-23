import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db.js';
import { commitAndPublish, discardPendingEvents, eventBus, publishAfterCommit } from '../events/bus.js';
import { altbestandAbschliessen, nurBonStation } from '../printing/druckAbschluss.js';
import { hashPin, verifyPin } from '../auth/pin.js';
import { fehlversuchMerken, fehlversucheVergessen, gesperrtFuer } from '../auth/pinSperre.js';
import { meldung } from '../i18n/meldungen.js';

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
	// ── Personal & Zugriff ───────────────────────────────────────────────
	/**
	 * Wer welche Ansicht öffnen darf, und optional ein PIN davor (Migration
	 * 0031, hands-on gewünscht 2026-08-16).
	 *
	 * Weiterhin KEINE Sitzung und kein Token: Diese Endpunkte hier bleiben
	 * offen erreichbar, geprüft wird nur, was die Oberfläche anzeigt und
	 * freigibt. Das schützt gegen ein liegen gelassenes Tablet und gegen
	 * Neugier, nicht gegen jemanden, der die API gezielt anspricht -- dieselbe
	 * Einordnung wie beim früheren Verwaltungs-PIN, den das hier ablöst.
	 *
	 * Der PIN selbst verlässt den Server NIE. Nach außen geht nur `pinSet`.
	 * Vorher lieferte `GET /staff` ihn im Klartext an jedes Gerät aus, das die
	 * Personalliste lädt -- also auch an jedes Bedien-Tablet.
	 */
	const ANSICHTEN = ['bedienung', 'kasse', 'station', 'verwaltung'] as const;

	app.get('/staff', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const { rows } = await pool.query<{
			id: string;
			name: string;
			role: string;
			allowed_views: string[];
			pin_hash: string | null;
		}>('select id, name, role, allowed_views, pin_hash from staff where event_id = $1 order by name', [eventId]);
		return reply.send({
			staff: rows.map((s) => ({
				id: s.id,
				name: s.name,
				role: s.role,
				allowedViews: s.allowed_views,
				pinSet: s.pin_hash !== null
			}))
		});
	});

	const staffBody = z.object({
		name: z.string().min(1),
		role: z.enum(['kellner', 'station', 'admin']),
		/**
		 * Leere Liste ist ausdrücklich erlaubt: So lässt sich jemand aussperren,
		 * ohne den Namen zu löschen -- an dem hängen vergangene Bestellungen.
		 */
		allowedViews: z.array(z.enum(ANSICHTEN)).default(['bedienung'])
	});

	/**
	 * Verhindert das Aussperren (hands-on eingewandt, 2026-08-16: "wird
	 * sichergestellt, dass es auch min einen admin gibt, der alles kann/darf?
	 * wegen aussperren").
	 *
	 * Ohne diese Prüfung genügt ein Häkchen zu wenig, und niemand kommt mehr in
	 * die Verwaltung -- also auch nicht mehr dorthin, wo man es zurücknehmen
	 * könnte. Über die offene API ließe sich das zwar reparieren, aber niemand
	 * auf einem Fest sollte dafür `curl` brauchen.
	 *
	 * Geprüft wird das Ergebnis, nicht die Absicht: Es zählt, wie viele Personen
	 * NACH der Änderung noch Verwaltung dürfen. Steht die Zahl schon vorher auf
	 * null (frisch eingespieltes Profil), wird nicht blockiert -- schlimmer
	 * kann es dann nicht werden, und eine Sperre würde nur das Aufräumen
	 * verhindern.
	 */
	async function letzterVerwalter(
		pool: ReturnType<typeof getPool>,
		eventId: string,
		staffId: string,
		behaeltVerwaltung: boolean
	): Promise<boolean> {
		if (behaeltVerwaltung) return false;
		const { rows } = await pool.query<{ id: string }>(
			"select id from staff where event_id = $1 and 'verwaltung' = any(allowed_views)",
			[eventId]
		);
		return rows.length > 0 && rows.every((r) => r.id === staffId);
	}

	app.post('/staff', async (request, reply) => {
		const body = staffBody.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const {
			rows: [row]
		} = await pool.query<{ id: string }>(
			'insert into staff (event_id, name, role, allowed_views) values ($1, $2, $3, $4) returning id',
			[eventId, body.data.name, body.data.role, body.data.allowedViews]
		);
		return reply.code(201).send({ id: row.id });
	});

	app.patch('/staff/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = staffBody.safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (eventId && (await letzterVerwalter(pool, eventId, params.data.id, body.data.allowedViews.includes('verwaltung')))) {
			return reply.code(409).send({
				error: 'last_admin',
				message: meldung(request, 'personal.letzterAdmin')
			});
		}
		const { rowCount } = await pool.query('update staff set name = $2, role = $3, allowed_views = $4 where id = $1', [
			params.data.id,
			body.data.name,
			body.data.role,
			body.data.allowedViews
		]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		return reply.send({ id: params.data.id });
	});

	/** PIN setzen oder entfernen (`pin: null`). Danach steht nur `pinSet` nach außen. */
	app.patch('/staff/:id/pin', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = z.object({ pin: z.string().min(1).nullable() }).safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const hash = body.data.pin === null ? null : await hashPin(body.data.pin);
		const { rowCount } = await pool.query('update staff set pin_hash = $2 where id = $1', [params.data.id, hash]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		return reply.send({ pinSet: hash !== null });
	});

	/**
	 * Prüft den PIN einer Person. Antwortet bewusst nur mit ja/nein und ohne
	 * Begründung -- "diese Person hat gar keinen PIN" wäre eine Auskunft, die
	 * niemand braucht, der den PIN nicht ohnehin kennt.
	 */
	app.post('/staff/:id/verify-pin', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = z.object({ pin: z.string() }).safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		// Dieselbe Bremse wie bei POST /login (siehe auth/pinSperre.ts) -- sonst
		// wäre diese Route der Umweg, um einen PIN doch ungebremst durchzuprobieren.
		const minuten = gesperrtFuer(params.data.id);
		if (minuten !== null) {
			return reply.code(429).send({ ok: false, error: 'pin_locked', message: meldung(request, 'auth.zuVieleVersuche', { minuten }) });
		}

		const pool = getPool();
		const { rows } = await pool.query<{ pin_hash: string | null }>('select pin_hash from staff where id = $1', [
			params.data.id
		]);
		const ok = await verifyPin(body.data.pin, rows[0]?.pin_hash ?? null);
		if (!ok) {
			fehlversuchMerken(params.data.id);
			return reply.code(403).send({ ok: false });
		}
		fehlversucheVergessen(params.data.id);
		return reply.send({ ok: true });
	});

	/** `orders.staff_id`/`order_lines.finished_by`/`cancelled_by` stehen auf `on delete set null` -- unkritisch, kein Vorab-Check wie bei Produkten/Kategorien nötig. */
	app.delete('/staff/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (eventId && (await letzterVerwalter(pool, eventId, params.data.id, false))) {
			return reply.code(409).send({
				error: 'last_admin',
				message: meldung(request, 'personal.letzterAdmin')
			});
		}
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
		releaseDelaySeconds: z.number().int().min(0),
		/**
		 * Nur bei 'eingang': der bestätigte Druck schließt die Position ab
		 * (Migration 0055). Optional, damit ein noch nicht aktualisierter
		 * Client beim Speichern den Haken nicht stillschweigend löscht.
		 */
		arbeitsbonSchliesstAb: z.boolean().optional()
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
			'insert into stations (event_id, name, bon_mode, release_delay_seconds, arbeitsbon_schliesst_ab) values ($1, $2, $3, $4, $5) returning id',
			[eventId, body.data.name, body.data.bonMode, body.data.releaseDelaySeconds, body.data.arbeitsbonSchliesstAb ?? false]
		);
		eventBus.publish({ type: 'menu' });
		return reply.code(201).send({ id: row.id });
	});

	app.patch('/stations/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = stationBody.safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const client = await pool.connect();
		let abgeschlossen = 0;
		try {
			await client.query('begin');
			const { rows: vorher } = await client.query<{ an: boolean }>(
				`select ${nurBonStation('s')} as an from stations s where s.id = $1 for no key update`,
				[params.data.id]
			);
			if (vorher.length === 0) {
				await client.query('rollback');
				return reply.code(404).send({ error: 'not_found' });
			}
			const { rows: nachher } = await client.query<{ an: boolean }>(
				`update stations s set name = $2, bon_mode = $3, release_delay_seconds = $4,
					arbeitsbon_schliesst_ab = coalesce($5, s.arbeitsbon_schliesst_ab)
				 where s.id = $1 returning ${nurBonStation('s')} as an`,
				[params.data.id, body.data.name, body.data.bonMode, body.data.releaseDelaySeconds, body.data.arbeitsbonSchliesstAb ?? null]
			);
			// Beim Einschalten den Altbestand mitnehmen (Entscheidung E6): schon
			// gedruckt, aber noch offen. Die Verwaltung hat vorher gefragt
			// (GET /stations/:id/altbestand).
			if (!vorher[0].an && nachher[0].an) abgeschlossen = await altbestandAbschliessen(client, params.data.id, false);
			publishAfterCommit(client, { type: 'menu' });
			await commitAndPublish(client);
		} catch (err) {
			await client.query('rollback').catch(() => {});
			discardPendingEvents(client);
			throw err;
		} finally {
			client.release();
		}
		return reply.send({ id: params.data.id, abgeschlossen });
	});

	/**
	 * Wie viele Positionen das Einschalten von "Bon gilt als erledigt" sofort
	 * abschließen würde -- für die Rückfrage vor dem Speichern (E6).
	 */
	app.get('/stations/:id/altbestand', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_params' });
		const client = await getPool().connect();
		try {
			return reply.send({ anzahl: await altbestandAbschliessen(client, params.data.id, true) });
		} finally {
			client.release();
		}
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
			show_prep_time_on_menu: boolean;
			price_override_enabled: boolean;
			product_picker_mode: string;
			rundgang_enabled: boolean;
			return_to_tables_after_order: boolean;
			telemetrie_enabled: boolean;
			telemetrie_lauf: string;
		}>(
			`select id, name, sofortabrechnung_enabled, tip_as_change_enabled,
			        grace_hold_enabled, keep_unprinted_visible, confirm_before_payment, direktverkauf_enabled,
			        allow_oversell, prioritize_direktverkauf, table_entry_mode,
			        pos_kasse_receipt_mode, pos_kasse_print_instance_id, show_prep_time_on_menu,
			        price_override_enabled, product_picker_mode, rundgang_enabled,
			        return_to_tables_after_order, telemetrie_enabled, telemetrie_lauf
			 from events order by created_at desc limit 1`
		);
		const event = rows[0];
		if (!event) return reply.code(404).send({ error: 'no_event' });
		return reply.send({
			id: event.id,
			name: event.name,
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
			showPrepTimeOnMenu: event.show_prep_time_on_menu,
			priceOverrideEnabled: event.price_override_enabled,
			productPickerMode: event.product_picker_mode,
			rundgangEnabled: event.rundgang_enabled,
			returnToTablesAfterOrder: event.return_to_tables_after_order,
			telemetrieEnabled: event.telemetrie_enabled,
			// Was die Geräte wirklich steuert: ohne Lauf wird nicht gemessen
			// (ausgeschaltet oder öffentliche Vorführung).
			telemetrieLauf: event.telemetrie_enabled && process.env.PUBLIC_DEMO !== 'true' ? event.telemetrie_lauf : null,
			// Kein DB-Feld, keine Verwaltungs-Einstellung -- reine Server-Umgebungsvariable
			// (siehe routes/demo.ts), deshalb hier nur ausgelesen statt in der obigen
			// Query mitgeführt. Der Client braucht sie nur, um zu wissen, ob der
			// "Demodaten füllen"-Knopf in der Sicherung-Seite überhaupt einen Sinn hat.
			demoModeEnabled: process.env.DEMO_MODE === 'true',
			// Ebenso eine reine Umgebungsvariable (Ebene 12, öffentliche
			// Vorführung, `auth/requireAuth.ts`). Der eigentliche Schutz sitzt
			// dort serverseitig -- hier nur, damit die Verwaltung die
			// entsprechenden Reiter (Personal, Drucker, Geräte, Sicherung) gar
			// nicht erst anzeigt, statt Besucher in eine 403-Meldung laufen zu
			// lassen.
			publicDemoEnabled: process.env.PUBLIC_DEMO === 'true'
		});
	});

	/**
	 * Vier vormals geräte-lokale bzw. tischweise Einstellungen wandern hierher
	 * (Ebene 11, hands-on gemeldet, 2026-08-08: "die einstellung aus dem
	 * bezahldialog sollten in die verwaltung. die direktabrechnug soll global
	 * eingestellt werden können und nicht tischweise") -- ein `eventBus`-Publish
	 * ist hier nötig: diese vier Felder werden von
	 * jedem angemeldeten Gerät live konsumiert (catalog.svelte.ts), sollen sich
	 * also ohne Neuladen der Seite durchsetzen.
	 */
	app.patch('/event', async (request, reply) => {
		const body = z
			.object({
				name: z.string().min(1),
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
				posKassePrintInstanceId: z.string().uuid().nullable(),
				/** Geschätzte Zubereitungsdauer direkt an der Artikel-Kachel (Migration 0034). Default aus. */
				showPrepTimeOnMenu: z.boolean(),
				/** Preis-Override als eigenes Recht (Migration 0043). Default aus -- das Preisfeld wird bei aus gar nicht erst angezeigt. */
				priceOverrideEnabled: z.boolean(),
				/** Kategorie-Kacheln oder Buchstaben-Schnellsuche beim Bestellen/Kassieren (Migration 0045). Default 'kacheln' -- bisheriges Verhalten. */
				productPickerMode: z.enum(['kacheln', 'suche']),
				/** Geführter Rundgang in der Bedienung (Migration 0051). Default an -- siehe dort. */
				rundgangEnabled: z.boolean(),
				/**
				 * Nach dem Abschicken bzw. Abkassieren zurück zur Tischliste
				 * (Migration 0057, Feedback Weihnachtsfeier 2026-12-19). Optional
				 * mit Default AN, damit ein noch nicht aktualisierter Client beim
				 * Speichern nicht mit 400 abprallt.
				 */
				returnToTablesAfterOrder: z.boolean().default(true),
				/** Messung im Betrieb (Migration 0059). Fehlt es (älterer Client), bleibt die Einstellung stehen. */
				telemetrieEnabled: z.boolean().optional()
			})
			.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		await pool.query(
			`update events set name = $2, sofortabrechnung_enabled = $3,
			        tip_as_change_enabled = $4, grace_hold_enabled = $5, keep_unprinted_visible = $6,
			        confirm_before_payment = $7, direktverkauf_enabled = $8, allow_oversell = $9,
			        prioritize_direktverkauf = $10, table_entry_mode = $11,
			        pos_kasse_receipt_mode = $12, pos_kasse_print_instance_id = $13,
			        show_prep_time_on_menu = $14, price_override_enabled = $15,
			        product_picker_mode = $16, rundgang_enabled = $17,
			        return_to_tables_after_order = $18,
			        telemetrie_enabled = coalesce($19, telemetrie_enabled)
			 where id = $1`,
			[
				eventId,
				body.data.name,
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
				body.data.posKassePrintInstanceId,
				body.data.showPrepTimeOnMenu,
				body.data.priceOverrideEnabled,
				body.data.productPickerMode,
				body.data.rundgangEnabled,
				body.data.returnToTablesAfterOrder,
				body.data.telemetrieEnabled ?? null
			]
		);
		eventBus.publish({ type: 'menu' });
		return reply.send({ id: eventId, ...body.data });
	});
}
