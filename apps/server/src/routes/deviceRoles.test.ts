import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';

/**
 * Geräte-Zuordnung (Ebene 11, Festprofil): welches Gerät ist welche
 * Ausgabestelle.
 *
 * Der Anlass: Diese Angabe existierte bis zur Migration 0039 NIRGENDS als
 * Datum -- die Station steckte allein in der URL, also im Lesezeichen des
 * jeweiligen Geräts. Beim Aufbau musste sie an jedem Display neu ausgewählt
 * werden, und beim Umzug ans nächste Fest war sie weg.
 *
 * Geprüft wird deshalb vor allem, dass die Zuordnung den Weg
 * "setzen -> abfragen" wirklich übersteht, und dass sie nicht von jedem
 * angemeldeten Gerät verstellt werden kann.
 */
describe.skipIf(!process.env.DATABASE_URL)('Geräte-Zuordnung', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let app: Awaited<ReturnType<typeof buildApp>>;
	let eventId: string;
	let stationId: string;
	let adminToken: string;
	let kellnerToken: string;
	const geraeteId = `test-geraet-${randomUUID()}`;

	beforeAll(async () => {
		app = await buildApp();
		await app.ready();

		// Eigenes, NEUESTES Event -- die Routen arbeiten auf `currentEventId()`.
		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('geraete-test') returning id"))
			.rows[0].id;
		stationId = (
			await pool.query<{ id: string }>('insert into stations (event_id, name) values ($1, $2) returning id', [
				eventId,
				'Test-Ausgabe'
			])
		).rows[0].id;

		const adminId = (
			await pool.query<{ id: string }>(
				`insert into staff (event_id, name, role, allowed_views)
				 values ($1, $2, 'admin', array['verwaltung']) returning id`,
				[eventId, `Geräte-Admin ${randomUUID()}`]
			)
		).rows[0].id;
		adminToken = (await app.inject({ method: 'POST', url: '/login', payload: { staffId: adminId } })).json().token;

		const kellnerId = (
			await pool.query<{ id: string }>(
				`insert into staff (event_id, name, role, allowed_views)
				 values ($1, $2, 'kellner', array['bedienung']) returning id`,
				[eventId, `Geräte-Kellner ${randomUUID()}`]
			)
		).rows[0].id;
		kellnerToken = (await app.inject({ method: 'POST', url: '/login', payload: { staffId: kellnerId } })).json().token;
	});

	afterAll(async () => {
		await app.close();
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	async function zuweisen(token: string, body: Record<string, unknown>) {
		return await app.inject({
			method: 'PUT',
			url: `/devices/${geraeteId}/role`,
			headers: { authorization: `Bearer ${token}` },
			payload: body
		});
	}

	it('merkt sich die Ausgabestelle eines Geräts und gibt sie unangemeldet zurück', async () => {
		const gesetzt = await zuweisen(adminToken, { role: 'station', stationId, name: 'Küchen-Tablet' });
		expect(gesetzt.statusCode).toBe(200);

		// Ohne Token: Genau so fragt das Stationsdisplay beim Öffnen. Wäre das
		// anmeldepflichtig, käme das Gerät gar nicht erst in seine Station.
		const gelesen = await app.inject({ method: 'GET', url: `/devices/${geraeteId}/role` });
		expect(gelesen.statusCode).toBe(200);
		expect(gelesen.json().role).toEqual({ role: 'station', stationId, name: 'Küchen-Tablet', stationAnsicht: null });
	});

	it('merkt sich die Ansicht der Ausgabestelle und lässt sie bei einer Zuordnung ohne Ansicht stehen', async () => {
		await zuweisen(adminToken, { role: 'station', stationId, name: 'Küchen-Tablet', stationAnsicht: 'gesamt' });
		const lesen = async () => (await app.inject({ method: 'GET', url: `/devices/${geraeteId}/role` })).json().role;
		expect((await lesen()).stationAnsicht).toBe('gesamt');

		// Die Zuordnung von Hand in der Geräteliste schickt keine Ansicht mit --
		// sie gehört zum Bildschirm und darf dabei nicht verloren gehen.
		await zuweisen(adminToken, { role: 'station', stationId, name: 'Umbenannt' });
		expect(await lesen()).toEqual({ role: 'station', stationId, name: 'Umbenannt', stationAnsicht: 'gesamt' });

		// Ausdrücklich null setzt zurück auf die Vorgabe.
		await zuweisen(adminToken, { role: 'station', stationId, name: 'Umbenannt', stationAnsicht: null });
		expect((await lesen()).stationAnsicht).toBeNull();
	});

	it('lehnt eine unbekannte Ansicht ab', async () => {
		const res = await zuweisen(adminToken, { role: 'station', stationId, name: 'x', stationAnsicht: 'tische' });
		expect(res.statusCode).toBe(400);
	});

	it('überschreibt eine bestehende Zuordnung, statt eine zweite anzulegen', async () => {
		const zweite = (
			await pool.query<{ id: string }>('insert into stations (event_id, name) values ($1, $2) returning id', [
				eventId,
				'Zweite Ausgabe'
			])
		).rows[0].id;

		await zuweisen(adminToken, { role: 'station', stationId, name: 'Küchen-Tablet' });
		await zuweisen(adminToken, { role: 'station', stationId: zweite, name: 'Umgezogen' });

		// Bewusst OHNE `event_id`-Filter: Die Testdateien laufen nebenläufig
		// gegen dieselbe Entwicklungs-Datenbank, und `currentEventId()` nimmt
		// immer das jüngste Event -- legt eine andere Datei zwischendurch eins
		// an, schreibt der Endpunkt darunter. Für die geprüfte Frage ("eine
		// Zeile oder zwei?") genügt die für jeden Lauf eigene Geräte-ID.
		const { rows } = await pool.query('select * from device_roles where device_id = $1', [geraeteId]);
		expect(rows.length, 'zweite Zeile statt Aktualisierung -- das Gerät hätte zwei Stationen').toBe(1);
		expect(rows[0].station_id).toBe(zweite);
	});

	it('nennt zugeordnete, aber gerade nicht verbundene Geräte eigens', async () => {
		await zuweisen(adminToken, { role: 'station', stationId, name: 'Küchen-Tablet' });

		const res = await app.inject({
			method: 'GET',
			url: '/devices',
			headers: { authorization: `Bearer ${adminToken}` }
		});
		expect(res.statusCode).toBe(200);
		// Der Testlauf hält keine SSE-Verbindung offen, das Gerät ist also
		// "zugeordnet, aber nicht da" -- beim Aufbau der wichtigere Fall.
		const offline = res.json().zugeordnetOffline as { deviceId: string; stationId: string }[];
		expect(offline.find((g) => g.deviceId === geraeteId)?.stationId).toBe(stationId);
	});

	it('lässt sich lösen', async () => {
		await zuweisen(adminToken, { role: 'station', stationId, name: 'Küchen-Tablet' });
		const geloescht = await app.inject({
			method: 'DELETE',
			url: `/devices/${geraeteId}/role`,
			headers: { authorization: `Bearer ${adminToken}` }
		});
		expect(geloescht.statusCode).toBe(200);

		const gelesen = await app.inject({ method: 'GET', url: `/devices/${geraeteId}/role` });
		expect(gelesen.json().role).toBeNull();
	});

	it('verlangt zum Zuweisen Verwaltungsrecht', async () => {
		const gesetzt = await zuweisen(kellnerToken, { role: 'station', stationId, name: 'Fremd' });
		expect(gesetzt.statusCode).toBe(403);

		const geloescht = await app.inject({
			method: 'DELETE',
			url: `/devices/${geraeteId}/role`,
			headers: { authorization: `Bearer ${kellnerToken}` }
		});
		expect(geloescht.statusCode).toBe(403);
	});

	it('verlangt zum Zuweisen überhaupt eine Anmeldung', async () => {
		const res = await app.inject({
			method: 'PUT',
			url: `/devices/${geraeteId}/role`,
			payload: { role: 'station', stationId, name: 'Ohne Token' }
		});
		expect(res.statusCode).toBe(401);
	});
});
