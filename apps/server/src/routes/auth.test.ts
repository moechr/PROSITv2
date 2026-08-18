import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPin } from '../auth/pin.js';
import { buildApp } from '../app.js';

/**
 * Trial-Branch "experiment/token-auth" (hands-on gewünscht 2026-08-18) --
 * `app.inject()` statt eines echten Ports, dasselbe eingebaute Fastify-
 * Testwerkzeug, das `buildApp()` laut eigenem Kommentar genau dafür von
 * `index.ts` trennt. Erster Test in diesem Projekt, der auf HTTP-Ebene statt
 * gegen die reinen DB-Funktionen prüft -- hier passend, weil `requireAuth`
 * genau an der HTTP-Schicht (Header, Statuscodes) ansetzt.
 */
describe.skipIf(!process.env.DATABASE_URL)('POST /login + requireAuth (Trial)', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let app: Awaited<ReturnType<typeof buildApp>>;
	let eventId: string;
	let tableId: string;
	let productId: string;
	let staffOhnePin: string;
	let staffMitPin: string;
	const PIN = '4711';

	beforeAll(async () => {
		app = await buildApp();
		await app.ready();

		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('auth-test') returning id")).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [eventId, 'Testraum'])
		).rows[0].id;
		tableId = (
			await pool.query<{ id: string }>('insert into tables (event_id, room_id, table_number) values ($1, $2, $3) returning id', [
				eventId,
				roomId,
				1
			])
		).rows[0].id;
		productId = (
			await pool.query<{ id: string }>(
				'insert into products (event_id, name, price, stock) values ($1, $2, $3, $4) returning id',
				[eventId, 'Testprodukt', 5, null]
			)
		).rows[0].id;

		staffOhnePin = (
			await pool.query<{ id: string }>(
				"insert into staff (event_id, name, role, allowed_views) values ($1, 'Anna', 'kellner', array['bedienung']) returning id",
				[eventId]
			)
		).rows[0].id;
		const pinHash = await hashPin(PIN);
		staffMitPin = (
			await pool.query<{ id: string }>(
				"insert into staff (event_id, name, role, allowed_views, pin_hash) values ($1, 'Berta', 'admin', array['bedienung','verwaltung'], $2) returning id",
				[eventId, pinHash]
			)
		).rows[0].id;
	});

	afterAll(async () => {
		await app.close();
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	it('meldet eine Person ohne hinterlegten PIN direkt an', async () => {
		const res = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffOhnePin } });
		expect(res.statusCode).toBe(200);
		const body = res.json();
		expect(body.staff.name).toBe('Anna');
		expect(typeof body.token).toBe('string');
		expect(body.token.split('.')).toHaveLength(3);
	});

	it('verlangt den PIN für eine Person, die einen hinterlegt hat', async () => {
		const ohnePin = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffMitPin } });
		expect(ohnePin.statusCode).toBe(401);
		expect(ohnePin.json().error).toBe('pin_required');

		const falscherPin = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffMitPin, pin: '0000' } });
		expect(falscherPin.statusCode).toBe(403);

		const richtig = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffMitPin, pin: PIN } });
		expect(richtig.statusCode).toBe(200);
		expect(richtig.json().staff.name).toBe('Berta');
	});

	function orderPayload() {
		return {
			id: randomUUID(),
			tableId,
			lines: [{ id: randomUUID(), productId, name: 'Testprodukt', price: 5, qty: 1 }]
		};
	}

	it('lehnt POST /orders ohne Token ab', async () => {
		const res = await app.inject({ method: 'POST', url: '/orders', payload: orderPayload() });
		expect(res.statusCode).toBe(401);
		expect(res.json().error).toBe('auth_required');
	});

	it('lehnt POST /orders mit kaputtem Token ab', async () => {
		const res = await app.inject({
			method: 'POST',
			url: '/orders',
			headers: { authorization: 'Bearer offensichtlich-kein-echtes-token' },
			payload: orderPayload()
		});
		expect(res.statusCode).toBe(401);
		expect(res.json().error).toBe('auth_invalid');
	});

	it('bucht mit gültigem Token -- und übernimmt den Namen aus dem Token, nicht aus einem (hier gar nicht mehr vorhandenen) Client-Feld', async () => {
		const login = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffOhnePin } });
		const { token } = login.json();

		const payload = orderPayload();
		const res = await app.inject({
			method: 'POST',
			url: '/orders',
			headers: { authorization: `Bearer ${token}` },
			payload
		});
		expect(res.statusCode).toBe(201);

		const { rows } = await pool.query<{ waiter_name: string }>('select waiter_name from orders where id = $1', [payload.id]);
		expect(rows[0].waiter_name).toBe('Anna');
	});

	it('Widerruf (revoke-sessions) macht ein zuvor ausgestelltes Token beim nächsten Request ungültig', async () => {
		const login = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffOhnePin } });
		const { token } = login.json();

		const vorWiderruf = await app.inject({
			method: 'POST',
			url: '/orders',
			headers: { authorization: `Bearer ${token}` },
			payload: orderPayload()
		});
		expect(vorWiderruf.statusCode).toBe(201);

		const widerruf = await app.inject({ method: 'POST', url: `/staff/${staffOhnePin}/revoke-sessions` });
		expect(widerruf.statusCode).toBe(200);

		const nachWiderruf = await app.inject({
			method: 'POST',
			url: '/orders',
			headers: { authorization: `Bearer ${token}` },
			payload: orderPayload()
		});
		expect(nachWiderruf.statusCode).toBe(401);
		expect(nachWiderruf.json().error).toBe('auth_revoked');
	});
});
