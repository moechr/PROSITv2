import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { istGesperrtImOeffentlichenDemo } from './requireAuth.js';

/**
 * Öffentliche Vorführinstanz (Ebene 12, hands-on umgesetzt 2026-08-31, siehe
 * `GESPERRT_IM_OEFFENTLICHEN_DEMO` in requireAuth.ts). Zwei Ebenen geprüft:
 * die reine Funktion (schnell, ohne DB) UND die echte HTTP-Schicht mit einem
 * ansonsten gültigen Verwaltungs-Token -- genau das ist der entscheidende
 * Fall, den die reine Funktion allein nicht beweist: Die Sperre muss VOR der
 * normalen Rechteprüfung greifen, nicht nur bei fehlendem Token.
 */
describe('istGesperrtImOeffentlichenDemo', () => {
	it('sperrt die gefährliche Handvoll unabhängig von der Methode', () => {
		expect(istGesperrtImOeffentlichenDemo('GET', '/database-backup')).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('POST', '/database-restore')).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('GET', '/server-log')).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('GET', '/action-log')).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('POST', '/import')).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('POST', '/naechstes-fest')).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('GET', '/device-profiles')).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('GET', '/devices')).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('POST', '/demo/reset')).toBe(true);
	});

	it('sperrt Personal-Verwaltung (Rechte/PIN ändern, neu anlegen), lässt GET /staff aber unberührt', () => {
		expect(istGesperrtImOeffentlichenDemo('POST', '/staff')).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('PATCH', `/staff/${randomUUID()}`)).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('POST', `/staff/${randomUUID()}/revoke-sessions`)).toBe(true);
		// GET /staff ist die Namensliste der Anmeldeseite -- die Sperre hier
		// betrifft ausdrücklich nicht diese Route (siehe brauchtAnmeldung).
		expect(istGesperrtImOeffentlichenDemo('GET', '/staff')).toBe(false);
	});

	it('sperrt die Drucker-Schreibrouten (SSRF-Risiko), lässt lesenden Zugriff offen', () => {
		const id = randomUUID();
		expect(istGesperrtImOeffentlichenDemo('PATCH', `/print-instances/${id}`)).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('POST', '/print-instances')).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('POST', `/print-instances/${id}/test-print`)).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('DELETE', `/print-instances/${id}`)).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('DELETE', `/print-instances/${id}/jobs`)).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('POST', `/print-instances/${id}/geraet-leeren`)).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('POST', '/print-agents/pairing-code')).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('DELETE', `/print-agents/${id}`)).toBe(true);
		expect(istGesperrtImOeffentlichenDemo('GET', '/print-instances')).toBe(false);
		expect(istGesperrtImOeffentlichenDemo('GET', '/print-agents')).toBe(false);
	});

	it('lässt den normalen Betrieb unberührt', () => {
		expect(istGesperrtImOeffentlichenDemo('GET', '/menu')).toBe(false);
		expect(istGesperrtImOeffentlichenDemo('POST', '/orders')).toBe(false);
		expect(istGesperrtImOeffentlichenDemo('PATCH', '/stations/' + randomUUID() + '/print-instance')).toBe(false);
		expect(istGesperrtImOeffentlichenDemo('GET', '/health')).toBe(false);
	});
});

describe.skipIf(!process.env.DATABASE_URL)('öffentliche Vorführung -- echte HTTP-Schicht', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	// Zwei GETRENNTE App-Instanzen statt einer gemeinsamen mit umgeschaltetem
	// `process.env.PUBLIC_DEMO` -- siehe die ausführliche Begründung bei
	// `registerAuthHook` (requireAuth.ts): Der Schalter wird dort einmalig
	// beim Bau gelesen, ein Umschalten mitten im Testlauf hätte also gar
	// keine Wirkung mehr UND wäre bei parallel laufenden Testdateien unsicher
	// (`process.env` ist prozessweit geteilt). `PUBLIC_DEMO` wird deshalb nur
	// kurz VOR dem jeweiligen `buildApp()`-Aufruf gesetzt und sofort danach
	// wieder entfernt -- der Schnappschuss steckt dann sicher in der
	// jeweiligen App-Instanz, nicht mehr im geteilten Prozesszustand.
	let appNormal: Awaited<ReturnType<typeof buildApp>>;
	let appPublicDemo: Awaited<ReturnType<typeof buildApp>>;
	let adminToken: string;

	beforeAll(async () => {
		appNormal = await buildApp();
		await appNormal.ready();

		process.env.PUBLIC_DEMO = 'true';
		appPublicDemo = await buildApp();
		await appPublicDemo.ready();
		delete process.env.PUBLIC_DEMO;

		const eventId = (await pool.query<{ id: string }>("insert into events (name) values ('public-demo-test') returning id"))
			.rows[0].id;
		const staffId = (
			await pool.query<{ id: string }>(
				"insert into staff (event_id, name, role, allowed_views) values ($1, 'Werner', 'admin', array['verwaltung']) returning id",
				[eventId]
			)
		).rows[0].id;
		// Anmeldung über appNormal -- das Token selbst kennt keinen
		// öffentlichen-Demo-Zustand, es ist an beiden Instanzen gültig.
		const res = await appNormal.inject({ method: 'POST', url: '/login', payload: { staffId } });
		adminToken = res.json().token;
	});

	afterAll(async () => {
		await pool.query("delete from events where name = 'public-demo-test'");
		await pool.end();
		await appNormal.close();
		await appPublicDemo.close();
	});

	it('registriert /demo/reset gar nicht erst, wenn DEMO_MODE und PUBLIC_DEMO gleichzeitig gesetzt sind', async () => {
		// Geprüft wird die STRUKTURELLE Registrierung selbst (`app.hasRoute`),
		// nicht der HTTP-Ausgang -- über `app.inject()` wäre dieser zusätzliche
		// Riegel in app.ts gar nicht von der Sperre in
		// GESPERRT_IM_OEFFENTLICHEN_DEMO zu unterscheiden: Beide liefern für
		// `/demo/reset` unabhängig voneinander 403 (Fastifys globale Hooks
		// laufen auch für eine nicht existierende Route). Genau DESHALB ist
		// dieser zweite Riegel als Gürtel-und-Hosenträger gedacht: Fiele die
		// Sperre in requireAuth.ts künftig versehentlich weg, verhindert
		// dieser hier trotzdem, dass die Route überhaupt existiert.
		process.env.DEMO_MODE = 'true';
		process.env.PUBLIC_DEMO = 'true';
		const appBeides = await buildApp();
		delete process.env.DEMO_MODE;
		delete process.env.PUBLIC_DEMO;

		expect(appBeides.hasRoute({ method: 'POST', url: '/demo/reset' })).toBe(false);

		await appBeides.close();
	});

	it('ohne PUBLIC_DEMO bleibt ein gültiges Verwaltungs-Token an /database-backup unbehelligt von dieser Sperre', async () => {
		const res = await appNormal.inject({
			method: 'GET',
			url: '/database-backup',
			headers: { authorization: `Bearer ${adminToken}` }
		});
		// Kein Anspruch auf 200 (hängt am pg_dump-Binary in der Testumgebung) --
		// nur: NICHT die neue öffentliche-Demo-Sperre.
		if (res.statusCode === 403) expect(res.json().error).not.toBe('not_available_in_public_demo');
	});

	it('mit PUBLIC_DEMO=true sperrt /database-backup auch ein ansonsten gültiges Verwaltungs-Token', async () => {
		const res = await appPublicDemo.inject({
			method: 'GET',
			url: '/database-backup',
			headers: { authorization: `Bearer ${adminToken}` }
		});
		expect(res.statusCode).toBe(403);
		expect(res.json().error).toBe('not_available_in_public_demo');
	});

	it('mit PUBLIC_DEMO=true sperrt PATCH /print-instances/:id, GET auf denselben Pfad bleibt erreichbar', async () => {
		const gesperrt = await appPublicDemo.inject({
			method: 'PATCH',
			url: `/print-instances/${randomUUID()}`,
			headers: { authorization: `Bearer ${adminToken}` },
			payload: { transport: 'manual', host: null, port: null }
		});
		expect(gesperrt.statusCode).toBe(403);
		expect(gesperrt.json().error).toBe('not_available_in_public_demo');

		const offen = await appPublicDemo.inject({
			method: 'GET',
			url: '/print-instances',
			headers: { authorization: `Bearer ${adminToken}` }
		});
		expect(offen.statusCode).not.toBe(403);
	});

	it('mit PUBLIC_DEMO=true bleibt der normale Betrieb unangetastet (GET /health, POST /orders erreicht seine eigene Validierung)', async () => {
		const health = await appPublicDemo.inject({ method: 'GET', url: '/health' });
		expect(health.statusCode).toBe(200);

		const orders = await appPublicDemo.inject({
			method: 'POST',
			url: '/orders',
			headers: { authorization: `Bearer ${adminToken}` },
			payload: {}
		});
		// 400 (leerer Body), nicht 403 -- die neue Sperre betrifft diese Route nicht.
		expect(orders.statusCode).toBe(400);
	});
});
