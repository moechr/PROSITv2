import { randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { hashToken } from '../printing/agents.js';

/**
 * Auto-Provisionierung (Ebene 11).
 *
 * Der Kern ist nicht, dass ein Profil ausgeliefert wird -- das ist eine
 * Abfrage. Der Kern ist das **Aufbaufenster**: Die Provisionierung darf ohne
 * Anmeldung laufen, weil eine frisch aufgesetzte Maschine nichts hat, womit
 * sie sich ausweisen könnte. Diese Ausnahme muss eng sein und sich von selbst
 * schließen, sonst ist sie eine Dauerlücke. Genau darauf zielen die meisten
 * Fälle hier.
 */
describe.skipIf(!process.env.DATABASE_URL)('Auto-Provisionierung', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let app: Awaited<ReturnType<typeof buildApp>>;
	let eventId: string;
	let stationId: string;
	let printerId: string;
	let adminToken: string;
	let kellnerToken: string;
	const hostname = `teststation-${Date.now()}`;

	beforeAll(async () => {
		app = await buildApp();
		await app.ready();

		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('provision-test') returning id"))
			.rows[0].id;
		stationId = (
			await pool.query<{ id: string }>('insert into stations (event_id, name) values ($1, $2) returning id', [
				eventId,
				'Test-Ausgabe'
			])
		).rows[0].id;
		printerId = (
			await pool.query<{ id: string }>(
				`insert into print_instances (event_id, name, transport, host, port)
				 values ($1, $2, 'network', '10.0.0.9', 9100) returning id`,
				[eventId, 'Test-Drucker']
			)
		).rows[0].id;

		const adminId = (
			await pool.query<{ id: string }>(
				`insert into staff (event_id, name, role, allowed_views)
				 values ($1, $2, 'admin', array['verwaltung']) returning id`,
				[eventId, `Provision-Admin ${randomUUID()}`]
			)
		).rows[0].id;
		adminToken = (await app.inject({ method: 'POST', url: '/login', payload: { staffId: adminId } })).json().token;

		const kellnerId = (
			await pool.query<{ id: string }>(
				`insert into staff (event_id, name, role, allowed_views)
				 values ($1, $2, 'kellner', array['bedienung']) returning id`,
				[eventId, `Provision-Kellner ${randomUUID()}`]
			)
		).rows[0].id;
		kellnerToken = (await app.inject({ method: 'POST', url: '/login', payload: { staffId: kellnerId } })).json().token;
	});

	afterAll(async () => {
		await app.close();
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	beforeEach(async () => {
		// Jeder Fall beginnt mit geschlossenem Fenster -- der Normalzustand.
		await pool.query('update events set provisioning_until = null where id = $1', [eventId]);
	});

	async function profilAnlegen(agentEnabled = true, staffId: string | null = null) {
		return app.inject({
			method: 'PUT',
			url: `/device-profiles/${hostname}`,
			headers: { authorization: `Bearer ${adminToken}` },
			payload: {
				role: 'station',
				stationId,
				agentEnabled,
				label: 'Küchen-Display',
				staffId,
				printers: [{ printInstanceId: printerId, target: 'os:Kueche', autoCreate: true }]
			}
		});
	}

	async function fensterOeffnen(minutes = 60) {
		return app.inject({
			method: 'POST',
			url: '/provisioning-window',
			headers: { authorization: `Bearer ${adminToken}` },
			payload: { minutes }
		});
	}

	it('legt ein Profil an und gibt es der Maschine bei offenem Fenster heraus', async () => {
		expect((await profilAnlegen()).statusCode).toBe(200);
		await fensterOeffnen();

		// Ohne Token -- genau so fragt das Einrichtungsskript auf der frischen Kiste.
		const res = await app.inject({ method: 'GET', url: `/provision/${hostname}` });
		expect(res.statusCode).toBe(200);
		const profil = res.json();
		expect(profil.role).toBe('station');
		expect(profil.stationId).toBe(stationId);
		expect(profil.stationName).toBe('Test-Ausgabe');
		expect(profil.agentEnabled).toBe(true);
		// Adresse und Port kommen mit: Ohne sie könnte das Skript die
		// Druckerwarteschlange nicht selbst anlegen.
		expect(profil.printers).toEqual([
			expect.objectContaining({ target: 'os:Kueche', autoCreate: true, transport: 'network', host: '10.0.0.9', port: 9100 })
		]);
		expect(profil.autoLogin, 'ohne hinterlegte Person darf es kein Auto-Login geben').toBeNull();
	});

	it('trägt sich als Brücke in device_roles ein -- ab dem ersten Abruf greift die bestehende Sprung-Logik', async () => {
		await profilAnlegen();
		await fensterOeffnen();
		await app.inject({ method: 'GET', url: `/provision/${hostname}` });

		// Dieselbe Route, die Verwaltung -> Geräte und der Cold-Start-Sprung auf
		// / verwenden -- kein Sonderweg für provisionierte Geräte.
		const rolle = await app.inject({ method: 'GET', url: `/devices/${hostname}/role` });
		expect(rolle.json().role).toEqual({ role: 'station', stationId, name: 'Küchen-Display', stationAnsicht: null });
	});

	it('nimmt die voreingestellte Ansicht der Ausgabestelle bis zum Gerät mit', async () => {
		const gespeichert = await app.inject({
			method: 'PUT',
			url: `/device-profiles/${hostname}`,
			headers: { authorization: `Bearer ${adminToken}` },
			payload: { role: 'station', stationId, stationAnsicht: 'gesamt', agentEnabled: false, label: 'Küchen-Display', staffId: null }
		});
		expect(gespeichert.statusCode).toBe(200);

		// Verwaltung sieht sie ...
		const liste = await app.inject({ method: 'GET', url: '/device-profiles', headers: { authorization: `Bearer ${adminToken}` } });
		const meins = liste.json().profiles.find((p: { hostname: string }) => p.hostname === hostname);
		expect(meins.stationAnsicht).toBe('gesamt');

		// ... das Einrichtungsskript bekommt sie ...
		await fensterOeffnen();
		const profil = (await app.inject({ method: 'GET', url: `/provision/${hostname}` })).json();
		expect(profil.stationAnsicht).toBe('gesamt');

		// ... und der Browser findet sie beim Einschalten in seiner Zuordnung.
		const rolle = await app.inject({ method: 'GET', url: `/devices/${hostname}/role` });
		expect(rolle.json().role.stationAnsicht).toBe('gesamt');

		// Eine spätere Änderung im Profil gilt sofort, ohne neues Einrichten.
		await app.inject({
			method: 'PUT',
			url: `/device-profiles/${hostname}`,
			headers: { authorization: `Bearer ${adminToken}` },
			payload: { role: 'station', stationId, stationAnsicht: 'beide', agentEnabled: false, label: 'Küchen-Display', staffId: null }
		});
		expect((await app.inject({ method: 'GET', url: `/devices/${hostname}/role` })).json().role.stationAnsicht).toBe('beide');

		// Ein Profil ohne Angabe (ältere Verwaltung) fällt auf die Vorgabe zurück.
		await profilAnlegen();
		await app.inject({ method: 'GET', url: `/provision/${hostname}` });
		expect((await app.inject({ method: 'GET', url: `/devices/${hostname}/role` })).json().role.stationAnsicht).toBeNull();
	});

	it('stellt ein gültiges Auto-Login-Token samt Freigaben aus, wenn eine Person hinterlegt ist', async () => {
		const stationPerson = (
			await pool.query<{ id: string }>(
				`insert into staff (event_id, name, role, allowed_views)
				 values ($1, $2, 'station', array['station']) returning id`,
				[eventId, `Küchen-Person ${randomUUID()}`]
			)
		).rows[0].id;

		await profilAnlegen(true, stationPerson);
		await fensterOeffnen();

		const res = await app.inject({ method: 'GET', url: `/provision/${hostname}` });
		const autoLogin = res.json().autoLogin;
		expect(autoLogin.staffId).toBe(stationPerson);
		// Ohne diese Freigaben griffe clientseitig die "frische Installation"-
		// Ausnahme (leere allowedViews = uneingeschränkter Zugriff) -- ein
		// Auto-Login-Token OHNE Freigaben wäre also keine Anmeldung als diese
		// Person, sondern versehentlich mehr.
		expect(autoLogin.allowedViews).toEqual(['station']);
		expect(autoLogin.pinSet).toBe(false);
		// Dieselben persönlichen Einstellungen wie bei einer manuellen
		// Anmeldung (routes/auth.ts, POST /login) -- ein Auto-Login soll die
		// zugeordnete Person genauso vollständig anmelden.
		expect(autoLogin.fontScale).toBe('normal');
		expect(autoLogin.confirmBeforePayment).toBeNull();
		expect(autoLogin.tableEntryMode).toBeNull();
		expect(autoLogin.productPickerMode).toBeNull();
		// Standard seit Migration 0047 (hands-on gewünscht, 2026-09-03:
		// "Quertz soll default sein"), nicht mehr 'alphabet'.
		expect(autoLogin.keyboardLayout).toBe('qwertz');

		// Und das Token trägt wirklich, gegen eine echte geschützte Route.
		const zugriff = await app.inject({
			method: 'GET',
			url: '/device-profiles',
			headers: { authorization: `Bearer ${autoLogin.token}` }
		});
		// Verwaltungsrecht fehlt der Station-Rolle -- 403, nicht 401: das
		// Token selbst ist gültig, nur die Rolle reicht nicht.
		expect(zugriff.statusCode).toBe(403);
	});

	it('gibt bei GESCHLOSSENEM Fenster nichts heraus', async () => {
		await profilAnlegen();

		const res = await app.inject({ method: 'GET', url: `/provision/${hostname}` });
		expect(res.statusCode, 'ohne Aufbaufenster wäre das eine Dauerlücke').toBe(403);
		expect(res.json().error).toBe('aufbau_geschlossen');
	});

	it('schließt das Fenster nach Ablauf von selbst', async () => {
		await profilAnlegen();
		await fensterOeffnen(60);
		expect((await app.inject({ method: 'GET', url: `/provision/${hostname}` })).statusCode).toBe(200);

		// Ablauf vorziehen statt zu warten -- geprüft wird die Bedingung, nicht die Uhr.
		await pool.query("update events set provisioning_until = now() - interval '1 minute' where id = $1", [eventId]);

		const res = await app.inject({ method: 'GET', url: `/provision/${hostname}` });
		expect(res.statusCode, 'ein abgelaufenes Fenster muss zu sein').toBe(403);
	});

	it('nennt einen unbekannten Hostnamen beim Namen', async () => {
		await fensterOeffnen();
		const res = await app.inject({ method: 'GET', url: '/provision/gibt-es-nicht' });
		expect(res.statusCode).toBe(404);
		// Auf einer frischen Kiste ohne Bildschirm ist die Meldung alles, was
		// man hat -- "404" allein hilft dort niemandem weiter.
		expect(res.json().message).toContain('gibt-es-nicht');
	});

	it('stellt einen Agent-Zugang aus, der wirklich gilt', async () => {
		await profilAnlegen(true);
		await fensterOeffnen();

		const res = await app.inject({ method: 'POST', url: `/provision/${hostname}/agent` });
		expect(res.statusCode).toBe(201);
		const { agentId, token } = res.json();

		// Der eigentliche Beweis: Der Klartext passt zum gespeicherten Hash.
		// Ein selbst gebautes Hash-Format fiele sonst erst im Betrieb auf --
		// dann nämlich, wenn der Agent keinen Job mehr bekommt.
		const { rows } = await pool.query<{ token_hash: string; name: string }>(
			'select token_hash, name from print_agents where id = $1',
			[agentId]
		);
		expect(rows[0].token_hash).toBe(hashToken(token));
		expect(rows[0].name).toBe(hostname);
	});

	it('hinterlässt bei einem zweiten Lauf keinen zweiten Agenten', async () => {
		await profilAnlegen(true);
		await fensterOeffnen();

		await app.inject({ method: 'POST', url: `/provision/${hostname}/agent` });
		await app.inject({ method: 'POST', url: `/provision/${hostname}/agent` });

		const { rows } = await pool.query<{ count: string }>(
			'select count(*) from print_agents where event_id = $1 and name = $2',
			[eventId, hostname]
		);
		// Ein zweiter Skriptlauf (weil der erste schiefging) ist der Normalfall,
		// nicht die Ausnahme -- er darf keine Karteileichen in der
		// Agentenliste hinterlassen.
		expect(Number(rows[0].count)).toBe(1);
	});

	it('stellt keinen Agent-Zugang aus, wo kein Agent vorgesehen ist', async () => {
		await profilAnlegen(false);
		await fensterOeffnen();

		const res = await app.inject({ method: 'POST', url: `/provision/${hostname}/agent` });
		expect(res.statusCode).toBe(409);
	});

	it('stellt auch bei geschlossenem Fenster keinen Agent-Zugang aus', async () => {
		await profilAnlegen(true);
		const res = await app.inject({ method: 'POST', url: `/provision/${hostname}/agent` });
		expect(res.statusCode).toBe(403);
	});

	it('ersetzt die Druckerliste, statt sie zu ergänzen', async () => {
		await profilAnlegen();
		await app.inject({
			method: 'PUT',
			url: `/device-profiles/${hostname}`,
			headers: { authorization: `Bearer ${adminToken}` },
			payload: { role: 'station', stationId, agentEnabled: true, label: null, staffId: null, printers: [] }
		});

		const { rows } = await pool.query<{ count: string }>(
			'select count(*) from device_profile_printers where event_id = $1 and hostname = $2',
			[eventId, hostname]
		);
		expect(Number(rows[0].count), 'ein entfernter Drucker blieb stehen').toBe(0);
	});

	it('verlangt für Pflege und Aufbaufenster Verwaltungsrecht', async () => {
		const geaendert = await app.inject({
			method: 'PUT',
			url: `/device-profiles/${hostname}`,
			headers: { authorization: `Bearer ${kellnerToken}` },
			payload: { role: 'station', stationId, agentEnabled: false, label: null, printers: [] }
		});
		expect(geaendert.statusCode).toBe(403);

		const fenster = await app.inject({
			method: 'POST',
			url: '/provisioning-window',
			headers: { authorization: `Bearer ${kellnerToken}` },
			payload: { minutes: 60 }
		});
		expect(fenster.statusCode, 'sonst öffnet sich das Fenster jede Bedienung selbst').toBe(403);
	});

	it('liefert dem Agenten seine Druckerzuordnung -- an seinem eigenen Token', async () => {
		await profilAnlegen(true);
		await fensterOeffnen();
		const { token } = (await app.inject({ method: 'POST', url: `/provision/${hostname}/agent` })).json();

		const res = await app.inject({
			method: 'GET',
			url: '/print-agents/me/config',
			headers: { authorization: `Bearer ${token}` }
		});
		expect(res.statusCode).toBe(200);
		expect(res.json().hatProfil).toBe(true);
		expect(res.json().printers).toEqual([
			{ printInstanceId: printerId, printInstanceName: 'Test-Drucker', target: 'os:Kueche' }
		]);

		// Ohne Token gar nichts -- die Zuordnung sagt, welcher Drucker wo hängt.
		expect((await app.inject({ method: 'GET', url: '/print-agents/me/config' })).statusCode).toBe(401);
	});

	it('nimmt die lokalen Warteschlangen des Agenten entgegen', async () => {
		await profilAnlegen(true);
		await fensterOeffnen();
		const { agentId, token } = (await app.inject({ method: 'POST', url: `/provision/${hostname}/agent` })).json();

		const res = await app.inject({
			method: 'POST',
			url: '/print-agents/me/printers',
			headers: { authorization: `Bearer ${token}` },
			payload: { printers: [{ name: 'EPSON-TM-T20', detail: 'USB' }] }
		});
		expect(res.statusCode).toBe(200);

		// Genau daraus baut die Verwaltung die Auswahlliste (siehe Test unten) --
		// ohne die Meldung müsste man den Namen einer USB-Warteschlange raten.
		const { rows } = await pool.query<{ local_printers: { name: string }[] }>(
			'select local_printers from print_agents where id = $1',
			[agentId]
		);
		expect(rows[0].local_printers).toEqual([{ name: 'EPSON-TM-T20', detail: 'USB' }]);
	});

	it('reicht die gemeldeten lokalen Warteschlangen an die Verwaltung durch', async () => {
		await profilAnlegen(true);
		await fensterOeffnen();
		// `print_agents.name` ist der Hostname -- die Zusammenführung in
		// GET /device-profiles läuft genau darüber, kein zweiter Schlüssel.
		const { token } = (await app.inject({ method: 'POST', url: `/provision/${hostname}/agent` })).json();
		await app.inject({
			method: 'POST',
			url: '/print-agents/me/printers',
			headers: { authorization: `Bearer ${token}` },
			payload: { printers: [{ name: 'EPSON-TM-T20', detail: 'USB' }] }
		});

		const res = await app.inject({
			method: 'GET',
			url: '/device-profiles',
			headers: { authorization: `Bearer ${adminToken}` }
		});
		expect(res.statusCode).toBe(200);
		const profil = res.json().profiles.find((p: { hostname: string }) => p.hostname === hostname);
		expect(profil.localPrinters).toEqual([{ name: 'EPSON-TM-T20', detail: 'USB' }]);
	});

	it('zeigt eine leere Liste, solange noch kein Agent gemeldet hat', async () => {
		// Ein zweiter Hostname eigens für diesen Fall -- der Haupt-`hostname`
		// bekommt in anderen Fällen längst einen Agenten samt Meldung.
		const frischerHostname = `${hostname}-frisch`;
		await app.inject({
			method: 'PUT',
			url: `/device-profiles/${frischerHostname}`,
			headers: { authorization: `Bearer ${adminToken}` },
			payload: { role: 'station', stationId, agentEnabled: true, label: null, staffId: null, printers: [] }
		});

		const res = await app.inject({
			method: 'GET',
			url: '/device-profiles',
			headers: { authorization: `Bearer ${adminToken}` }
		});
		const profil = res.json().profiles.find((p: { hostname: string }) => p.hostname === frischerHostname);
		// Kein Agent dieses Namens existiert -- der `left join` darf hier nicht
		// die ganze Zeile verschlucken, nur das Feld muss leer bleiben.
		expect(profil).toBeDefined();
		expect(profil.localPrinters).toEqual([]);

		await pool.query('delete from device_profiles where event_id = $1 and hostname = $2', [eventId, frischerHostname]);
	});

	it('gibt die Geräteliste nicht ohne Anmeldung heraus', async () => {
		// Sie ist der Bauplan des Fests: Hostnamen, Ausgabestellen, Drucker.
		expect((await app.inject({ method: 'GET', url: '/device-profiles' })).statusCode).toBe(401);
	});

	it('lehnt Hostnamen ab, die keine sind', async () => {
		await fensterOeffnen();
		for (const boese of ['Gross', 'mit leer', '../etc', 'ende-']) {
			const res = await app.inject({ method: 'GET', url: `/provision/${encodeURIComponent(boese)}` });
			expect(res.statusCode, `"${boese}" wurde angenommen`).toBe(400);
		}
	});

	it('liefert das Einrichtungsskript auch komprimiert vollständig aus', async () => {
		const res = await app.inject({ method: 'GET', url: '/setup-station.sh', headers: { 'accept-encoding': 'gzip' } });
		expect(res.statusCode).toBe(200);
		expect(res.headers['content-encoding']).toBe('gzip');
		expect(gunzipSync(res.rawPayload).toString()).toContain('#!/usr/bin/env bash');
	});

	it('trägt hinter Caddy das /api-Präfix ins Skript ein', async () => {
		const res = await app.inject({
			method: 'GET',
			url: '/setup-station.sh',
			headers: { host: 'prosit1.moehome.de', 'x-forwarded-proto': 'https', 'x-forwarded-prefix': '/api' }
		});
		expect(res.body).toContain('SERVER="https://prosit1.moehome.de/api"');
		expect(res.body).toContain('WEB="https://prosit1.moehome.de"');
	});

	describe('Erkennen', () => {
		const QUEUE = 'EPSON_TM-T20_123456';
		const auth = () => ({ authorization: `Bearer ${adminToken}` });

		async function agentMitWarteschlange(): Promise<string> {
			await profilAnlegen(true);
			await fensterOeffnen();
			const { token } = (await app.inject({ method: 'POST', url: `/provision/${hostname}/agent` })).json();
			const res = await app.inject({
				method: 'POST',
				url: '/print-agents/me/printers',
				headers: { authorization: `Bearer ${token}` },
				payload: {
					printers: [
						{ name: QUEUE, detail: 'idle', serial: 'X0Y0000123456', usbPort: '1-3.2', uri: 'usb://EPSON/TM-T20?serial=X0Y0000123456' }
					]
				}
			});
			expect(res.statusCode).toBe(200);
			expect(res.json().erkennen).toBeNull();
			return token;
		}

		const melden = (token: string, erkannt?: unknown) =>
			app.inject({
				method: 'POST',
				url: '/print-agents/me/printers',
				headers: { authorization: `Bearer ${token}` },
				payload: { printers: [{ name: QUEUE, detail: null }], ...(erkannt ? { erkannt } : {}) }
			});

		it('gibt Seriennummer und USB-Anschluss an die Verwaltung weiter', async () => {
			await agentMitWarteschlange();
			const res = await app.inject({ method: 'GET', url: '/device-profiles', headers: auth() });
			const profil = res.json().profiles.find((p: { hostname: string }) => p.hostname === hostname);
			expect(profil.localPrinters[0]).toMatchObject({ name: QUEUE, serial: 'X0Y0000123456', usbPort: '1-3.2' });
		});

		it('reicht den Auftrag mit der nächsten Meldung an den Agenten und übernimmt das Ergebnis', async () => {
			const token = await agentMitWarteschlange();

			const angefordert = await app.inject({
				method: 'POST',
				url: `/device-profiles/${hostname}/erkennen`,
				headers: auth(),
				payload: { queue: QUEUE }
			});
			expect(angefordert.statusCode).toBe(200);
			const { auftrag } = angefordert.json();
			const standUrl = `/device-profiles/${hostname}/erkennen/${auftrag}`;
			expect((await app.inject({ method: 'GET', url: standUrl, headers: auth() })).json()).toEqual({ stand: 'laeuft' });

			const abgeholt = await melden(token);
			expect(abgeholt.json().erkennen).toEqual({ auftrag, queue: QUEUE });

			const fertig = await melden(token, { auftrag, ok: true, fehler: null });
			// Erledigt: kein zweiter Zettel bei der nächsten Meldung.
			expect(fertig.json().erkennen).toBeNull();
			expect((await app.inject({ method: 'GET', url: standUrl, headers: auth() })).json()).toEqual({
				stand: 'fertig',
				ok: true,
				fehler: null
			});
		});

		it('lässt ein verspätetes Ergebnis den neueren Auftrag nicht abhaken', async () => {
			const token = await agentMitWarteschlange();
			const anfordern = async () =>
				(
					await app.inject({ method: 'POST', url: `/device-profiles/${hostname}/erkennen`, headers: auth(), payload: { queue: QUEUE } })
				).json().auftrag as string;
			const alt = await anfordern();
			const neu = await anfordern();
			const res = await melden(token, { auftrag: alt, ok: false, fehler: 'zu spät' });
			expect(res.json().erkennen).toEqual({ auftrag: neu, queue: QUEUE });
		});

		it('meldet „keine Antwort“, wenn der Agent den Auftrag nicht rechtzeitig abholt', async () => {
			await agentMitWarteschlange();
			const { auftrag } = (
				await app.inject({ method: 'POST', url: `/device-profiles/${hostname}/erkennen`, headers: auth(), payload: { queue: QUEUE } })
			).json();
			await pool.query("update print_agents set erkennen_at = now() - interval '5 minutes' where erkennen_id = $1", [auftrag]);
			const stand = await app.inject({ method: 'GET', url: `/device-profiles/${hostname}/erkennen/${auftrag}`, headers: auth() });
			expect(stand.json()).toEqual({ stand: 'keine_antwort' });
		});

		it('lehnt unbekannte Warteschlangen und fehlende Anmeldung ab', async () => {
			await agentMitWarteschlange();
			const fremd = await app.inject({
				method: 'POST',
				url: `/device-profiles/${hostname}/erkennen`,
				headers: auth(),
				payload: { queue: '/dev/irgendwas' }
			});
			expect(fremd.statusCode).toBe(404);
			expect(fremd.json().error).toBe('unbekannte_warteschlange');

			const ohne = await app.inject({ method: 'POST', url: `/device-profiles/${hostname}/erkennen`, payload: { queue: QUEUE } });
			expect(ohne.statusCode).toBe(401);
			const kellner = await app.inject({
				method: 'POST',
				url: `/device-profiles/${hostname}/erkennen`,
				headers: { authorization: `Bearer ${kellnerToken}` },
				payload: { queue: QUEUE }
			});
			expect(kellner.statusCode).toBe(403);
			const lesen = await app.inject({ method: 'GET', url: `/device-profiles/${hostname}/erkennen/${randomUUID()}` });
			expect(lesen.statusCode).toBe(401);
		});
	});
});
