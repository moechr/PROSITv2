import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db.js';
import { generateToken, hashToken, identifyAgent } from '../printing/agents.js';
import { erkennenAnfordern, erkennenMeldung, erkennenStand } from '../printing/erkennen.js';
import { packePrintAgentBundle, PrintAgentSourceMissingError } from '../provisioning/printAgentBundle.js';
import { buildSetupScript } from '../provisioning/setupScript.js';
import { issueToken } from '../auth/token.js';

/**
 * Wo der Quelltext des Druck-Agenten zu finden ist -- ein schreibgeschützter
 * Bind-Mount von apps/print-agent (siehe infra/docker-compose.*.yml), NICHT
 * Teil des Docker-Build-Kontexts dieses Servers (der ist auf apps/server
 * begrenzt, siehe Dockerfile). Ein Bind-Mount statt eines COPY-Schritts hält
 * den ausgelieferten Stand automatisch mit dem Quelltext auf der Maschine
 * synchron -- kein separater Build- oder Veröffentlichungsschritt, den man
 * vergessen könnte. Über eine Umgebungsvariable überschreibbar, damit die
 * lokale Entwicklung ohne Docker auf die echte apps/print-agent/-Quelle im
 * Arbeitsverzeichnis zeigen kann -- als Konstante am Modulanfang gelesen,
 * nicht je Anfrage (dieselbe Lehre wie bei PUBLIC_DEMO in app.ts).
 */
const PRINT_AGENT_SOURCE_DIR = process.env.PRINT_AGENT_SOURCE_DIR ?? '/print-agent-source';

/**
 * Auto-Provisionierung einer Station (Ebene 11).
 *
 * Der Anlass, hands-on formuliert (2026-08-27): "ich dachte eher an eine
 * autoprovisionierung des kompletten station. nicht nur welche seite geöffnet
 * wird. zb auch die drucker sollen automatisch eingerichtet und zugewiesen
 * werden, auch ob der agent auf einer station aktiviert werden soll."
 *
 * Der Zuschnitt folgt daraus: Eine frisch aufgesetzte Maschine soll sich an
 * ihrem **Hostnamen** ihr komplettes Profil holen -- Ansicht, Ausgabestelle,
 * Druck-Agent ja/nein, Drucker samt lokaler Abbildung -- und sich danach
 * selbst einrichten. Vorbereitet wird das auf der Werkbank, lange bevor die
 * Maschine existiert.
 *
 * Warum der Hostname und nicht die vorhandene Gerätekennung: Die entsteht im
 * Browser-Speicher, also erst, wenn jemand am Gerät die App geöffnet hat.
 * Damit lässt sich nichts vorbereiten. Der Hostname dagegen wird beim
 * Aufsetzen des Systems vergeben (beim Raspberry Pi schon im Imager) und ist
 * damit die einzige Identität, die eine Maschine von Anfang an mitbringt.
 */
export function registerProvisioningRoutes(app: FastifyInstance) {
	/** Dieselbe "das aktuelle Event"-Konvention wie in den übrigen Routen. */
	async function currentEventId(): Promise<string | null> {
		const { rows } = await getPool().query<{ id: string }>('select id from events order by created_at desc limit 1');
		return rows[0]?.id ?? null;
	}

	/**
	 * Ist das Aufbaufenster gerade offen?
	 *
	 * Eine frisch aufgesetzte Maschine hat nichts, womit sie sich ausweisen
	 * könnte -- und der Vorgang, der ihr einen Zugang verschafft, wäre sonst
	 * selbst zugangspflichtig. Statt eines Geheimnisses je Maschine (das man
	 * abtippen müsste, also genau das, was hier wegfallen soll) ein
	 * ausdrücklich eingeschaltetes, **ablaufendes** Fenster.
	 */
	async function aufbauOffen(eventId: string): Promise<boolean> {
		const { rows } = await getPool().query<{ offen: boolean }>(
			'select (provisioning_until is not null and provisioning_until > now()) as offen from events where id = $1',
			[eventId]
		);
		return rows[0]?.offen === true;
	}

	const hostnameSchema = z
		.string()
		.min(1)
		.max(63)
		// Nach RFC 1123: darf weder mit einem Bindestrich anfangen noch auf einen
		// enden. Streng, weil der Hostname hier die Identität einer Maschine ist
		// -- ein Wert, den das Netz später gar nicht auflösen könnte, gehört
		// beim Anlegen abgewiesen und nicht erst beim Aufbau entdeckt.
		.regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/, 'Nur Kleinbuchstaben, Ziffern und Bindestriche (nicht am Rand).');

	// ------------------------------------------------------------ Verwaltung

	app.get('/device-profiles', async (_request, reply) => {
		const eventId = await currentEventId();
		if (!eventId) return reply.send({ profiles: [], provisioningUntil: null });

		const pool = getPool();
		const { rows } = await pool.query(
			`select p.hostname, p.role, p.station_id, p.station_ansicht, p.agent_enabled, p.label, p.staff_id, p.provisioned_at,
			        coalesce(
			          (select json_agg(json_build_object(
			             'printInstanceId', dpp.print_instance_id,
			             'printerName', pi.name,
			             'target', dpp.target,
			             'autoCreate', dpp.auto_create
			           ) order by pi.name)
			           from device_profile_printers dpp
			           join print_instances pi on pi.id = dpp.print_instance_id
			           where dpp.event_id = p.event_id and dpp.hostname = p.hostname),
			          '[]'::json
			        ) as printers,
			        -- Was der Agent DIESER Maschine als lokale Warteschlangen gemeldet
			        -- hat (siehe POST /print-agents/me/printers unten) -- Grundlage der
			        -- Auswahlhilfe in der Verwaltung, damit niemand eine USB-Warte-
			        -- schlangenname erraten muss. print_agents.name ist der Hostname,
			        -- siehe Kommentar bei /print-agents/me/config. Vor der ersten
			        -- Kopplung (noch kein passender Agent) oder vor dem ersten Start
			        -- (noch keine Meldung) bleibt es bei einer leeren Liste.
			        coalesce(pa.local_printers, '[]'::jsonb) as local_printers
			   from device_profiles p
			   left join print_agents pa on pa.event_id = p.event_id and pa.name = p.hostname
			  where p.event_id = $1
			  order by p.hostname`,
			[eventId]
		);

		const { rows: fenster } = await pool.query<{ provisioning_until: Date | null }>(
			'select provisioning_until from events where id = $1',
			[eventId]
		);

		return reply.send({
			profiles: rows.map((r) => ({
				hostname: r.hostname,
				role: r.role,
				stationId: r.station_id,
				stationAnsicht: r.station_ansicht,
				agentEnabled: r.agent_enabled,
				label: r.label,
				staffId: r.staff_id,
				provisionedAt: r.provisioned_at ? new Date(r.provisioned_at).getTime() : null,
				printers: r.printers,
				localPrinters: r.local_printers
			})),
			provisioningUntil: fenster[0]?.provisioning_until ? new Date(fenster[0].provisioning_until).getTime() : null
		});
	});

	const profilSchema = z.object({
		role: z.enum(['bedienung', 'station', 'kasse', 'verwaltung']),
		stationId: z.string().uuid().nullable(),
		// Ansicht der Ausgabestelle beim Einschalten (Migration 0054). Optional,
		// damit eine ältere Verwaltung (Zentrale, alter Browser-Stand) beim
		// Speichern nicht abgewiesen wird; fehlt sie, gilt die Vorgabe "beide".
		stationAnsicht: z.enum(['beide', 'gesamt']).nullable().default(null),
		agentEnabled: z.boolean(),
		label: z.string().max(80).nullable(),
		// Für die automatische Anmeldung (siehe GET /provision/:hostname unten).
		// Bewusst optional: Ein Gerät ohne hinterlegte Person bekommt kein
		// Auto-Login-Token und landet wie bisher auf der Anmeldemaske -- kein
		// Rückschritt gegenüber heute.
		staffId: z.string().uuid().nullable(),
		printers: z
			.array(
				z.object({
					printInstanceId: z.string().uuid(),
					target: z.string().min(1).max(200),
					autoCreate: z.boolean()
				})
			)
			.default([])
	});

	app.put('/device-profiles/:hostname', async (request, reply) => {
		const params = z.object({ hostname: hostnameSchema }).safeParse(request.params);
		const body = profilSchema.safeParse(request.body);
		if (!params.success || !body.success) {
			return reply.code(400).send({ error: 'invalid_request', details: params.error?.flatten() ?? body.error?.flatten() });
		}

		const eventId = await currentEventId();
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const pool = getPool();
		const client = await pool.connect();
		try {
			await client.query('begin');
			await client.query(
				`insert into device_profiles (event_id, hostname, role, station_id, station_ansicht, agent_enabled, label, staff_id)
				 values ($1, $2, $3, $4, $5, $6, $7, $8)
				 on conflict (event_id, hostname) do update
				 set role = excluded.role, station_id = excluded.station_id, station_ansicht = excluded.station_ansicht,
				     agent_enabled = excluded.agent_enabled, label = excluded.label, staff_id = excluded.staff_id`,
				[
					eventId,
					params.data.hostname,
					body.data.role,
					body.data.stationId,
					body.data.stationAnsicht,
					body.data.agentEnabled,
					body.data.label,
					body.data.staffId
				]
			);
			// Ist die Maschine schon eingerichtet, gilt eine geänderte Ansicht
			// sofort (hands-on 2026-12-12): Der Browser liest beim Einschalten
			// device_roles, und dorthin kam sie bisher nur beim nächsten
			// Einrichten. Nur bestehende Zeilen -- angelegt wird die Zuordnung
			// weiter von der Provisionierung.
			await client.query('update device_roles set station_ansicht = $3 where event_id = $1 and device_id = $2', [
				eventId,
				params.data.hostname,
				body.data.stationAnsicht
			]);
			// Druckerliste vollständig ersetzen statt zu mischen: Die Oberfläche
			// schickt immer den kompletten Stand, und ein Mischen würde eine
			// entfernte Zuordnung stillschweigend stehen lassen.
			await client.query('delete from device_profile_printers where event_id = $1 and hostname = $2', [
				eventId,
				params.data.hostname
			]);
			for (const drucker of body.data.printers) {
				await client.query(
					`insert into device_profile_printers (event_id, hostname, print_instance_id, target, auto_create)
					 values ($1, $2, $3, $4, $5)`,
					[eventId, params.data.hostname, drucker.printInstanceId, drucker.target, drucker.autoCreate]
				);
			}
			await client.query('commit');
		} catch (err) {
			await client.query('rollback');
			throw err;
		} finally {
			client.release();
		}

		return reply.send({ ok: true });
	});

	/**
	 * „Erkennen“: Der Agent dieses Geräts druckt einen Zettel auf eine seiner
	 * gemeldeten Warteschlangen (printing/erkennen.ts). Abgeholt wird der
	 * Auftrag mit der nächsten Meldung des Agenten, also nach wenigen Sekunden.
	 */
	app.post('/device-profiles/:hostname/erkennen', async (request, reply) => {
		const params = z.object({ hostname: hostnameSchema }).safeParse(request.params);
		const body = z.object({ queue: z.string().min(1).max(200) }).safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const eventId = await currentEventId();
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const ergebnis = await erkennenAnfordern(getPool(), eventId, params.data.hostname, body.data.queue);
		if (!ergebnis.ok) {
			return reply.code(404).send({
				error: ergebnis.grund,
				message:
					ergebnis.grund === 'kein_agent'
						? `Auf ${params.data.hostname} läuft noch kein Druck-Agent.`
						: `Die Warteschlange "${body.data.queue}" hat ${params.data.hostname} nicht gemeldet.`
			});
		}
		return reply.send({ auftrag: ergebnis.auftrag });
	});

	app.get('/device-profiles/:hostname/erkennen/:auftrag', async (request, reply) => {
		const params = z.object({ hostname: hostnameSchema, auftrag: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });
		const eventId = await currentEventId();
		if (!eventId) return reply.code(404).send({ error: 'no_event' });
		const stand = await erkennenStand(getPool(), eventId, params.data.auftrag);
		if (!stand) return reply.code(404).send({ error: 'not_found' });
		return reply.send(stand);
	});

	app.delete('/device-profiles/:hostname', async (request, reply) => {
		const params = z.object({ hostname: hostnameSchema }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const eventId = await currentEventId();
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		await getPool().query('delete from device_profiles where event_id = $1 and hostname = $2', [
			eventId,
			params.data.hostname
		]);
		return reply.send({ ok: true });
	});

	/**
	 * Aufbaufenster öffnen oder schließen.
	 *
	 * Mit Ablauf statt Dauerschalter: Ein Schalter, den man einschaltet und
	 * vergisst, ist eine Dauerlücke -- und vergessen wird er sicher, weil man
	 * ihn genau dann bräuchte, wenn man mit anderem beschäftigt ist.
	 */
	app.post('/provisioning-window', async (request, reply) => {
		const body = z.object({ minutes: z.number().int().min(0).max(24 * 60) }).safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const eventId = await currentEventId();
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const bis = body.data.minutes === 0 ? null : new Date(Date.now() + body.data.minutes * 60_000);
		await getPool().query('update events set provisioning_until = $1 where id = $2', [bis, eventId]);
		return reply.send({ provisioningUntil: bis ? bis.getTime() : null });
	});

	// --------------------------------------------------------- Provisionierung

	/**
	 * Das Einrichtungsskript, ausgeliefert vom Server selbst.
	 *
	 * Dadurch steckt seine Adresse schon darin, und auf der frischen Maschine
	 * bleibt genau eine Zeile zu tippen -- ohne IP abzuschreiben:
	 *
	 *   curl -fsSL http://<server>:3000/setup-station.sh | sudo bash
	 *
	 * Die Adresse der Weboberfläche lässt sich von hier aus nicht sicher
	 * ableiten (hinter Caddy gleiche Herkunft, im LAN ein eigener Port).
	 * Deshalb: `WEB_BASE_URL` wenn gesetzt, sonst `?web=` an der Anfrage,
	 * sonst derselbe Host auf dem Standard-Webport. Die Vermutung steht als
	 * Kommentar im erzeugten Skript, damit sie nicht stillschweigend falsch ist.
	 *
	 * Hinter Caddy schneidet `handle_path /api/*` das Präfix ab, bevor die
	 * Anfrage hier ankommt. Caddy reicht es deshalb als `X-Forwarded-Prefix`
	 * mit (siehe infra/Caddyfile*): Ohne das zeigte `SERVER` im Skript auf die
	 * Weboberfläche, und `/provision/...` lieferte deren HTML statt des Profils.
	 * Mit Präfix liegt die Weboberfläche am selben Origin, nicht auf :5183.
	 *
	 * `return reply` ist Pflicht: Ohne das kam das Skript mit
	 * @fastify/compress als gzip mit `content-length: 0` an (real auf prosit-a,
	 * 2026-10-30, „stream closed prematurely" im Log).
	 */
	app.get('/setup-station.sh', async (request, reply) => {
		const proto = (request.headers['x-forwarded-proto'] as string | undefined) ?? 'http';
		const host = request.headers.host ?? 'localhost:3000';
		const prefix = ((request.headers['x-forwarded-prefix'] as string | undefined) ?? '').replace(/\/+$/, '');
		const serverBase = `${proto}://${host}${prefix}`;

		const query = z.object({ web: z.string().url().optional() }).safeParse(request.query);
		const webBase =
			process.env.WEB_BASE_URL ??
			(query.success ? query.data.web : undefined) ??
			(prefix ? `${proto}://${host}` : `${proto}://${host.split(':')[0]}:5183`);

		return reply
			.header('Content-Type', 'text/x-shellscript; charset=utf-8')
			.send(buildSetupScript(serverBase.replace(/\/+$/, ''), webBase.replace(/\/+$/, '')));
	});

	/**
	 * Der Agent-Code selbst, gebündelt zum Download -- Fortsetzung von
	 * `GET /setup-station.sh` oben. Ohne das musste der fertig eingerichtete
	 * systemd-Dienst darauf warten, dass jemand `apps/print-agent` von Hand
	 * nach `/opt/prosit-print-agent` kopiert -- genau der Handgriff, den die
	 * Auto-Provisionierung eigentlich abschaffen sollte (hands-on gefunden,
	 * 2026-09-01: "wird der Druckeragent auch auf den Stationen selbst
	 * eingerichtet?"). Das eigentliche Packen steckt in
	 * `provisioning/printAgentBundle.ts` -- als eigene, parametrisierte
	 * Funktion statt hier inline, damit sie sich mit einem Test-Verzeichnis
	 * prüfen lässt statt über die Ladezeit einer Umgebungsvariable.
	 */
	app.get('/print-agent-bundle.tar.gz', async (_request, reply) => {
		try {
			const bundle = await packePrintAgentBundle(PRINT_AGENT_SOURCE_DIR);
			reply.header('Content-Type', 'application/gzip');
			reply.header('Content-Disposition', 'attachment; filename="print-agent-bundle.tar.gz"');
			return reply.send(bundle.stream);
		} catch (err) {
			if (err instanceof PrintAgentSourceMissingError) {
				return reply.code(503).send({
					error: 'quelle_fehlt',
					message: `Der Druck-Agent-Quelltext ist auf diesem Server nicht eingebunden (${PRINT_AGENT_SOURCE_DIR}). Siehe infra/docker-compose.*.yml (Bind-Mount von apps/print-agent).`
				});
			}
			throw err;
		}
	});

	/**
	 * Was diese Maschine sein soll -- die Anfrage, die das Einrichtungsskript
	 * auf der frischen Kiste stellt.
	 *
	 * Antwortet nur im offenen Aufbaufenster. Ein bereits provisioniertes
	 * Gerät darf sein Profil auch danach noch holen (der Agent frischt damit
	 * seine Druckerzuordnung auf), erkennbar am Agent-Token; das läuft über
	 * die eigene Route weiter unten.
	 */
	app.get('/provision/:hostname', async (request, reply) => {
		const params = z.object({ hostname: hostnameSchema }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const eventId = await currentEventId();
		if (!eventId) return reply.code(404).send({ error: 'no_event' });
		if (!(await aufbauOffen(eventId))) {
			return reply.code(403).send({
				error: 'aufbau_geschlossen',
				message: 'Der Aufbaumodus ist nicht eingeschaltet. In der Verwaltung unter Geräte einschalten.'
			});
		}

		const profil = await ladeProfil(eventId, params.data.hostname);
		if (!profil) {
			return reply.code(404).send({
				error: 'kein_profil',
				message: `Für den Hostnamen "${params.data.hostname}" ist kein Geräteprofil hinterlegt.`
			});
		}

		await getPool().query(
			'update device_profiles set provisioned_at = now() where event_id = $1 and hostname = $2',
			[eventId, params.data.hostname]
		);

		// Brücke zu `device_roles` (Migration 0039, Verwaltung -> Geräte): Die
		// Kiosk-Adresse trägt den Hostnamen mit (?geraet=...), der Client
		// übernimmt ihn beim ersten Start als seine dauerhafte Gerätekennung
		// (siehe deviceId.ts). Trägt der Server hier dieselbe Zeile in
		// `device_roles` ein, greift ab dem allerersten Start dieselbe, schon
		// gebaute und getestete Sprung-Logik ("Ausgabestelle beim Einschalten")
		// -- ohne einen zweiten, parallelen Mechanismus. Bewusst bei JEDEM
		// Abruf, nicht nur beim ersten: Ändert sich das Profil (andere
		// Ausgabestelle), zieht das nächste Öffnen des Aufbaufensters die
		// Zuordnung automatisch nach.
		await getPool().query(
			`insert into device_roles (device_id, event_id, role, station_id, name, station_ansicht) values ($1, $2, $3, $4, $5, $6)
			 on conflict (device_id, event_id) do update
			 set role = excluded.role, station_id = excluded.station_id, name = excluded.name,
			     station_ansicht = excluded.station_ansicht`,
			[params.data.hostname, eventId, profil.role, profil.stationId, profil.label ?? profil.hostname, profil.stationAnsicht]
		);

		// Auto-Login-Token nur, wenn eine Person hinterlegt ist -- sonst wie
		// bisher die Anmeldemaske. Ausgestellt genau hier statt über eine
		// eigene Route: Es soll keinen zweiten Weg an ein Token geben, der
		// unabhängig vom Aufbaufenster funktioniert.
		let autoLogin:
			| {
					token: string;
					staffId: string;
					name: string;
					allowedViews: string[];
					pinSet: boolean;
					fontScale: 'klein' | 'normal' | 'gross' | 'sehr-gross';
					confirmBeforePayment: boolean | null;
					tableEntryMode: 'liste' | 'nummer' | null;
					productPickerMode: 'kacheln' | 'suche' | null;
					keyboardLayout: 'alphabet' | 'qwertz';
					language: 'de' | 'en' | null;
			  }
			| null = null;
		if (profil.staffId) {
			const { rows } = await getPool().query<{
				name: string;
				role: string;
				allowed_views: string[];
				token_version: number;
				pin_hash: string | null;
				font_scale: 'klein' | 'normal' | 'gross' | 'sehr-gross';
				confirm_before_payment: boolean | null;
				table_entry_mode: 'liste' | 'nummer' | null;
				product_picker_mode: 'kacheln' | 'suche' | null;
				keyboard_layout: 'alphabet' | 'qwertz';
				language: 'de' | 'en' | null;
			}>(
				`select name, role, allowed_views, token_version, pin_hash,
				        font_scale, confirm_before_payment, table_entry_mode, product_picker_mode, keyboard_layout, language
				   from staff where id = $1`,
				[profil.staffId]
			);
			const staff = rows[0];
			if (staff) {
				autoLogin = {
					token: issueToken({
						staffId: profil.staffId,
						name: staff.name,
						role: staff.role as 'kellner' | 'station' | 'admin',
						allowedViews: staff.allowed_views,
						tokenVersion: staff.token_version
					}),
					staffId: profil.staffId,
					name: staff.name,
					allowedViews: staff.allowed_views,
					pinSet: staff.pin_hash !== null,
					// Dieselben persönlichen Einstellungen wie bei der normalen
					// Anmeldung (routes/auth.ts, POST /login) -- ein Kiosk-Gerät mit
					// Auto-Login soll die zugeordnete Person genauso vollständig
					// anmelden wie ein manueller Login, nicht nur mit Token+Rechten.
					fontScale: staff.font_scale,
					confirmBeforePayment: staff.confirm_before_payment,
					tableEntryMode: staff.table_entry_mode,
					productPickerMode: staff.product_picker_mode,
					keyboardLayout: staff.keyboard_layout,
					language: staff.language
				};
			}
			// Fehlt die Person (gelöscht, seit das Profil angelegt wurde): kein
			// Abbruch. Das Skript läuft durch, das Gerät landet eben auf der
			// Anmeldemaske -- besser als eine Provisionierung, die an einem
			// Detail scheitert, das vor Ort mit einer neuen Anmeldung behoben ist.
		}

		return reply.send({ ...profil, autoLogin });
	});

	/**
	 * Agent-Zugang für diese Maschine ausstellen -- der Ersatz für den
	 * Kopplungscode, den bisher jemand von Hand eingetippt hat.
	 *
	 * Bewusst **idempotent je Hostname**: Ein zweiter Lauf des Skripts (weil
	 * die erste Installation schiefging) soll keinen zweiten Agenten in der
	 * Liste hinterlassen. Der alte Token wird dabei ungültig -- gewollt, denn
	 * die Maschine hat ihn ohnehin verloren.
	 */
	app.post('/provision/:hostname/agent', async (request, reply) => {
		const params = z.object({ hostname: hostnameSchema }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const eventId = await currentEventId();
		if (!eventId) return reply.code(404).send({ error: 'no_event' });
		if (!(await aufbauOffen(eventId))) return reply.code(403).send({ error: 'aufbau_geschlossen' });

		const profil = await ladeProfil(eventId, params.data.hostname);
		if (!profil) return reply.code(404).send({ error: 'kein_profil' });
		if (!profil.agentEnabled) {
			return reply.code(409).send({
				error: 'agent_nicht_vorgesehen',
				message: 'Für dieses Gerät ist kein Druck-Agent vorgesehen.'
			});
		}

		// Dieselben Helfer wie bei der Kopplung von Hand (printing/agents.ts),
		// nicht nachgebaut: Ein abweichendes Hash-Format fiele erst auf, wenn
		// der Agent im Betrieb keinen Job mehr bekommt. Klartext existiert
		// genau einmal, gespeichert wird nur der Hash.
		const token = generateToken();
		const tokenHash = hashToken(token);
		const pool = getPool();

		const { rows } = await pool.query<{ id: string }>(
			`insert into print_agents (event_id, name, token_hash) values ($1, $2, $3)
			 returning id`,
			[eventId, params.data.hostname, tokenHash]
		);
		// Ältere Agenten desselben Hostnamens aufräumen -- siehe Kommentar oben.
		await pool.query('delete from print_agents where event_id = $1 and name = $2 and id <> $3', [
			eventId,
			params.data.hostname,
			rows[0].id
		]);

		return reply.code(201).send({ agentId: rows[0].id, token });
	});

	/**
	 * Was der Agent drucken soll -- vom Agenten selbst geholt, mit seinem
	 * eigenen Token.
	 *
	 * Damit ist der Server die maßgebliche Quelle der Zuordnung "welcher
	 * Server-Drucker liegt auf welcher lokalen Warteschlange", statt der
	 * `config.json` auf der jeweiligen Maschine. Der Agent hält die Antwort
	 * lokal vor (siehe apps/print-agent/src/config.ts) und bleibt damit
	 * startfähig, wenn der Server gerade nicht da ist.
	 *
	 * Läuft NICHT über das Aufbaufenster, sondern über den Agent-Token: Das
	 * hier ist Dauerbetrieb, keine Erstinstallation.
	 */
	app.get('/print-agents/me/config', async (request, reply) => {
		const agent = await identifyAgent(getPool(), request.headers.authorization);
		if (!agent) return reply.code(401).send({ error: 'unknown_agent' });

		// `print_agents.name` IST der Hostname -- so legt die Provisionierung
		// ihn an. Ein von Hand gekoppelter Agent trägt dort den frei gewählten
		// Namen; findet sich dazu kein Profil, bleibt es bei der lokalen
		// Zuordnung, und nichts ändert sich für ihn.
		const profil = await ladeProfil(agent.eventId, agent.name);
		return reply.send({
			hostname: agent.name,
			hatProfil: profil !== null,
			printers: (profil?.printers ?? []).map((d) => ({
				printInstanceId: d.printInstanceId,
				printInstanceName: d.printerName,
				target: d.target
			}))
		});
	});

	/**
	 * Der Agent meldet, welche Drucker das Betriebssystem dort kennt.
	 *
	 * Ohne das könnte man in der Verwaltung zwar eine Zuordnung eintippen,
	 * aber nicht sehen, worauf -- gerade bei USB-Druckern, deren
	 * Warteschlangenname erst auf der Maschine entsteht.
	 */
	app.post('/print-agents/me/printers', async (request, reply) => {
		const agent = await identifyAgent(getPool(), request.headers.authorization);
		if (!agent) return reply.code(401).send({ error: 'unknown_agent' });

		const body = z
			.object({
				printers: z
					.array(
						z.object({
							name: z.string().min(1).max(200),
							detail: z.string().max(200).nullable(),
							// Ab dem Agenten mit „Erkennen“ (Migration 0060); ältere melden nur Name und Detail.
							serial: z.string().max(200).nullable().optional(),
							usbPort: z.string().max(200).nullable().optional(),
							uri: z.string().max(500).nullable().optional()
						})
					)
					.max(50),
				erkannt: z
					.object({ auftrag: z.string().uuid(), ok: z.boolean(), fehler: z.string().max(1000).nullable() })
					.nullable()
					.optional()
			})
			.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		await getPool().query('update print_agents set local_printers = $2 where id = $1', [
			agent.id,
			JSON.stringify(body.data.printers)
		]);
		const erkennen = await erkennenMeldung(getPool(), agent.id, body.data.erkannt);
		return reply.send({ ok: true, erkennen });
	});

	/** Gemeinsame Form für Verwaltung und Provisionierung. */
	async function ladeProfil(eventId: string, hostname: string) {
		const { rows } = await getPool().query(
			`select p.hostname, p.role, p.station_id, p.station_ansicht, p.agent_enabled, p.label, p.staff_id,
			        s.name as station_name,
			        coalesce(
			          (select json_agg(json_build_object(
			             'printInstanceId', dpp.print_instance_id,
			             'printerName', pi.name,
			             'target', dpp.target,
			             'autoCreate', dpp.auto_create,
			             'transport', pi.transport,
			             'host', pi.host,
			             'port', pi.port
			           ) order by pi.name)
			           from device_profile_printers dpp
			           join print_instances pi on pi.id = dpp.print_instance_id
			           where dpp.event_id = p.event_id and dpp.hostname = p.hostname),
			          '[]'::json
			        ) as printers
			   from device_profiles p
			   left join stations s on s.id = p.station_id
			  where p.event_id = $1 and p.hostname = $2`,
			[eventId, hostname]
		);
		const r = rows[0];
		if (!r) return null;
		return {
			hostname: r.hostname,
			role: r.role as 'bedienung' | 'station' | 'kasse' | 'verwaltung',
			stationId: r.station_id as string | null,
			stationName: r.station_name as string | null,
			stationAnsicht: r.station_ansicht as 'beide' | 'gesamt' | null,
			agentEnabled: r.agent_enabled as boolean,
			label: r.label as string | null,
			staffId: r.staff_id as string | null,
			printers: r.printers as {
				printInstanceId: string;
				printerName: string;
				target: string;
				autoCreate: boolean;
				transport: string;
				host: string | null;
				port: number | null;
			}[]
		};
	}
}
