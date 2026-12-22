import type { Pool } from 'pg';
import { nurBonStation } from '../printing/druckAbschluss.js';

/**
 * Auswertungen auf Abruf (Ebene 11, hands-on gemeldet, 2026-08-08: "ich
 * möchte in Prosit auf wunsch auswertungen machen können (muss nicht in
 * echtzeit sein, reicht auf abruf) Durchlaufzeiten, mengen, kasseneingäne
 * pro bedienung, erlöse, restmengen, etc.") -- reine Lesezugriffe, bei
 * Aufruf frisch berechnet, kein eigenes Reporting-Schema/keine Aggregat-
 * Tabellen nötig (Vereinsfest-Größenordnung, die Aggregationsqueries sind
 * an dieser Datenmenge trivial günstig).
 *
 * Ausgewählte Kennzahlen -- Umsatz pro Produkt/Kategorie, Umsatz pro Bedienung
 * ("Kasseneingänge"), Stückzahlen. "Durchlaufzeiten" sind der Mittelwert aus
 * den Positionen des Events, nicht der gleitende `products.avg_prep_seconds`.
 */

export interface RevenueByGroup {
	key: string;
	label: string;
	amount: number;
}

export interface QuantityRow {
	productId: string;
	productName: string;
	categoryName: string;
	stationName: string | null;
	qty: number;
}

export interface CashierTotal {
	waiterName: string;
	amount: number;
	tipAmount: number;
	paymentCount: number;
}

export interface ThroughputRow {
	productId: string;
	productName: string;
	categoryName: string;
	stationName: string | null;
	avgPrepSeconds: number;
}

export interface StockRow {
	productId: string;
	productName: string;
	categoryName: string;
	stationName: string | null;
	stock: number;
}

/**
 * Genauigkeit der vorausschauenden Wartezeit-Schätzung (Ebene 7, Schatten-
 * Modus, hands-on gewünscht 2026-08-18: "im hintergrund verifizieren ...
 * nach dem fest wird dann ausgewertet, wie präzise die anzeige war").
 * `null`, solange keine einzige Position sowohl eine Vorhersage als auch
 * eine Fertigmeldung hat -- direkt nach der Migration bzw. bevor überhaupt
 * etwas fertig wurde.
 */
export interface WaitEstimateAccuracy {
	sampleSize: number;
	meanAbsoluteErrorSeconds: number;
	meanPredictedSeconds: number;
	meanActualSeconds: number;
}

export interface ReportSummary {
	revenue: {
		total: number;
		outstanding: number;
		byCategory: RevenueByGroup[];
		byProduct: RevenueByGroup[];
	};
	quantities: QuantityRow[];
	cashierTotals: CashierTotal[];
	throughput: ThroughputRow[];
	stock: StockRow[];
	waitEstimateAccuracy: WaitEstimateAccuracy | null;
}

/** Für Kategorie-/Produktnamen `null`/leer zu "Ohne Kategorie" bzw. "Unbekannt" auflösen, statt eine leere Zeichenkette in der Auswertung stehen zu lassen. */
function fallback(name: string | null, whenMissing: string): string {
	return name && name.trim() !== '' ? name : whenMissing;
}

export async function buildReportSummary(pool: Pool, eventId: string): Promise<ReportSummary> {
	const [revenueByProductRows, outstandingRows, quantityRows, cashierRows, throughputRows, stockRows, waitAccuracyRows] = await Promise.all([
		// Tatsächlich kassierter Umsatz: aus payment_lines (bezahlte Menge je
		// Kassiervorgang), nicht aus order_lines.paid_qty direkt -- payment_lines
		// ist die granulare Quelle der Wahrheit für "was wurde in DIESEM
		// Vorgang bezahlt" (Teilzahlungen), siehe payTable.ts.
		pool.query<{ product_id: string; product_name: string; category_name: string | null; amount: string }>(
			`select p.id as product_id, p.name as product_name, c.name as category_name,
			        sum(pl.qty * ol.unit_price) as amount
			 from payment_lines pl
			 join order_lines ol on ol.id = pl.order_line_id
			 join orders o on o.id = ol.order_id
			 join products p on p.id = ol.product_id
			 left join categories c on c.id = p.category_id
			 where o.event_id = $1
			 group by p.id, p.name, c.name
			 order by amount desc`,
			[eventId]
		),
		// Noch offener Betrag: bestellt, aber noch nicht (ganz) bezahlt, keine stornierten Zeilen.
		pool.query<{ amount: string }>(
			`select coalesce(sum((ol.qty - ol.paid_qty) * ol.unit_price), 0) as amount
			 from order_lines ol
			 join orders o on o.id = ol.order_id
			 where o.event_id = $1 and ol.result = 'gebucht' and ol.status <> 'storniert' and ol.qty > ol.paid_qty`,
			[eventId]
		),
		// Verkaufte Mengen (bestellt, nicht storniert) -- unabhängig vom Bezahlstatus, "was ging über den Tresen".
		pool.query<{ product_id: string; product_name: string; category_name: string | null; station_name: string | null; qty: string }>(
			`select p.id as product_id, p.name as product_name, c.name as category_name, s.name as station_name, sum(ol.qty) as qty
			 from order_lines ol
			 join orders o on o.id = ol.order_id
			 join products p on p.id = ol.product_id
			 left join categories c on c.id = p.category_id
			 left join lateral (select ps.station_id from product_stations ps where ps.product_id = p.id order by ps.station_id limit 1) station on true
			 left join stations s on s.id = station.station_id
			 where o.event_id = $1 and ol.result = 'gebucht' and ol.status <> 'storniert'
			 group by p.id, p.name, c.name, s.name
			 order by qty desc`,
			[eventId]
		),
		// Kasseneingänge pro Bedienung -- wer hat kassiert (payments.waiter_name), nicht wer bestellt hat.
		pool.query<{ waiter_name: string | null; amount: string; tip_amount: string; payment_count: string }>(
			`select pay.waiter_name, sum(pay.amount) as amount, sum(pay.tip_amount) as tip_amount, count(*) as payment_count
			 from payments pay
			 join tables t on t.id = pay.table_id
			 where t.event_id = $1
			 group by pay.waiter_name
			 order by amount desc`,
			[eventId]
		),
		// Durchlaufzeiten aus den Positionen dieses Festes. Nicht products.avg_prep_seconds: Der gleitet, betont
		// die letzten Bestellungen und bringt Werte aus Testläufen mit. Wo der Bondruck abschließt, gibt es keine Dauer.
		pool.query<{ product_id: string; product_name: string; category_name: string | null; station_name: string | null; avg_prep_seconds: string }>(
			`select p.id as product_id, p.name as product_name, c.name as category_name, s.name as station_name,
			        avg(extract(epoch from (coalesce(ol.finished_at, ol.served_at) - coalesce(ol.added_at, o.created_at)))) as avg_prep_seconds
			 from order_lines ol
			 join orders o on o.id = ol.order_id
			 join products p on p.id = ol.product_id
			 left join categories c on c.id = p.category_id
			 left join lateral (select ps.station_id from product_stations ps where ps.product_id = p.id order by ps.station_id limit 1) station on true
			 left join stations s on s.id = station.station_id
			 where o.event_id = $1 and not p.is_pseudo and ol.result = 'gebucht' and ol.status in ('fertig', 'serviert')
			   and coalesce(ol.finished_at, ol.served_at) is not null
			   and not exists (
			     select 1 from product_stations ps join stations st on st.id = ps.station_id
			     where ps.product_id = p.id and ${nurBonStation('st')}
			   )
			 group by p.id, p.name, c.name, s.name
			 order by avg_prep_seconds desc`,
			[eventId]
		),
		// Restmengen: nur Produkte mit tatsächlicher Bestandsführung (stock is not null), knappstes zuerst.
		pool.query<{ product_id: string; product_name: string; category_name: string | null; station_name: string | null; stock: number }>(
			`select p.id as product_id, p.name as product_name, c.name as category_name, s.name as station_name, p.stock
			 from products p
			 left join categories c on c.id = p.category_id
			 left join lateral (select ps.station_id from product_stations ps where ps.product_id = p.id order by ps.station_id limit 1) station on true
			 left join stations s on s.id = station.station_id
			 where p.event_id = $1 and not p.is_pseudo and p.stock is not null
			 order by p.stock asc`,
			[eventId]
		),
		// Schatten-Modus-Auswertung: tatsächliche Dauer aus den längst
		// vorhandenen Zeitstempeln (finished_at - bestellt), verglichen mit dem
		// zum Bestellzeitpunkt gespeicherten predicted_wait_seconds (Migration
		// 0035) -- nur Positionen, die BEIDES haben (Vorhersage UND
		// Fertigmeldung).
		pool.query<{ sample_size: string; mae: string | null; mean_predicted: string | null; mean_actual: string | null }>(
			`select
				count(*) as sample_size,
				avg(abs(extract(epoch from (ol.finished_at - coalesce(ol.added_at, o.created_at))) - ol.predicted_wait_seconds)) as mae,
				avg(ol.predicted_wait_seconds) as mean_predicted,
				avg(extract(epoch from (ol.finished_at - coalesce(ol.added_at, o.created_at)))) as mean_actual
			 from order_lines ol
			 join orders o on o.id = ol.order_id
			 where o.event_id = $1 and ol.predicted_wait_seconds is not null and ol.finished_at is not null
			   and ol.status in ('fertig', 'serviert')
			   -- Dort schließt der Druck ab (Migration 0055), finished_at ist der
			   -- Druckzeitpunkt und keine Zubereitungsdauer.
			   and not exists (
			     select 1 from product_stations ps join stations s on s.id = ps.station_id
			     where ps.product_id = ol.product_id and ${nurBonStation('s')}
			   )`,
			[eventId]
		)
	]);

	const byProduct: RevenueByGroup[] = revenueByProductRows.rows.map((r) => ({
		key: r.product_id,
		label: r.product_name,
		amount: Number(r.amount)
	}));

	const byCategoryMap = new Map<string, number>();
	for (const r of revenueByProductRows.rows) {
		const label = fallback(r.category_name, 'Ohne Kategorie');
		byCategoryMap.set(label, (byCategoryMap.get(label) ?? 0) + Number(r.amount));
	}
	const byCategory: RevenueByGroup[] = [...byCategoryMap.entries()]
		.map(([label, amount]) => ({ key: label, label, amount }))
		.sort((a, b) => b.amount - a.amount);

	const total = byProduct.reduce((sum, r) => sum + r.amount, 0);

	return {
		revenue: {
			total,
			outstanding: Number(outstandingRows.rows[0]?.amount ?? 0),
			byCategory,
			byProduct
		},
		quantities: quantityRows.rows.map((r) => ({
			productId: r.product_id,
			productName: r.product_name,
			categoryName: fallback(r.category_name, 'Ohne Kategorie'),
			stationName: r.station_name,
			qty: Number(r.qty)
		})),
		cashierTotals: cashierRows.rows.map((r) => ({
			waiterName: fallback(r.waiter_name, 'Unbekannt'),
			amount: Number(r.amount),
			tipAmount: Number(r.tip_amount),
			paymentCount: Number(r.payment_count)
		})),
		throughput: throughputRows.rows.map((r) => ({
			productId: r.product_id,
			productName: r.product_name,
			categoryName: fallback(r.category_name, 'Ohne Kategorie'),
			stationName: r.station_name,
			avgPrepSeconds: Number(r.avg_prep_seconds)
		})),
		stock: stockRows.rows.map((r) => ({
			productId: r.product_id,
			productName: r.product_name,
			categoryName: fallback(r.category_name, 'Ohne Kategorie'),
			stationName: r.station_name,
			stock: r.stock
		})),
		waitEstimateAccuracy:
			Number(waitAccuracyRows.rows[0]?.sample_size ?? 0) === 0
				? null
				: {
						sampleSize: Number(waitAccuracyRows.rows[0].sample_size),
						meanAbsoluteErrorSeconds: Number(waitAccuracyRows.rows[0].mae),
						meanPredictedSeconds: Number(waitAccuracyRows.rows[0].mean_predicted),
						meanActualSeconds: Number(waitAccuracyRows.rows[0].mean_actual)
					}
	};
}
