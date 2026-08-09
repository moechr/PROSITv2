import type { EscPosOp } from './escpos.js';
import { formatDateTime, type BonSettings, type Queryable } from './renderTicket.js';

/**
 * Abholschein bei Zahlung an der POS-Kasse (Ebene 11, hands-on gemeldet,
 * 2026-08-10: "Per option in der verwaltung soll es auf jedenfall möglich
 * sein, dass an der POS-Kasse direkt die Abholscheine gedruckt werden
 * können. pro Abholstation dann ein bon - oder auch nur einer
 * (konfigurierbar)"). Anders als `renderTicket.ts`s Ein-Positionen-Bon
 * (eine Zeile = ein Arbeitsbon an der Station bei Fertigstellung) gehört
 * ein Abholschein zu einer GANZEN Bestellung -- mehrere Positionen auf
 * einem Bon, ausgelöst beim Kassieren, nicht beim Fertigstellen.
 *
 * `print_jobs.kind = 'receipt'` war seit Migration 0007 vorbereitet, aber
 * nie verdrahtet ("der Zahldialog löst noch keinen Druck aus") -- das hier
 * ist das Fertigbauen, kein neues Konzept. Siehe `enqueuePrintJob.ts`s
 * `enqueueReceiptJobs()` für den Auslöser (payTable.ts, nur für
 * Direktverkauf-Tische) und `routes/printing.ts` für die
 * Kind-Verzweigung beim Abrufen der Warteschlange.
 */

export interface ReceiptLine {
	productName: string;
	note: string | null;
	unitPrice: number;
	/** Wie oft dieselbe Variante (Produkt + Sonderwunsch + Preis) im Bon vorkommt -- order_lines hat pro Einheit eine eigene Zeile (qty immer 1, siehe bookOrder.ts), hier zur Anzeige wieder zusammengefasst. */
	qty: number;
}

export interface ReceiptData {
	/** Bon-/Ticketnummer (z. B. "Tisch 9013") -- dieselbe Anzeige wie am POS-Kasse-Bildschirm und an den Ausgabestellen. */
	ticketLabel: string;
	/** Name der Ausgabestelle im Modus "pro Ausgabestelle" -- null im Modus "Einzelbon" (dann stehen alle Positionen der Bestellung drauf, unabhängig von der Station). */
	stationName: string | null;
	lines: ReceiptLine[];
	total: number;
	waiterName: string | null;
	createdAt: Date;
}

/**
 * Lädt alles für einen Abholschein zu einer Bestellung -- optional auf eine
 * Station gefiltert (Modus "pro Ausgabestelle": nur Positionen, deren
 * Produkt dieser Station zugeordnet ist, über `product_stations`, exakt
 * dieselbe m:n-Zuordnung wie `enqueuePrintJob.ts`). `stationId = null`
 * liefert alle Positionen (Modus "Einzelbon").
 */
export async function loadReceiptData(client: Queryable, orderId: string, stationId: string | null): Promise<ReceiptData | null> {
	const { rows: orderRows } = await client.query<{ table_label: string; waiter_name: string | null; created_at: Date }>(
		`select t.display_name as table_label, o.waiter_name, o.created_at
		from orders o
		join tables t on t.id = o.table_id
		where o.id = $1`,
		[orderId]
	);
	const order = orderRows[0];
	if (!order) return null;

	let stationName: string | null = null;
	if (stationId) {
		const { rows: stationRows } = await client.query<{ name: string }>('select name from stations where id = $1', [stationId]);
		stationName = stationRows[0]?.name ?? null;
	}

	const { rows } = await client.query<{ product_name: string; note: string | null; unit_price: string; qty: string }>(
		`select ol.product_name, ol.note, ol.unit_price, count(*) as qty
		from order_lines ol
		${stationId ? 'join product_stations ps on ps.product_id = ol.product_id and ps.station_id = $2' : ''}
		where ol.order_id = $1 and ol.result = 'gebucht' and ol.status <> 'storniert'
		group by ol.product_name, ol.note, ol.unit_price
		order by ol.product_name`,
		stationId ? [orderId, stationId] : [orderId]
	);

	const lines = rows.map((r) => ({
		productName: r.product_name,
		note: r.note,
		unitPrice: Number(r.unit_price),
		qty: Number(r.qty)
	}));
	const total = lines.reduce((sum, l) => sum + l.qty * l.unitPrice, 0);

	return {
		ticketLabel: order.table_label,
		stationName,
		lines,
		total,
		waiterName: order.waiter_name,
		createdAt: order.created_at
	};
}

/**
 * Baut die Befehlsliste für einen Abholschein (mehrere Positionen auf einem
 * Bon, im Unterschied zu `renderTicket()`s Ein-Positionen-Arbeitsbon).
 * Reine, testbare Funktion -- kein DB-/Netzwerkzugriff hier.
 */
export function renderReceipt(data: ReceiptData, settings: BonSettings): EscPosOp[] {
	const ops: EscPosOp[] = [{ type: 'init' }, { type: 'align', value: 'center' }];

	if (settings.headerText) {
		ops.push({ type: 'bold', on: true }, { type: 'text', value: settings.headerText }, { type: 'bold', on: false });
	}

	ops.push(
		{ type: 'doubleSize', on: true },
		{ type: 'bold', on: true },
		{ type: 'text', value: data.ticketLabel },
		{ type: 'bold', on: false },
		{ type: 'doubleSize', on: false },
		{ type: 'text', value: data.stationName ? `Abholung: ${data.stationName}` : 'Abholschein -- alle Positionen' },
		{ type: 'align', value: 'left' },
		{ type: 'rule' }
	);

	for (const line of data.lines) {
		const priceText = settings.showPrices ? `  ${(line.qty * line.unitPrice).toFixed(2)} EUR` : '';
		ops.push({ type: 'text', value: `${line.qty}x ${line.productName}${priceText}` });
		if (line.note) ops.push({ type: 'text', value: `  Anmerkung: ${line.note}` });
	}

	ops.push({ type: 'rule' });
	if (settings.showPrices) {
		ops.push({ type: 'bold', on: true }, { type: 'text', value: `Summe: ${data.total.toFixed(2)} EUR` }, { type: 'bold', on: false });
	}

	const metaLine = settings.showWaiter && data.waiterName ? data.waiterName : null;
	if (metaLine) ops.push({ type: 'text', value: metaLine });
	ops.push({ type: 'text', value: formatDateTime(data.createdAt) });

	if (settings.footerText) {
		ops.push({ type: 'rule' }, { type: 'align', value: 'center' }, { type: 'text', value: settings.footerText });
	}

	ops.push({ type: 'feed', lines: 3 }, { type: 'cut' });
	return ops;
}
