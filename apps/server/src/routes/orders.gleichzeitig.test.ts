import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyReply } from 'fastify';
import { buildApp } from '../app.js';
import { eventBus } from '../events/bus.js';

/**
 * Zwei Fehler, die erst der Lasttest (apps/server/load/, 2026-10-29) unter 30
 * gleichzeitigen Bedienungen gezeigt hat und die einzeln nie auffallen:
 *
 * - POST /orders holte sich nach dem Commit eine ZWEITE Verbindung, während
 *   es die erste noch hielt. Genug gleichzeitige Bestellungen halten alle
 *   Verbindungen und warten jede auf eine weitere -- der Server stand.
 * - Positionen sperrten ihren Bestand in Tipp-Reihenfolge. Zwei Bestellungen
 *   mit denselben Produkten in anderer Reihenfolge warteten über Kreuz
 *   aufeinander ("deadlock detected").
 */
describe.skipIf(!process.env.DATABASE_URL)('Viele Bestellungen gleichzeitig', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let app: Awaited<ReturnType<typeof buildApp>>;
	let eventId: string;
	let tableId: string;
	let token: string;
	const produkte: string[] = [];
	/** Ohne Bestandsführung -- eine Bestellung ändert an der Speisekarte nichts. */
	let fassbier: string;

	beforeAll(async () => {
		app = await buildApp();
		await app.ready();
		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('gleichzeitig-test') returning id")).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [eventId, 'Testraum'])
		).rows[0].id;
		tableId = (
			await pool.query<{ id: string }>('insert into tables (event_id, room_id, table_number) values ($1, $2, 1) returning id', [
				eventId,
				roomId
			])
		).rows[0].id;
		for (const name of ['Bier', 'Pizza', 'Wasser', 'Pommes']) {
			produkte.push(
				(
					await pool.query<{ id: string }>(
						'insert into products (event_id, name, price, stock) values ($1, $2, 5, 100000) returning id',
						[eventId, name]
					)
				).rows[0].id
			);
		}
		fassbier = (
			await pool.query<{ id: string }>(
				"insert into products (event_id, name, price, stock) values ($1, 'Fassbier', 4, null) returning id",
				[eventId]
			)
		).rows[0].id;
		const staffId = (
			await pool.query<{ id: string }>(
				"insert into staff (event_id, name, role, allowed_views) values ($1, 'Gleichzeitig', 'kellner', array['bedienung']) returning id",
				[eventId]
			)
		).rows[0].id;
		const login = await app.inject({ method: 'POST', url: '/login', payload: { staffId } });
		token = login.json().token;
	});

	afterAll(async () => {
		await pool.query('delete from orders where event_id = $1', [eventId]);
		await pool.query('delete from events where id = $1', [eventId]);
		await app.close();
		await pool.end();
	});

	function bestellen(produktIds: string[]) {
		return app.inject({
			method: 'POST',
			url: '/orders',
			headers: { authorization: `Bearer ${token}` },
			payload: {
				id: randomUUID(),
				tableId,
				lines: produktIds.map((productId) => ({ id: randomUUID(), productId, name: 'x', price: 5, qty: 1 }))
			}
		});
	}

	it('legt den Server nicht still, wenn mehr Bestellungen kommen als der Pool Verbindungen hat', async () => {
		const antworten = await Promise.all(Array.from({ length: 30 }, () => bestellen([produkte[0]])));
		expect(antworten.map((a) => a.statusCode)).toEqual(Array(30).fill(201));
	}, 30_000);

	it('bucht eine gleichzeitig wiederholte Bestellung einmal und antwortet allen', async () => {
		// Lasttest auf echter Hardware (2026-10-29): Die Outbox wiederholte,
		// während der erste Versuch noch lief -- einer der beiden scheiterte am
		// Primärschlüssel mit 500.
		for (let runde = 0; runde < 5; runde++) {
			const payload = {
				id: randomUUID(),
				tableId,
				lines: [{ id: randomUUID(), productId: fassbier, name: 'x', price: 4, qty: 1 }]
			};
			const antworten = await Promise.all(
				Array.from({ length: 6 }, () =>
					app.inject({ method: 'POST', url: '/orders', headers: { authorization: `Bearer ${token}` }, payload })
				)
			);
			expect(antworten.map((a) => a.statusCode)).toEqual(Array(6).fill(201));
			const { rows } = await pool.query<{ n: number }>('select count(*)::int as n from order_lines where order_id = $1', [payload.id]);
			expect(rows[0].n).toBe(1);
		}
	}, 30_000);

	it('bucht dieselben Produkte in verschiedener Reihenfolge ohne Deadlock', async () => {
		const reihenfolgen = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? produkte : [...produkte].reverse()));
		const antworten = await Promise.all(reihenfolgen.map((r) => bestellen(r)));
		expect(antworten.map((a) => a.statusCode)).toEqual(Array(40).fill(201));
		const { rows } = await pool.query<{ stock: number }>('select stock from products where id = $1', [produkte[1]]);
		expect(rows[0].stock).toBe(100000 - 40);
	}, 30_000);

	it('kann gleichzeitig abschließen und bestellen, ohne Deadlock', async () => {
		// Erst Positionen anlegen, die die Stationen abschließen können.
		const angelegt = await Promise.all(Array.from({ length: 20 }, () => bestellen(produkte)));
		const zeilenJeBestellung = angelegt.map((a) => (a.json().lines as { lineId: string }[]).map((l) => l.lineId));

		// Abschließen in umgekehrter Produktreihenfolge, gleichzeitig neue
		// Bestellungen in der normalen -- genau das lief im Langlauf über Kreuz.
		const abschliessen = zeilenJeBestellung.map((ids) =>
			app.inject({
				method: 'POST',
				url: '/order-lines/print-batch',
				headers: { authorization: `Bearer ${token}` },
				payload: { lineIds: [...ids].reverse(), scope: 'all' }
			})
		);
		const neue = Array.from({ length: 20 }, () => bestellen(produkte));
		const antworten = await Promise.all([...abschliessen, ...neue]);
		expect(antworten.filter((a) => a.statusCode >= 300).map((a) => a.body)).toEqual([]);
	}, 60_000);

	it('kassiert dieselben Positionen von zwei Geräten in verschiedener Reihenfolge ohne Deadlock', async () => {
		// Kontrolllauf (2026-10-29): Nach dem Server-Neustart lieferten die
		// Outboxen gleichzeitig nach, und zwei Zahlungen am selben Tisch sperrten
		// die Positionen über Kreuz. Hier wollen zwei Geräte dieselben Positionen
		// kassieren: Eins bekommt sie, das andere ein ehrliches 409 -- nie ein 500.
		const angelegt = await Promise.all(Array.from({ length: 10 }, () => bestellen(produkte)));
		const zahlungen = angelegt.flatMap((a) => {
			const ids = (a.json().lines as { lineId: string }[]).map((l) => l.lineId);
			return [ids, [...ids].reverse()].map((reihe) =>
				app.inject({
					method: 'POST',
					url: `/tables/${tableId}/pay`,
					headers: { authorization: `Bearer ${token}` },
					payload: { id: randomUUID(), lines: reihe.map((lineId) => ({ lineId, qty: 1 })), tipAmount: 0, waiterName: 'Gleichzeitig' }
				})
			);
		});
		const status = (await Promise.all(zahlungen)).map((a) => a.statusCode);
		const paare = Array.from({ length: 10 }, (_, i) => [status[2 * i], status[2 * i + 1]].sort().join('/'));
		expect(paare).toEqual(Array(10).fill('200/409'));
	}, 60_000);

	it('wartet beim Abschließen und Bestellen nicht auf die Fremdschlüssel-Sperre einer offenen Bestellung', async () => {
		// Eine Bestellung, die gerade Zeilen einfügt, hält über den Fremdschlüssel
		// order_lines -> products eine `key share`-Sperre auf jedes Produkt, in
		// Tipp-Reihenfolge. Mit `for update` warteten Abschluss und Bestand
		// darauf -- im zweiten Langlauf (2026-10-29) der Rest der Deadlocks.
		const [zeile] = (await bestellen([produkte[3]])).json().lines as { lineId: string }[];
		const offen = await pool.connect();
		try {
			await offen.query('begin');
			await offen.query('select id from products where id = $1 for key share', [produkte[3]]);
			const bis = (p: Promise<{ statusCode: number }>) =>
				Promise.race([p.then((a) => a.statusCode), new Promise((r) => setTimeout(() => r('wartet'), 3000))]);
			const abschluss = app.inject({
				method: 'POST',
				url: '/order-lines/print-batch',
				headers: { authorization: `Bearer ${token}` },
				payload: { lineIds: [zeile.lineId], scope: 'all' }
			});
			expect(await bis(abschluss)).toBe(200);
			expect(await bis(bestellen([produkte[3]]))).toBe(201);
		} finally {
			await offen.query('rollback');
			offen.release();
		}
	}, 30_000);

	/** Hört mit wie ein Gerät am Live-Kanal. */
	async function ereignisseBei(ausloesen: () => Promise<unknown>): Promise<string[]> {
		const gehoert: string[] = [];
		const geraet = { raw: { write: (s: string) => gehoert.push(JSON.parse(s.slice('data: '.length)).type) } } as unknown as FastifyReply;
		eventBus.subscribe(geraet);
		try {
			await ausloesen();
		} finally {
			eventBus.unsubscribe(geraet);
		}
		return gehoert;
	}

	it('meldet die Speisekarte nur, wenn sich ein gezählter Bestand ändert', async () => {
		expect(await ereignisseBei(() => bestellen([fassbier]))).toEqual(['orders']);
		expect(await ereignisseBei(() => bestellen([produkte[0]]))).toEqual(['orders', 'menu']);
	});

	it('meldet sich noch einmal, wenn das Änderungsfenster der Station abläuft', async () => {
		// Lasttest auf echter Hardware (2026-10-29): Das Freiwerden nach dem
		// Fenster meldete sich nicht, die Station sah die Position erst beim
		// nächsten Polling.
		const stationId = (
			await pool.query<{ id: string }>(
				"insert into stations (event_id, name, release_delay_seconds) values ($1, 'Küche', 1) returning id",
				[eventId]
			)
		).rows[0].id;
		const schnitzel = (
			await pool.query<{ id: string }>("insert into products (event_id, name, price, stock) values ($1, 'Schnitzel', 5, null) returning id", [
				eventId
			])
		).rows[0].id;
		await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [schnitzel, stationId]);
		const gehoert = await ereignisseBei(async () => {
			await bestellen([schnitzel]);
			await new Promise((r) => setTimeout(r, 2500));
		});
		expect(gehoert).toEqual(['orders', 'orders']);
	});

	it('liefert nach einer Bestellung sofort den neuen Stand, obwohl die Übersicht geteilt wird', async () => {
		const offen = async () => {
			const res = await app.inject({ method: 'GET', url: '/tables/overview' });
			return (res.json().overview as Record<string, { openTotal: number }>)[tableId]?.openTotal ?? 0;
		};
		const vorher = await offen();
		expect(await offen()).toBe(vorher); // jetzt gemerkt
		await bestellen([fassbier]);
		expect(await offen()).toBe(vorher + 5); // Preis aus bestellen()

		const karte = async () => (await app.inject({ method: 'GET', url: '/menu' })).json().products as { id: string; stock: number | null }[];
		const bestandVorher = (await karte()).find((p) => p.id === produkte[2])!.stock!;
		await bestellen([produkte[2]]);
		expect((await karte()).find((p) => p.id === produkte[2])!.stock).toBe(bestandVorher - 1);
	});
});
