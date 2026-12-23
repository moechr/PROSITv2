import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildReportSummary } from './buildReportSummary.js';

describe.skipIf(!process.env.DATABASE_URL)('buildReportSummary', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;
	let tableId: string;
	let productId: string;

	beforeAll(async () => {
		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('report-test') returning id")).rows[0].id;

		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label, sort_order) values ($1, $2, $3) returning id', [
				eventId,
				'Festzelt',
				0
			])
		).rows[0].id;
		tableId = (
			await pool.query<{ id: string }>('insert into tables (event_id, room_id, table_number) values ($1, $2, $3) returning id', [
				eventId,
				roomId,
				1
			])
		).rows[0].id;

		const categoryId = (
			await pool.query<{ id: string }>('insert into categories (event_id, name, sort_order) values ($1, $2, $3) returning id', [
				eventId,
				'Getränke',
				0
			])
		).rows[0].id;
		const stationId = (
			await pool.query<{ id: string }>(
				'insert into stations (event_id, name, bon_mode, release_delay_seconds) values ($1, $2, $3, $4) returning id',
				[eventId, 'Theke', 'fertigstellung', 0]
			)
		).rows[0].id;
		productId = (
			await pool.query<{ id: string }>(
				'insert into products (event_id, name, category_id, price, stock, is_pseudo, sort_order, avg_prep_seconds) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id',
				// Der gleitende Mittelwert am Artikel (999) darf im Bericht nicht auftauchen.
				[eventId, 'Bier 0,5l', categoryId, 4, 10, false, 0, 999]
			)
		).rows[0].id;
		await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [productId, stationId]);

		// Zwei Positionen: eine ganz bezahlt (2 Stück à 4€ = 8€ Umsatz), eine
		// nur zur Hälfte bezahlt (1 von 2 Einheiten offen -> 4€ noch offen).
		const orderId = '00000000-0000-0000-0000-000000000001';
		await pool.query('insert into orders (id, event_id, table_id, waiter_name, created_at) values ($1, $2, $3, $4, now())', [
			orderId,
			eventId,
			tableId,
			'Christoph'
		]);
		const lineIdPaid = '00000000-0000-0000-0000-000000000002';
		const lineIdOpen = '00000000-0000-0000-0000-000000000003';
		await pool.query(
			`insert into order_lines (id, order_id, product_id, product_name, unit_price, qty, paid_qty, status, finished_at)
			 values ($1, $2, $3, $4, $5, $6, $7, $8, (select created_at + interval '42 seconds' from orders where id = $2))`,
			[lineIdPaid, orderId, productId, 'Bier 0,5l', 4, 2, 2, 'serviert']
		);
		await pool.query(
			`insert into order_lines (id, order_id, product_id, product_name, unit_price, qty, paid_qty, status)
			 values ($1, $2, $3, $4, $5, $6, $7, $8)`,
			[lineIdOpen, orderId, productId, 'Bier 0,5l', 4, 2, 1, 'offen']
		);

		const paymentId = (
			await pool.query<{ id: string }>(
				'insert into payments (table_id, amount, tip_amount, waiter_name) values ($1, $2, $3, $4) returning id',
				[tableId, 12, 1.5, 'Christoph']
			)
		).rows[0].id;
		// Bezahlte Menge über beide Zeilen hinweg: 2 (ganz) + 1 (halb) = 3 Einheiten à 4€ = 12€, passt zum Zahlungsbetrag oben.
		await pool.query('insert into payment_lines (payment_id, order_line_id, qty) values ($1, $2, $3)', [paymentId, lineIdPaid, 2]);
		await pool.query('insert into payment_lines (payment_id, order_line_id, qty) values ($1, $2, $3)', [paymentId, lineIdOpen, 1]);
	});

	afterAll(async () => {
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	it('berechnet Erlöse (bezahlt + offen), Mengen, Kasseneingänge, Durchlaufzeiten und Restmengen für ein isoliertes Event', async () => {
		const summary = await buildReportSummary(pool, eventId);

		expect(summary.revenue.total).toBe(12);
		expect(summary.revenue.outstanding).toBe(4);
		expect(summary.revenue.byProduct).toEqual([{ key: productId, label: 'Bier 0,5l', amount: 12 }]);
		expect(summary.revenue.byCategory).toEqual([{ key: 'Getränke', label: 'Getränke', amount: 12 }]);

		expect(summary.quantities).toEqual([
			{ productId, productName: 'Bier 0,5l', categoryName: 'Getränke', stationName: 'Theke', qty: 4 }
		]);

		expect(summary.cashierTotals).toEqual([{ waiterName: 'Christoph', amount: 12, tipAmount: 1.5, paymentCount: 1 }]);

		expect(summary.throughput).toEqual([{ productId, productName: 'Bier 0,5l', categoryName: 'Getränke', stationName: 'Theke', avgPrepSeconds: 42 }]);

		expect(summary.stock).toEqual([{ productId, productName: 'Bier 0,5l', categoryName: 'Getränke', stationName: 'Theke', stock: 10 }]);

		// Keine der beiden Positionen hat eine gespeicherte Vorhersage -- ohne
		// jede Vergleichsgrundlage ist `null` ehrlicher als eine Kennzahl aus 0 Proben.
		expect(summary.waitEstimateAccuracy).toBeNull();
	});

	it('null bei unbekanntem Event liefert leere Auswertung statt eines Fehlers', async () => {
		const summary = await buildReportSummary(pool, '00000000-0000-0000-0000-000000000000');
		expect(summary.revenue.total).toBe(0);
		expect(summary.revenue.byProduct).toEqual([]);
		expect(summary.quantities).toEqual([]);
		expect(summary.cashierTotals).toEqual([]);
		expect(summary.waitEstimateAccuracy).toBeNull();
	});

	it('wertet die Genauigkeit der Wartezeit-Vorhersage aus (Schatten-Modus)', async () => {
		const orderId = '00000000-0000-0000-0000-000000000010';
		await pool.query(
			`insert into orders (id, event_id, table_id, waiter_name, created_at)
			 values ($1, $2, $3, $4, now() - interval '10 minutes')`,
			[orderId, eventId, tableId, 'Christoph']
		);
		// Vorhersage 300s (5 Min), tatsächlich 600s (10 Min) -- bestellt vor 10
		// Minuten, gerade eben fertig geworden. Abweichung: 300s.
		const lineExact = '00000000-0000-0000-0000-000000000011';
		await pool.query(
			`insert into order_lines (id, order_id, product_id, product_name, unit_price, qty, status, predicted_wait_seconds, finished_at)
			 values ($1, $2, $3, $4, $5, 1, 'fertig', $6, now())`,
			[lineExact, orderId, productId, 'Bier 0,5l', 4, 300]
		);
		// Eine zweite Position derselben Bestellung ohne Vorhersage (ältere
		// Zeile vor der Migration) -- darf die Auswertung nicht verfälschen.
		const lineOhneVorhersage = '00000000-0000-0000-0000-000000000012';
		await pool.query(
			`insert into order_lines (id, order_id, product_id, product_name, unit_price, qty, status, finished_at)
			 values ($1, $2, $3, $4, $5, 1, 'fertig', now())`,
			[lineOhneVorhersage, orderId, productId, 'Bier 0,5l', 4]
		);

		const summary = await buildReportSummary(pool, eventId);
		expect(summary.waitEstimateAccuracy).not.toBeNull();
		expect(summary.waitEstimateAccuracy!.sampleSize).toBe(1);
		expect(summary.waitEstimateAccuracy!.meanPredictedSeconds).toBeCloseTo(300, 0);
		expect(summary.waitEstimateAccuracy!.meanActualSeconds).toBeCloseTo(600, -1);
		expect(summary.waitEstimateAccuracy!.meanAbsoluteErrorSeconds).toBeCloseTo(300, -1);
	});
});
