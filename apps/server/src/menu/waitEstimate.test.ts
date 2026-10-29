import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { computeStationLoad, computeStationWaitData, estimateProductWaitSeconds, PACE_SAMPLE_SIZE } from './waitEstimate.js';

/**
 * Vorausschauende Wartezeit-Schätzung (siehe ausführlichen Kommentar in
 * waitEstimate.ts) -- direkte SQL-Inserts statt bookOrder()/printLine(), um
 * `finished_at`/`added_at` exakt zu kontrollieren (beide Funktionen bräuchten
 * sonst echte Zeitabstände zwischen den Testschritten).
 */
describe.skipIf(!process.env.DATABASE_URL)('waitEstimate', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let tableId: string;
	let productId: string;
	let stationId: string;

	async function freshLine(overrides: {
		status: 'offen' | 'in_arbeit' | 'fertig';
		orderedAt: Date;
		finishedAt?: Date;
	}): Promise<string> {
		const orderId = randomUUID();
		await pool.query('insert into orders (id, event_id, table_id, created_at) values ($1, $2, $3, $4)', [
			orderId,
			eventId,
			tableId,
			overrides.orderedAt
		]);
		const lineId = randomUUID();
		await pool.query(
			`insert into order_lines (id, order_id, product_id, product_name, unit_price, qty, status, finished_at)
			values ($1, $2, $3, 'Testprodukt', 5, 1, $4, $5)`,
			[lineId, orderId, productId, overrides.status, overrides.finishedAt ?? null]
		);
		return lineId;
	}

	beforeAll(async () => {
		eventId = (
			await pool.query<{ id: string }>("insert into events (name) values ('wait-estimate-test') returning id")
		).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [
				eventId,
				'Testraum'
			])
		).rows[0].id;
		tableId = (
			await pool.query<{ id: string }>(
				'insert into tables (event_id, room_id, table_number) values ($1, $2, $3) returning id',
				[eventId, roomId, 1]
			)
		).rows[0].id;
		productId = (
			await pool.query<{ id: string }>(
				'insert into products (event_id, name, price, stock) values ($1, $2, $3, $4) returning id',
				[eventId, 'Testprodukt', 5, null]
			)
		).rows[0].id;
		stationId = (
			await pool.query<{ id: string }>('insert into stations (event_id, name) values ($1, $2) returning id', [
				eventId,
				'Teststation'
			])
		).rows[0].id;
		await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [productId, stationId]);
	});

	afterAll(async () => {
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	// Jede order_lines-Zeile dieser Station zwischen den Tests aufräumen --
	// sonst würden sich Pace/Warteschlangen-Berechnungen aus vorherigen Tests
	// gegenseitig verfälschen (dieselbe Station/derselbe Produkt wird
	// wiederverwendet).
	beforeEach(async () => {
		await pool.query('delete from order_lines where product_id = $1', [productId]);
	});

	it('liefert keine Pace/Wartezeit ohne jüngste Fertigmeldungen', async () => {
		const data = await computeStationWaitData(pool, eventId);
		expect(data.paceSecondsByStation.has(stationId)).toBe(false);
		expect(estimateProductWaitSeconds(data, stationId)).toBeNull();
	});

	it('berechnet das Tempo einer Station aus dem Abstand ihrer letzten Fertigmeldungen', async () => {
		const base = new Date('2026-08-18T10:00:00Z');
		// Drei Fertigmeldungen im exakten Abstand von 60s -- erwartetes Tempo: 60s.
		await freshLine({ status: 'fertig', orderedAt: base, finishedAt: new Date(base.getTime()) });
		await freshLine({ status: 'fertig', orderedAt: base, finishedAt: new Date(base.getTime() + 60_000) });
		await freshLine({ status: 'fertig', orderedAt: base, finishedAt: new Date(base.getTime() + 120_000) });

		const data = await computeStationWaitData(pool, eventId);
		expect(data.paceSecondsByStation.get(stationId)).toBeCloseTo(60, 0);
	});

	it('gewichtet nur die letzten PACE_SAMPLE_SIZE Fertigmeldungen, nicht die gesamte Historie', async () => {
		const base = new Date('2026-08-18T11:00:00Z');
		// Eine alte, sehr langsame Fertigmeldung (600s vor der nächsten) faellt aus
		// dem Fenster, sobald genug neuere (im 30s-Takt) hinzukommen.
		await freshLine({ status: 'fertig', orderedAt: base, finishedAt: base });
		let t = base.getTime() + 600_000;
		for (let i = 0; i < PACE_SAMPLE_SIZE; i++) {
			await freshLine({ status: 'fertig', orderedAt: base, finishedAt: new Date(t) });
			t += 30_000;
		}

		const data = await computeStationWaitData(pool, eventId);
		// Nahe an 30s, nicht am viel größeren Abstand zur alten ersten Meldung.
		expect(data.paceSecondsByStation.get(stationId)).toBeLessThan(60);
	});

	it('reiht offene Positionen nach Bestellzeitpunkt und multipliziert die Position mit dem Tempo', async () => {
		const base = new Date('2026-08-18T12:00:00Z');
		// Tempo etablieren: 60s pro Position.
		await freshLine({ status: 'fertig', orderedAt: base, finishedAt: new Date(base.getTime()) });
		await freshLine({ status: 'fertig', orderedAt: base, finishedAt: new Date(base.getTime() + 60_000) });

		// Zwei offene Positionen, älteste zuerst bestellt.
		const first = await freshLine({ status: 'offen', orderedAt: new Date(base.getTime() + 10_000) });
		const second = await freshLine({ status: 'in_arbeit', orderedAt: new Date(base.getTime() + 20_000) });

		const data = await computeStationWaitData(pool, eventId);
		expect(data.openCountByStation.get(stationId)).toBe(2);
		expect(data.lineWaitSecondsById.get(first)).toBeCloseTo(60, 0); // Position 1: nur die eigene Zubereitung
		expect(data.lineWaitSecondsById.get(second)).toBeCloseTo(120, 0); // Position 2: eine Position davor + eigene

		// Ein noch NICHT bestellter Artikel würde sich hinten anstellen: 2 offene + die eigene.
		expect(estimateProductWaitSeconds(data, stationId)).toBeCloseTo(180, 0);

		// Die schlanke Variante für Bestellung und Speisekarte zählt nur -- und
		// muss für den nächsten Artikel genau dasselbe ergeben.
		const last = await computeStationLoad(pool, eventId);
		expect(last.openCountByStation.get(stationId)).toBe(2);
		expect(estimateProductWaitSeconds(last, stationId)).toBe(estimateProductWaitSeconds(data, stationId));
	});

	it('estimateProductWaitSeconds liefert null ohne Station', () => {
		expect(estimateProductWaitSeconds({ paceSecondsByStation: new Map(), openCountByStation: new Map() }, null)).toBeNull();
	});
});
