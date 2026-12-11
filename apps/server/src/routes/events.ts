import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db.js';
import { eventBus } from '../events/bus.js';
import { beschreibePlattform, deviceRegistry, parseRolle } from '../devices/registry.js';

/** Dieselbe "das aktuelle Event"-Konvention wie in menu.ts/orderStatus.ts -- siehe dortige Begründung. */
async function currentEventId(pool: ReturnType<typeof getPool>): Promise<string | null> {
	const { rows } = await pool.query<{ id: string }>('select id from events order by created_at desc limit 1');
	return rows[0]?.id ?? null;
}

export function registerEventRoutes(app: FastifyInstance) {
	app.get('/events', (request, reply) => {
		// Fastify soll die Antwort nicht selbst verwalten/abschließen — wir
		// schreiben über die Lebensdauer der Verbindung wiederholt auf reply.raw.
		// Wichtig: reply.hijack() überspringt Fastifys gesamte Response-Pipeline,
		// also auch die onSend-Hooks von @fastify/cors — ohne den Header hier von
		// Hand zu setzen, blockt der Browser jede plattformübergreifende
		// EventSource-Verbindung (z. B. Handy im LAN gegen eine andere
		// Server-IP) lautlos mit einem CORS-Fehler, der wie ein Verbindungsfehler
		// aussieht und den Reconnect-Backoff in eine Dauerschleife treibt.
		reply.hijack();
		reply.raw.writeHead(200, {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache, no-transform',
			Connection: 'keep-alive',
			'Access-Control-Allow-Origin': request.headers.origin ?? '*'
		});
		reply.raw.write(': connected\n\n');

		eventBus.subscribe(reply);

		// Geräte-Übersicht (Ebene 11): die offene Verbindung IST das
		// Lebenszeichen -- kein eigener Heartbeat-Endpunkt, keine An-/Abmeldung,
		// die im Zelt ohnehin niemand durchführt. Die Angaben sind reine
		// Client-Selbstauskunft (es gibt kein Login); fehlen sie, taucht das
		// Gerät als "unbekannt" auf statt gar nicht.
		const kennung = z.object({ deviceId: z.string().min(1).max(64).optional(), name: z.string().max(80).optional(), role: z.string().optional() }).safeParse(request.query);
		const geraeteId = kennung.success ? kennung.data.deviceId : undefined;
		if (geraeteId) {
			deviceRegistry.verbinde(reply, {
				id: geraeteId,
				name: kennung.success ? (kennung.data.name?.trim() || null) : null,
				rolle: parseRolle(kennung.success ? kennung.data.role : undefined),
				// Der User-Agent kommt ohnehin mit -- keine zusätzliche Abfrage.
				plattform: beschreibePlattform(request.headers['user-agent'])
			});
			eventBus.publish({ type: 'devices' });
		}

		// Hält Proxys/Load-Balancer davon ab, eine scheinbar inaktive Verbindung
		// zu kappen, und dient dem Client als Lebenszeichen in stillen Phasen.
		const heartbeat = setInterval(() => reply.raw.write(': ping\n\n'), 20000);

		request.raw.on('close', () => {
			clearInterval(heartbeat);
			eventBus.unsubscribe(reply);
			if (geraeteId) {
				deviceRegistry.trenne(reply);
				eventBus.publish({ type: 'devices' });
			}
		});
	});

	/**
	 * Geräte-Übersicht (Ebene 11): wer ist gerade verbunden, in welcher Rolle,
	 * und wer war zuletzt da. Ersetzt das alte OrderSprinter-Zusatztool
	 * "Spider" -- die Antwort steckt ohnehin schon in den offenen
	 * SSE-Verbindungen, sie war nur nirgends sichtbar.
	 */
	app.get('/devices', async (_request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		/**
		 * Die dauerhafte Zuordnung (Migration 0039) neben den laufenden
		 * Verbindungen. Beides gehört zusammen, aber es ist NICHT dasselbe:
		 * Die Registry beantwortet "wer ist jetzt da", `device_roles`
		 * beantwortet "was soll dieses Gerät sein" -- ein zugeordnetes Tablet
		 * taucht auch dann auf, wenn es gerade aus ist. Genau dafür ist die
		 * Zuordnung ja da: beim Aufbau soll man sie sehen, bevor alles läuft.
		 */
		const { rows: zuordnungen } = eventId
			? await pool.query<{ device_id: string; station_id: string | null; name: string | null }>(
					'select device_id, station_id, name from device_roles where event_id = $1',
					[eventId]
				)
			: { rows: [] };
		const zuordnungJeGeraet = new Map(zuordnungen.map((z) => [z.device_id, z]));

		const verbunden = deviceRegistry.liste();
		const bekannteIds = new Set(verbunden.map((g) => g.id));

		return reply.send({
			devices: verbunden.map((g) => ({
				...g,
				stationId: zuordnungJeGeraet.get(g.id)?.station_id ?? null,
				zugewiesenerName: zuordnungJeGeraet.get(g.id)?.name ?? null
			})),
			/**
			 * Zugeordnete Geräte, die gerade NICHT verbunden sind. Beim Aufbau
			 * der wichtigere Teil der Liste: "Das Küchen-Tablet fehlt noch."
			 */
			zugeordnetOffline: zuordnungen
				.filter((z) => !bekannteIds.has(z.device_id))
				.map((z) => ({ deviceId: z.device_id, stationId: z.station_id, name: z.name }))
		});
	});

	/**
	 * Zuordnung setzen oder lösen (Migration 0039): welches Gerät ist welche
	 * Ausgabestelle.
	 *
	 * Bis hierher existierte diese Frage NIRGENDS als Datum -- die Station
	 * steckte allein in der URL, also im Lesezeichen des jeweiligen Geräts.
	 * Beim Aufbau musste sie an jedem Display neu ausgewählt werden, und beim
	 * Umzug ans nächste Fest ging sie verloren.
	 */
	app.put('/devices/:deviceId/role', async (request, reply) => {
		const params = z.object({ deviceId: z.string().min(1).max(64) }).safeParse(request.params);
		const body = z
			.object({
				role: z.enum(['bedienung', 'station', 'kasse', 'verwaltung']),
				stationId: z.string().uuid().nullable(),
				name: z.string().max(80).nullable(),
				// Migration 0054. Fehlt sie (die Zuordnung von Hand in der
				// Geräteliste fragt nicht danach), bleibt eine schon gesetzte
				// Ansicht stehen: Sie gehört zum Bildschirm, nicht zur Station.
				stationAnsicht: z.enum(['beide', 'gesamt']).nullable().optional()
			})
			.safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const ansichtGesetzt = body.data.stationAnsicht !== undefined;
		await pool.query(
			`insert into device_roles (device_id, event_id, role, station_id, name, station_ansicht) values ($1, $2, $3, $4, $5, $6)
			 on conflict (device_id, event_id) do update
			 set role = excluded.role, station_id = excluded.station_id, name = excluded.name,
			     station_ansicht = case when $7 then excluded.station_ansicht else device_roles.station_ansicht end`,
			[
				params.data.deviceId,
				eventId,
				body.data.role,
				body.data.stationId,
				body.data.name,
				body.data.stationAnsicht ?? null,
				ansichtGesetzt
			]
		);
		return reply.send({ ok: true });
	});

	app.delete('/devices/:deviceId/role', async (request, reply) => {
		const params = z.object({ deviceId: z.string().min(1).max(64) }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		await pool.query('delete from device_roles where device_id = $1 and event_id = $2', [params.data.deviceId, eventId]);
		return reply.send({ ok: true });
	});

	/**
	 * Was DIESES Gerät sein soll -- vom Client beim Öffnen der
	 * Ausgabestellen-Auswahl gefragt, um direkt in seine Station zu springen.
	 *
	 * Bewusst ohne Anmeldung erreichbar (siehe auth/requireAuth.ts: lesende
	 * Betriebsrouten bleiben offen) und bewusst OHNE Geheimnis in der Antwort:
	 * Sie sagt nur, welche Ausgabestelle dieses Gerät üblicherweise bedient --
	 * dieselbe Information, die im Zelt an der Wand hängt.
	 */
	app.get('/devices/:deviceId/role', async (request, reply) => {
		const params = z.object({ deviceId: z.string().min(1).max(64) }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.send({ role: null });

		const { rows } = await pool.query<{
			role: string;
			station_id: string | null;
			name: string | null;
			station_ansicht: 'beide' | 'gesamt' | null;
		}>(
			'select role, station_id, name, station_ansicht from device_roles where device_id = $1 and event_id = $2',
			[params.data.deviceId, eventId]
		);
		const z0 = rows[0];
		return reply.send({
			role: z0
				? { role: z0.role, stationId: z0.station_id, name: z0.name, stationAnsicht: z0.station_ansicht }
				: null
		});
	});
}
