import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db.js';
import { commitAndPublish, discardPendingEvents, eventBus } from '../events/bus.js';
import { logAction } from '../logging/actionLog.js';
import { nachDruckAbschliessen } from '../printing/druckAbschluss.js';
import {
	DRUCKSTAU_SPALTEN,
	geraetLeerenAnfordern,
	leerenStand,
	loescheWartende,
	verarbeiteMeldung,
	type DruckstauZeile
} from '../printing/druckstau.js';
import { buildEscPosBytes, zeichenProZeile } from '../printing/escpos.js';
import { renderPreviewLines, renderPreviewText } from '../printing/escposPreview.js';
import { alsTestdruck } from '../printing/testdruck.js';
import { createPairingCode, identifyAgent, PairingError, redeemPairingCode } from '../printing/agents.js';
import { PRINT_JOB_COLUMNS, renderJob, type PrintJobRow } from '../printing/renderJob.js';
import { waitForJobSignal } from '../printing/jobSignal.js';
import { deliverableCondition, expireStaleJobs } from '../printing/jobExpiry.js';
import { notifySpooler, sendToNetworkPrinter } from '../printing/spooler.js';
import { renderReceipt, type ReceiptData } from '../printing/renderReceipt.js';
import {
	abholscheinBloecke,
	bonBloecke,
	DEFAULT_BON_SETTINGS,
	dvBonBloecke,
	loadBonSettings,
	postenZusammenfassen,
	renderSammel,
	renderTicket,
	type BonSettings,
	type TicketData
} from '../printing/renderTicket.js';
import { fehlertext, meldung } from '../i18n/meldungen.js';
import { kompaktBloecke, kompaktDvBloecke } from '../printing/bonBlocks.js';

/**
 * Beispielbon ohne echte Position -- geteilt von der Layout-Vorschau in der
 * Verwaltung und vom Testdruck auf einen echten Drucker.
 */
function sampleTicket(): TicketData {
	const now = new Date();
	return {
		productName: 'Currywurst mit Pommes',
		note: 'extra scharf',
		unitPrice: 6.5,
		tableLabel: 'Tisch 7',
		waiterName: 'Christoph',
		shortLineId: 'A3F2',
		// "bestellt" ein paar Minuten vor "gedruckt", damit die Vorschau auch
		// zeigt, dass beide Zeiten unterschiedlich sein können, nicht nur zwei
		// identische Stempel.
		orderedAt: new Date(now.getTime() - 6 * 60_000),
		printedAt: now
	};
}

/**
 * Beispiel-Direktverkauf für die Vorschau der beiden DV-Layouts (Migration
 * 0048): zwei gleiche Teile mit Sonderwunsch und ein drittes -- genug, dass
 * man auf dem Sammelzettel die Zusammenfassung "2x" und die eingerückte
 * Anmerkung sieht.
 */
function sampleDvPosten() {
	return postenZusammenfassen([
		{ name: 'Bratwurst', note: 'ohne Senf', preis: 3.5, menge: 2, zutaten: [] },
		{ name: 'Pommes rot-weiß', note: null, preis: 3, menge: 1, zutaten: [] }
	]);
}

/** Vorschau je Layout -- derselbe Renderer wie beim echten Druck, nur mit Beispieldaten. */
function vorschauOps(profil: 'tisch' | 'dv' | 'abholschein', settings: BonSettings, empfangModus: string) {
	const now = new Date();
	const vorVierMinuten = new Date(now.getTime() - 4 * 60_000);
	if (profil === 'tisch') {
		// Mit Sammelzettel (Migration 0053) zeigt die Vorschau den Zettel einer
		// Runde -- sonst sähe man nicht, wie "Artikel" zur Liste wird.
		if (settings.tableTicketMode === 'sammel') {
			return renderSammel(
				{
					tableLabel: 'Tisch 7',
					isDirektverkauf: false,
					stationName: 'Ausschank',
					posten: postenZusammenfassen([
						{ name: 'Helles 0,5 l', note: null, preis: 4.2, menge: 3, zutaten: [] },
						{ name: 'Radler 0,5 l', note: 'extra kalt', preis: 4.2, menge: 1, zutaten: [] }
					]),
					waiterName: 'Christoph',
					shortOrderId: '7C1E',
					orderedAt: vorVierMinuten,
					printedAt: now
				},
				settings
			);
		}
		return renderTicket(sampleTicket(), settings);
	}

	if (profil === 'dv') {
		if (settings.dvTicketMode === 'sammel') {
			return renderSammel(
				{
					tableLabel: 'DV-9013',
					stationName: 'Küche',
					posten: sampleDvPosten(),
					waiterName: 'Kasse 1',
					shortOrderId: '7C1E',
					orderedAt: vorVierMinuten,
					printedAt: now
				},
				settings
			);
		}
		return renderTicket(
			{
				productName: 'Bratwurst',
				note: 'ohne Senf',
				unitPrice: 3.5,
				tableLabel: 'DV-9013',
				waiterName: 'Kasse 1',
				shortLineId: 'A3F2',
				orderedAt: vorVierMinuten,
				printedAt: now,
				isDirektverkauf: true,
				stationName: 'Küche'
			},
			settings
		);
	}

	// Abholschein: Im Modus "Einzelbon" steht keine Station drauf, sondern der
	// Hinweis "alle Positionen" -- die Vorschau zeigt, was das Fest tatsächlich
	// eingestellt hat, statt immer den Fall "pro Ausgabestelle".
	const posten = sampleDvPosten();
	const beleg: ReceiptData = {
		ticketLabel: 'DV-9013',
		stationName: empfangModus === 'einzelbon' ? null : 'Küche',
		lines: posten.map((p) => ({
			productName: p.name,
			note: p.anmerkung,
			unitPrice: p.betrag / p.menge,
			qty: p.menge,
			zutaten: p.zutaten
		})),
		total: posten.reduce((s, p) => s + p.betrag, 0),
		waiterName: 'Kasse 1',
		createdAt: vorVierMinuten,
		shortOrderId: '7C1E'
	};
	return renderReceipt(beleg, settings);
}

/**
 * Wie weit VOR der Fehlermeldung ein Nachdruck zurückreicht. Ein Drucker
 * meldet "kein Papier" typischerweise erst, wenn er zu drucken versucht, und
 * der Agent schaut nur alle 20s nach -- die verlorenen Bons liegen also
 * zeitlich vor der Meldung, nicht danach.
 */
const REPRINT_LOOKBACK = '10 minutes';

/** Obergrenze fürs Offenhalten einer next-jobs-Anfrage (Long-Poll), s.u. */
const MAX_LONG_POLL_MS = 30_000;
/**
 * Obergrenze fürs Warten auf ein einzelnes Signal. Nicht der Normalfall --
 * geweckt wird per NOTIFY -- sondern die Rückfallebene, falls ein Signal
 * verloren geht (z.B. wenn die LISTEN-Verbindung gerade neu aufgebaut wird).
 */
const LONG_POLL_MAX_WAIT_MS = 5_000;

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

		const { rows } = await pool.query<{
			id: string;
			name: string;
			transport: string;
			host: string | null;
			port: number | null;
			last_seen_at: Date | null;
			last_error: string | null;
			last_error_at: Date | null;
			address_confirmed_at: Date | null;
			pending_jobs: string;
			expired_jobs: string;
		} & DruckstauZeile>(
			`select i.id, i.name, i.transport, i.host, i.port, i.last_seen_at, i.last_error, i.last_error_at, i.address_confirmed_at,
				-- Nur wirklich Druckbares zählen: ein verfallener Auftrag (zu alt,
				-- siehe jobExpiry.ts) wartet nicht mehr, er kommt nie heraus.
				-- Eine Zahl, die nie kleiner wird, wäre schlimmer als keine.
				(select count(*) from print_jobs j where j.print_instance_id = i.id and j.printed_at is null and j.expired_at is null) as pending_jobs,
				(select count(*) from print_jobs j where j.print_instance_id = i.id and j.expired_at is not null and j.printed_at is null) as expired_jobs,
				${DRUCKSTAU_SPALTEN}
			from print_instances i
			where i.event_id = $1
			order by i.name`,
			[eventId]
		);
		return reply.send({
			printInstances: rows.map((r) => ({
				id: r.id,
				name: r.name,
				transport: r.transport,
				host: r.host,
				port: r.port,
				lastSeenAt: r.last_seen_at?.getTime() ?? null,
				lastError: r.last_error,
				lastErrorAt: r.last_error_at?.getTime() ?? null,
				/**
				 * Wann die Adresse zuletzt durch einen erfolgreichen Testdruck
				 * bestätigt wurde (Migration 0039). `null` heißt "ungeprüft" --
				 * typischerweise frisch aus einem Festprofil übernommen, also
				 * eine Adresse vom letzten Ort.
				 */
				addressConfirmedAt: r.address_confirmed_at?.getTime() ?? null,
				pendingJobs: Number(r.pending_jobs),
				/** Zu alt zum Drucken (jobExpiry.ts) -- nicht gedruckt, aber auch nicht verschwunden. */
				expiredJobs: Number(r.expired_jobs),
				/** Aufträge im Drucksystem des Agent-Rechners, `null` = keine (frische) Meldung. */
				geraetJobs: r.geraet_jobs,
				geraetLeeren: leerenStand(r)
			}))
		});
	});

	/**
	 * Kopplung eines lokalen Druck-Agenten (Ebene 8, Stufe 2). Die Verwaltung
	 * erzeugt einen kurzlebigen Code, der Agent löst ihn beim ersten Start
	 * gegen ein dauerhaftes Token ein -- statt auf jedem Rechner eine
	 * Konfigurationsdatei von Hand zu pflegen (OrderSprinters Weg).
	 */
	app.post('/print-agents/pairing-code', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const { code, expiresAt } = await createPairingCode(pool, eventId);
		return reply.code(201).send({ code, expiresAt: expiresAt.getTime() });
	});

	app.post('/print-agents/pair', async (request, reply) => {
		const body = z.object({ code: z.string().min(1), name: z.string().min(1).max(80) }).safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		try {
			const paired = await redeemPairingCode(pool, body.data.code, body.data.name);
			return reply.code(201).send({ agentId: paired.agentId, token: paired.token });
		} catch (err) {
			if (err instanceof PairingError) return reply.code(400).send({ error: 'pairing_failed', message: fehlertext(request, err) });
			throw err;
		}
	});

	/** Übersicht für die Verwaltung: welche Agenten sind gekoppelt und wann waren sie zuletzt da. */
	app.get('/print-agents', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const { rows } = await pool.query<{ id: string; name: string; last_seen_at: Date | null; created_at: Date }>(
			'select id, name, last_seen_at, created_at from print_agents where event_id = $1 order by name',
			[eventId]
		);
		return reply.send({
			agents: rows.map((r) => ({
				id: r.id,
				name: r.name,
				lastSeenAt: r.last_seen_at?.getTime() ?? null,
				createdAt: r.created_at.getTime()
			}))
		});
	});

	app.delete('/print-agents/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rowCount } = await pool.query('delete from print_agents where id = $1', [params.data.id]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		return reply.send({ id: params.data.id });
	});

	/**
	 * Der Agent meldet den Zustand des Drucksystems (Ebene 8, hands-on
	 * 2026-08-10). Hintergrund: ein Druck gilt als erfolgreich, sobald das
	 * Betriebssystem den Auftrag angenommen hat -- ist der Drucker aus, ohne
	 * Papier oder klemmt er, nimmt der Spooler ihn trotzdem an, PROSIT
	 * verbucht "gedruckt", und die Bons fehlen still. Der Agent sieht das
	 * lokal (Get-Printer/lpstat) und meldet es hierher, damit die Ausgabe
	 * davon erfährt und nachdrucken kann.
	 */
	app.post('/print-instances/:id/status', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = z
			.object({ state: z.enum(['ok', 'error']), detail: z.string().max(300).nullable().optional() })
			.safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const agent = await identifyAgent(pool, request.headers.authorization);
		if (!agent) return reply.code(401).send({ error: 'unknown_agent' });

		if (body.data.state === 'error') {
			// `last_error_at` NUR beim ersten Mal setzen: der Zeitpunkt markiert
			// den Beginn des Problems und damit das Fenster, aus dem nachgedruckt
			// werden muss. Würde er bei jeder Meldung erneuert, schrumpfte das
			// Fenster mit jeder Wiederholung auf null.
			await pool.query(
				`update print_instances
				set last_error = $2,
					last_error_at = coalesce(last_error_at, now())
				where id = $1`,
				[params.data.id, body.data.detail ?? 'Drucksystem meldet einen Fehler']
			);
		} else {
			await pool.query('update print_instances set last_error = null, last_error_at = null where id = $1', [params.data.id]);
		}
		eventBus.publish({ type: 'orders' });
		return reply.send({ ok: true });
	});

	/**
	 * Reiht Bons erneut ein, die im Problemzeitraum als gedruckt galten
	 * (hands-on gewünscht, 2026-08-10: "eine nachricht, wenn der drucker
	 * einen fehler hat der dann die wiederholung ermöglicht").
	 *
	 * Kopiert die betroffenen Jobs, statt sie zurückzusetzen -- die Historie
	 * bleibt dadurch nachvollziehbar ("wurde zweimal gedruckt" ist eine
	 * andere Aussage als "wurde einmal gedruckt").
	 */
	app.post('/print-instances/:id/reprint', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = z.object({ since: z.number().int().positive() }).safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rows } = await pool.query<{ id: string }>(
			// Zwei Sorten von Verlust im Problemzeitraum, beide gehören
			// nachgedruckt: (1) als gedruckt verbucht, aber nie herausgekommen
			// (Drucker meldete den Fehler erst danach); (2) verfallen, weil die
			// Störung länger dauerte als die Altersgrenze (jobExpiry.ts) -- die
			// wurden nie gedruckt und wären ohne diesen Zweig endgültig weg.
			// Die Kopien starten frisch (expired_at null, created_at jetzt) und
			// sind damit wieder auslieferbar.
			`insert into print_jobs (print_instance_id, order_line_id, order_id, station_id, kind, order_line_ids)
			select print_instance_id, order_line_id, order_id, station_id, kind, order_line_ids
			from print_jobs
			where print_instance_id = $1
			  and (
			    (printed_at is not null and printed_at >= to_timestamp($2 / 1000.0))
			    or (expired_at is not null and created_at >= to_timestamp($2 / 1000.0))
			  )
			returning id`,
			[params.data.id, body.data.since]
		);

		// Der Fehler gilt als abgehandelt -- sonst bliebe die Meldung an der
		// Station stehen, obwohl der Nachdruck schon läuft.
		await pool.query('update print_instances set last_error = null, last_error_at = null where id = $1', [params.data.id]);
		notifySpooler();
		eventBus.publish({ type: 'orders' });
		return reply.send({ reprinted: rows.length });
	});

	/**
	 * Löscht alle ungedruckten Aufträge dieses Druckers (wartend und zu alt),
	 * siehe printing/druckstau.ts. Die Bestellungen selbst bleiben unberührt.
	 */
	app.delete('/print-instances/:id/jobs', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const query = z.object({ bis: z.coerce.number().int().positive() }).safeParse(request.query);
		if (!params.success || !query.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rows } = await pool.query<{ name: string }>('select name from print_instances where id = $1', [params.data.id]);
		if (!rows[0]) return reply.code(404).send({ error: 'not_found' });

		const geloescht = await loescheWartende(pool, params.data.id, new Date(query.data.bis));
		if (geloescht > 0) {
			logAction('druckauftraege_geloescht', { detail: `${rows[0].name}: ${geloescht} ungedruckte Bons` });
			// Die Stationen zeigen den Druckstand ihrer Positionen an.
			eventBus.publish({ type: 'orders' });
		}
		return reply.send({ geloescht });
	});

	/** Bittet den Druck-Agenten, die Warteschlange seines Rechners zu leeren. */
	app.post('/print-instances/:id/geraet-leeren', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rows } = await pool.query<{ name: string }>('select name from print_instances where id = $1', [params.data.id]);
		if (!rows[0]) return reply.code(404).send({ error: 'not_found' });

		if (!(await geraetLeerenAnfordern(pool, params.data.id))) {
			return reply.code(409).send({ error: 'agent_meldet_nicht', message: meldung(request, 'druck.agentMeldetNicht') });
		}
		logAction('druckauftraege_geloescht', { detail: `${rows[0].name}: Warteschlange am Gerät leeren angefordert` });
		return reply.code(202).send({ ok: true });
	});

	/**
	 * Der Agent meldet, wie viele Aufträge im Drucksystem seines Rechners
	 * stecken, und bekommt offene Leeren-Aufträge zurück.
	 */
	app.post('/print-agents/me/queues', async (request, reply) => {
		const pool = getPool();
		const agent = await identifyAgent(pool, request.headers.authorization);
		if (!agent) return reply.code(401).send({ error: 'unknown_agent' });

		const anzahl = z.number().int().min(0).max(1_000_000);
		const body = z
			.object({
				queues: z
					.array(
						z.object({
							printInstanceId: z.string().uuid(),
							jobs: anzahl,
							geleert: z
								.object({
									auftrag: z.string().uuid(),
									entfernt: anzahl,
									uebrig: anzahl,
									fehler: z.string().max(300).nullable()
								})
								.optional()
						})
					)
					.max(50)
			})
			.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		return reply.send({ leeren: await verarbeiteMeldung(pool, agent.eventId, body.data.queues) });
	});

	/**
	 * Transport-Konfiguration eines Druckers (Ebene 8, 2026-08-10): WIE der
	 * Drucker erreicht wird, nicht "von welcher Station er seine Daten
	 * bekommt" -- siehe Migration 0017 und docs/architecture.md für die
	 * Begründung dieser Unterscheidung.
	 */
	app.patch('/print-instances/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		const body = z
			.object({
				name: z.string().min(1).optional(),
				transport: z.enum(['manual', 'network', 'agent']),
				host: z.string().nullable(),
				port: z.number().int().min(1).max(65535).nullable()
			})
			// Der DB-Check erzwingt dasselbe (print_instances_network_needs_host_check) --
			// hier zusätzlich, damit der Client eine saubere 400 statt eines
			// 500ers aus dem Constraint bekommt.
			.refine((b) => b.transport !== 'network' || (b.host !== null && b.host.trim() !== '' && b.port !== null), {
				message: 'network braucht host und port'
			})
			.safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rowCount } = await pool.query(
			`update print_instances set
				name = coalesce($2, name),
				transport = $3,
				host = $4,
				port = $5,
				-- Beim Umkonfigurieren den alten Fehlertext verwerfen: er bezieht
				-- sich auf das vorherige Ziel und wäre danach irreführend.
				last_error = null,
				last_error_at = null
			where id = $1`,
			[params.data.id, body.data.name ?? null, body.data.transport, body.data.host, body.data.port]
		);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });

		// Ein Drucker, der gerade erst auf 'network' gestellt wurde, soll seine
		// schon wartenden Jobs sofort bekommen, nicht erst beim Sicherheits-Tick.
		notifySpooler();

		return reply.send({ id: params.data.id, ...body.data });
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

	/**
	 * Zustand des Druckers, der zu dieser Ausgabestelle gehört -- Grundlage
	 * für die Warnung an der Station (hands-on 2026-08-10). Liefert
	 * zusätzlich, wie viele Bons seit Beginn des Problems als gedruckt
	 * verbucht wurden: genau die Menge, die beim Nachdrucken erneut käme.
	 */
	app.get('/stations/:id/printer-status', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rows } = await pool.query<{
			id: string | null;
			name: string | null;
			last_error: string | null;
			last_error_at: Date | null;
			reprint_since: Date | null;
			affected: string;
		}>(
			// Das Fenster beginnt VOR der Meldung, nicht danach: betroffen sind
			// gerade die Bons, die kurz vor dem Bemerken noch als gedruckt
			// verbucht wurden. Der Agent prüft nur alle 20s, und das
			// Drucksystem meldet einen leeren Papierschacht oft erst beim
			// Druckversuch -- ein Fenster ab dem Meldezeitpunkt wäre deshalb
			// regelmäßig leer, obwohl Bons fehlen (beim ersten e2e-Lauf genau
			// so passiert).
			`select i.id, i.name, i.last_error, i.last_error_at,
				(i.last_error_at - $2::interval) as reprint_since,
				(select count(*) from print_jobs j
				 where j.print_instance_id = i.id
				   and j.printed_at is not null
				   and i.last_error_at is not null
				   and j.printed_at >= i.last_error_at - $2::interval) as affected
			from stations s
			join print_instances i on i.id = s.print_instance_id
			where s.id = $1`,
			[params.data.id, REPRINT_LOOKBACK]
		);

		const row = rows[0];
		// Keine Zeile = Station ohne zugewiesenen Drucker. Kein Fehlerfall --
		// dann gibt es schlicht nichts zu warnen.
		if (!row) return reply.send({ printer: null });

		return reply.send({
			printer: {
				id: row.id,
				name: row.name,
				lastError: row.last_error,
				lastErrorAt: row.last_error_at?.getTime() ?? null,
				/** Ab hier würde nachgedruckt -- der Client reicht genau das zurück. */
				reprintSince: row.reprint_since?.getTime() ?? null,
				affectedJobs: Number(row.affected)
			}
		});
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

		// `wait` (ms) ist opt-in und standardmäßig 0: die Verwaltungs-Ansicht
		// pollt diese Route in festem Takt und soll keine Verbindung offen
		// halten; ein echter Agent gibt z.B. wait=25000 an und bekommt seinen
		// Job dadurch praktisch verzögerungsfrei.
		const query = z.object({ wait: z.coerce.number().int().min(0).max(MAX_LONG_POLL_MS).default(0) }).safeParse(request.query);
		if (!query.success) return reply.code(400).send({ error: 'invalid_request' });
		const waitMs = query.data.wait;

		const pool = getPool();
		const { rows: instanceRows } = await pool.query<{ event_id: string }>(
			'select event_id from print_instances where id = $1',
			[params.data.id]
		);
		if (!instanceRows[0]) return reply.code(404).send({ error: 'not_found' });

		const settings = await loadBonSettings(pool, instanceRows[0].event_id);

		async function collectJobs() {
			// Rückstau-Schutz: erst Überfälliges aussortieren, dann ausliefern.
			// Sonst läuft nach einer längeren Unterbrechung der ganze Altbestand
			// auf Papier (real: 4313 Bons in 10 Minuten) und begräbt die
			// aktuellen Bons darunter -- siehe printing/jobExpiry.ts.
			await expireStaleJobs(pool);
			const { rows: jobRows } = await pool.query<PrintJobRow & { created_at: Date }>(
				`select ${PRINT_JOB_COLUMNS}, created_at from print_jobs
				where print_instance_id = $1 and ${deliverableCondition()}
				order by created_at
				limit 20`,
				[params.data!.id]
			);

			const jobs = [];
			for (const job of jobRows) {
				const ops = await renderJob(pool, job, settings);
				if (!ops) continue; // Position/Bestellung inzwischen gelöscht (sollte praktisch nie vorkommen) -- Job trotzdem überspringen statt zu crashen.
				jobs.push({
					id: job.id,
					createdAt: job.created_at.getTime(),
					preview: renderPreviewText(ops),
					escposBase64: buildEscPosBytes(ops, settings.asciiOnly).toString('base64')
				});
			}
			return jobs;
		}

		// Lebenszeichen NUR, wenn sich ein echter Agent per Token ausweist --
		// die Warteschlangen-Ansicht der Verwaltung ruft dieselbe Route auf und
		// würde sonst ein Lebenszeichen vortäuschen, hinter dem gar kein
		// Drucker steht. (Bei 'network' setzt der Spooler last_seen_at beim
		// tatsächlichen Druck, siehe spooler.ts.)
		const agent = await identifyAgent(pool, request.headers.authorization);
		if (agent) {
			await pool.query("update print_instances set last_seen_at = now() where id = $1 and transport = 'agent'", [
				params.data.id
			]);
		}

		let jobs = await collectJobs();

		// Long-Poll: nichts da -> die Anfrage offenhalten, statt den Client in
		// ein festes Poll-Intervall zu zwingen. Geweckt wird per
		// `pg_notify('print_jobs')` aus derselben Transaktion, die den Job
		// einfügt (siehe jobSignal.ts) -- der Bon steht dadurch in
		// Millisekunden am Drucker statt im Mittel ein halbes Poll-Intervall
		// später. Hands-on 2026-08-10: "niedrige latenz vom fertigstellen bis
		// zum bon druck ist essenziell".
		//
		// Der Signalempfang ist nur die Abkürzung, nicht die Absicherung: nach
		// jedem Wecken UND bei Ablauf der Frist wird ohnehin nachgeschaut, und
		// ein Client, der weiterhin stumpf in festem Takt pollt (wie die
		// Warteschlangen-Ansicht der Verwaltung), funktioniert unverändert.
		if (jobs.length === 0 && waitMs > 0) {
			const deadline = Date.now() + waitMs;
			while (Date.now() < deadline) {
				await waitForJobSignal(Math.min(LONG_POLL_MAX_WAIT_MS, deadline - Date.now()));
				jobs = await collectJobs();
				if (jobs.length > 0) break;
			}
		}

		return reply.send({ jobs });
	});

	/**
	 * Testdruck: schickt einen Beispielbon SOFORT und synchron an den Drucker
	 * und meldet Erfolg oder den konkreten Fehler zurück -- bewusst nicht über
	 * die Warteschlange, denn bei der Ersteinrichtung vor Ort ist genau die
	 * Frage "kommt der Drucker unter dieser Adresse überhaupt zustande" die
	 * interessante, und die Antwort soll direkt am Knopf stehen statt in einer
	 * Warteschlange zu versanden. Nutzt dieselben Beispieldaten wie die
	 * Bon-Layout-Vorschau weiter unten.
	 */
	app.post('/print-instances/:id/test-print', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rows } = await pool.query<{
			event_id: string;
			name: string;
			transport: string;
			host: string | null;
			port: number | null;
		}>('select event_id, name, transport, host, port from print_instances where id = $1', [params.data.id]);
		const instance = rows[0];
		if (!instance) return reply.code(404).send({ error: 'not_found' });
		if (instance.transport !== 'network' || !instance.host || !instance.port) {
			// Bei 'manual'/'agent' gibt es serverseitig niemanden anzusprechen --
			// dort ist die Warteschlangen-Vorschau der richtige Weg.
			return reply.code(409).send({ error: 'not_network', message: meldung(request, 'druck.testNurNetzwerk') });
		}

		const settings = await loadBonSettings(pool, instance.event_id);
		// Das echte Layout mit Beispieldaten -- aber unübersehbar als Testdruck
		// gekennzeichnet (siehe printing/testdruck.ts): Ohne das war der Zettel
		// ein ganz normaler Laufzettel "Currywurst mit Pommes, Tisch 7".
		const ops = alsTestdruck(renderTicket(sampleTicket(), settings), {
			druckerName: instance.name,
			adresse: `${instance.host}:${instance.port}`,
			zeitpunkt: new Date(),
			breite: zeichenProZeile(settings.paperWidthMm, settings.font),
			sprache: settings.language
		});

		try {
			await sendToNetworkPrinter(instance.host, instance.port, buildEscPosBytes(ops, settings.asciiOnly));
		} catch (err) {
			const message = (err as Error).message;
			await pool.query('update print_instances set last_error = $2, last_error_at = now() where id = $1', [
				params.data.id,
				message
			]);
			return reply.code(502).send({ error: 'print_failed', message });
		}

		// Ein erfolgreicher Testdruck ist der Beweis, dass die Adresse an DIESEM
		// Ort stimmt -- deshalb setzt genau er `address_confirmed_at` (Migration
		// 0039). Ein Profil-Restore setzt den Wert zurück auf null: Die Adresse
		// stammt dann vom letzten Ort und ist eine Vermutung, keine Zusage.
		await pool.query(
			`update print_instances
			 set last_seen_at = now(), last_error = null, last_error_at = null, address_confirmed_at = now()
			 where id = $1`,
			[params.data.id]
		);
		return reply.send({ ok: true });
	});

	app.delete('/print-jobs/:id', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		// Eine Transaktion, damit Bestätigung und Abschluss (Arbeitsbon schließt
		// ab, Migration 0055) zusammen gelten. Der Abschluss hinter einem
		// Savepoint wie im Spooler: Scheitert er, bleibt der Druck trotzdem
		// bestätigt -- sonst holte der Client denselben Bon noch einmal ab.
		const client = await pool.connect();
		let rowCount: number | null;
		try {
			await client.query('begin');
			({ rowCount } = await client.query('update print_jobs set printed_at = now() where id = $1 and printed_at is null', [
				params.data.id
			]));
			if (rowCount) {
				await client.query('savepoint abschluss');
				try {
					await nachDruckAbschliessen(client, params.data.id);
				} catch (err) {
					await client.query('rollback to savepoint abschluss');
					discardPendingEvents(client);
					request.log.error(err, 'Abschluss nach Druck fehlgeschlagen');
				}
			}
			await commitAndPublish(client);
		} catch (err) {
			await client.query('rollback').catch(() => {});
			discardPendingEvents(client);
			throw err;
		} finally {
			client.release();
		}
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
		// Immer die WIRKSAME Liste ausliefern, nie eine leere: der Editor soll
		// mit dem anfangen, was gerade gedruckt wird, statt mit einem leeren
		// Blatt (und dem Eindruck, es gäbe kein Layout). Gilt für alle drei
		// Layouts (Migration 0048).
		return reply.send({
			...settings,
			blocks: bonBloecke(settings),
			dvBlocks: dvBonBloecke(settings),
			receiptBlocks: abholscheinBloecke(settings)
		});
	});

	/**
	 * Die Kompakt-Vorlage (Migration 0053) für den Knopf "Kompakt-Vorlage
	 * laden" im Editor -- vom Server, damit es die Vorlage genau einmal gibt.
	 * Nur für die beiden Arbeitsbons; der Abholschein geht an den Gast und hat
	 * seine eigene Logik. Kopfzeile und Sprache kommen vom Fest.
	 */
	app.get<{ Params: { profil: string } }>('/bon-settings/vorlage/:profil', async (request, reply) => {
		const profil = request.params.profil;
		if (profil !== 'tisch' && profil !== 'dv') return reply.code(400).send({ error: 'invalid_request' });
		const pool = getPool();
		const eventId = await currentEventId(pool);
		const settings = eventId ? await loadBonSettings(pool, eventId) : DEFAULT_BON_SETTINGS;
		return reply.send({
			blocks: profil === 'tisch' ? kompaktBloecke(settings.headerText) : kompaktDvBloecke(settings.language)
		});
	});

	/** Ein Baustein, wie ihn der Editor schickt -- für alle drei Layouts dieselbe Form. */
	const bonBlockSchema = z.object({
		typ: z.enum([
			'text',
			'tisch',
			'artikel',
			'anmerkung',
			'preis',
			'kennung',
			'bedienung',
			'bestellzeit',
			'druckzeit',
			'linie',
			'leerzeile',
			'qr',
			'barcode',
			'station',
			'positionen_preis',
			'summe',
			'anzahl',
			'kurzinfo'
		]),
		text: z.string().optional(),
		groesse: z.union([z.literal(1), z.literal(2), z.literal(3)]),
		fett: z.boolean(),
		ausrichtung: z.enum(['left', 'center', 'right']),
		// Die uebrigen Auszeichnungen sind optional, damit ein Client von
		// vor dieser Erweiterung weiterhin gueltige Listen schickt.
		unterstrichen: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
		invers: z.boolean().optional(),
		doppelt: z.boolean().optional(),
		schrift: z.enum(['a', 'b']).optional(),
		hoch: z.boolean().optional()
	});

	const bonSettingsBody = z.object({
		headerText: z.string(),
		footerText: z.string(),
		showPrices: z.boolean(),
		showWaiter: z.boolean(),
		asciiOnly: z.boolean(),
		/** Layout-Felder aus Migration 0028 -- optional, damit aeltere Clients weiter speichern koennen. */
		paperWidthMm: z.union([z.literal(58), z.literal(80)]).default(58),
		font: z.enum(['a', 'b']).default('a'),
		titleSize: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(2),
		productSize: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
		showOrderedAt: z.boolean().default(true),
		showPrintedAt: z.boolean().default(true),
		/**
		 * Die zusammengeklickte Bausteinliste (Migration 0029). Leer heisst
		 * "Standard verwenden" -- so bleibt ein Client, der davon nichts weiss,
		 * weiterhin gueltig.
		 */
		blocks: z.array(bonBlockSchema).default([]),
		/**
		 * Die beiden Direktverkaufs-Layouts und die Aufteilung (Migration
		 * 0048). Bewusst OHNE Vorgabewert: Ein Client, der sie noch nicht
		 * kennt (eine ältere, noch zwischengespeicherte App), soll beim
		 * Speichern des Tischbons nicht nebenbei den Sammelzettel wieder
		 * abschalten -- fehlt das Feld, bleibt der gespeicherte Wert.
		 */
		dvBlocks: z.array(bonBlockSchema).optional(),
		receiptBlocks: z.array(bonBlockSchema).optional(),
		dvTicketMode: z.enum(['je_position', 'sammel']).optional(),
		/** Bon-Sprache (Migration 0050) -- ebenfalls: fehlt sie, bleibt der gespeicherte Wert. */
		language: z.enum(['de', 'en']).optional(),
		/** Migration 0053 -- wie oben: fehlt das Feld, bleibt der gespeicherte Wert. */
		tableTicketMode: z.enum(['je_position', 'sammel']).optional(),
		knapperAbriss: z.boolean().optional()
	});

	app.patch('/bon-settings', async (request, reply) => {
		const body = bonSettingsBody.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		await pool.query(
			`insert into bon_settings (
				event_id, header_text, footer_text, show_prices, show_waiter, ascii_only,
				paper_width_mm, font, title_size, product_size, show_ordered_at, show_printed_at, blocks,
				dv_blocks, receipt_blocks, dv_ticket_mode, language, table_ticket_mode, knapper_abriss, updated_at)
			values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb,
				$14::jsonb, $15::jsonb, coalesce($16, 'je_position'), coalesce($17, 'de'),
				coalesce($18, 'je_position'), $19, now())
			on conflict (event_id) do update set
				header_text = excluded.header_text,
				footer_text = excluded.footer_text,
				show_prices = excluded.show_prices,
				show_waiter = excluded.show_waiter,
				ascii_only = excluded.ascii_only,
				paper_width_mm = excluded.paper_width_mm,
				font = excluded.font,
				title_size = excluded.title_size,
				product_size = excluded.product_size,
				show_ordered_at = excluded.show_ordered_at,
				show_printed_at = excluded.show_printed_at,
				blocks = excluded.blocks,
				-- Nicht mitgeschickt = nicht angefasst (siehe bonSettingsBody).
				dv_blocks = coalesce($14::jsonb, bon_settings.dv_blocks),
				receipt_blocks = coalesce($15::jsonb, bon_settings.receipt_blocks),
				dv_ticket_mode = coalesce($16, bon_settings.dv_ticket_mode),
				language = coalesce($17, bon_settings.language),
				table_ticket_mode = coalesce($18, bon_settings.table_ticket_mode),
				knapper_abriss = coalesce($19, bon_settings.knapper_abriss),
				updated_at = now()`,
			[
				eventId,
				body.data.headerText,
				body.data.footerText,
				body.data.showPrices,
				body.data.showWaiter,
				body.data.asciiOnly,
				body.data.paperWidthMm,
				body.data.font,
				body.data.titleSize,
				body.data.productSize,
				body.data.showOrderedAt,
				body.data.showPrintedAt,
				JSON.stringify(body.data.blocks),
				body.data.dvBlocks ? JSON.stringify(body.data.dvBlocks) : null,
				body.data.receiptBlocks ? JSON.stringify(body.data.receiptBlocks) : null,
				body.data.dvTicketMode ?? null,
				body.data.language ?? null,
				body.data.tableTicketMode ?? null,
				body.data.knapperAbriss ?? null
			]
		);
		return reply.send(body.data);
	});

	/**
	 * Vorschau mit Beispieldaten, ohne eine echte order_line zu brauchen --
	 * für den "wie sieht mein Bon aus"-Effekt beim Bearbeiten der Einstellungen
	 * in der Verwaltung, live bei jeder Änderung, bevor sie gespeichert wird.
	 */
	app.post('/bon-settings/preview', async (request, reply) => {
		const body = bonSettingsBody
			.partial()
			// Welches der drei Layouts (Migration 0048) -- ohne Angabe der
			// Tischbon, so bleiben Bestandsaufrufe gültig.
			.extend({ profil: z.enum(['tisch', 'dv', 'abholschein']).default('tisch') })
			.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const { profil, ...felder } = body.data;
		const settings: BonSettings = { ...DEFAULT_BON_SETTINGS, ...felder };
		let empfangModus = 'pro_station';
		if (profil === 'abholschein') {
			const pool = getPool();
			const eventId = await currentEventId(pool);
			if (eventId) {
				const { rows } = await pool.query<{ pos_kasse_receipt_mode: string }>(
					'select pos_kasse_receipt_mode from events where id = $1',
					[eventId]
				);
				empfangModus = rows[0]?.pos_kasse_receipt_mode ?? empfangModus;
			}
		}
		const ops = vorschauOps(profil, settings, empfangModus);
		// Die Vorschau muss dieselbe Zeilenbreite annehmen wie der echte Druck --
		// sonst zeigt sie bei 80mm-Papier eine zu schmale Spalte und der Umbruch
		// stimmt nicht.
		const breite = zeichenProZeile(settings.paperWidthMm, settings.font);
		return reply.send({
			// `preview` bleibt für Bestandsaufrufe/Tests erhalten; die
			// Verwaltung stellt inzwischen `zeilen` dar -- mit echter Größe,
			// Fettschrift und Ausrichtung statt Sternchen im Text.
			preview: renderPreviewText(ops, breite),
			zeilen: renderPreviewLines(ops, breite),
			zeilenbreite: breite
		});
	});
}
