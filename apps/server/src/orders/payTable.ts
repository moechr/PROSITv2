import type { PoolClient } from 'pg';
import { publishAfterCommit } from '../events/bus.js';
import { enqueueReceiptJobs, type PosKasseReceiptMode } from '../printing/enqueuePrintJob.js';

export class TableNotFoundError extends Error {
	constructor(tableId: string) {
		super(`Tisch ${tableId} existiert nicht.`);
	}
}

export class InvalidSelectionError extends Error {}

export class PaymentNotFoundError extends Error {
	constructor(paymentId: string) {
		super(`Zahlung ${paymentId} existiert nicht.`);
	}
}

export interface BillLine {
	lineId: string;
	name: string;
	unitPrice: number;
	/** Noch nicht bezahlte Menge dieser Zeile (qty - paid_qty) -- eine Zeile kann in mehreren Schritten bezahlt werden. */
	openQty: number;
	total: number;
}

export interface TableBill {
	tableId: string;
	tableLabel: string;
	lines: BillLine[];
	total: number;
}

export interface PaymentSelection {
	lineId: string;
	qty: number;
}

export interface PaymentResult {
	amount: number;
	tipAmount: number;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * "Offen" heißt hier: tatsächlich gebucht (result = 'gebucht', eine
 * 'ausverkauft'-Zeile hat nie einen Preis geschuldet), nicht storniert, und
 * noch nicht vollständig bezahlt (paid_qty < qty -- Teilzahlungen sind
 * möglich, s. Migration 0006). `unit_price` ist bereits der wirksame Preis
 * inkl. eines eventuellen Override (siehe editLine.ts).
 */
const OPEN_LINES_WHERE = `o.table_id = $1 and ol.result = 'gebucht' and ol.status <> 'storniert' and ol.paid_qty < ol.qty`;

export async function getTableBill(client: PoolClient, tableId: string): Promise<TableBill> {
	const tableRows = await client.query<{ display_name: string }>('select display_name from tables where id = $1', [tableId]);
	const table = tableRows.rows[0];
	if (!table) throw new TableNotFoundError(tableId);

	const { rows } = await client.query<{
		id: string;
		product_name: string;
		unit_price: string;
		open_qty: number;
	}>(
		`select ol.id, ol.product_name, ol.unit_price, (ol.qty - ol.paid_qty) as open_qty
		from order_lines ol
		join orders o on o.id = ol.order_id
		where ${OPEN_LINES_WHERE}
		order by o.created_at asc`,
		[tableId]
	);

	const lines = rows.map((row) => {
		const unitPrice = Number(row.unit_price);
		return {
			lineId: row.id,
			name: row.product_name,
			unitPrice,
			openQty: row.open_qty,
			total: round2(row.open_qty * unitPrice)
		};
	});

	return {
		tableId,
		tableLabel: table.display_name,
		lines,
		total: round2(lines.reduce((sum, l) => sum + l.total, 0))
	};
}

/**
 * Kassiert eine konkrete Auswahl an Positionen/Mengen (Ebene 1, Bassist-
 * Vorbild S.20-25: "Teilbetrag" antippen statt immer nur die ganze
 * Rechnung). Jede Auswahl wird gegen die aktuell wirklich offene Menge
 * geprüft und per-Zeile gesperrt (`for update of ol`), bevor irgendetwas
 * geschrieben wird -- zwei gleichzeitige Kassiervorgänge auf dieselbe Zeile
 * (zwei Geräte, ein hastiger Doppel-Tap) können sich so nie gegenseitig
 * überbuchen. Trinkgeld hängt am gesamten Vorgang, nicht an einer Zeile.
 */
export async function payTableLines(
	client: PoolClient,
	tableId: string,
	selections: PaymentSelection[],
	tipAmount: number,
	waiterName: string | null
): Promise<PaymentResult> {
	if (selections.length === 0) throw new InvalidSelectionError('Keine Positionen ausgewählt.');

	let amount = 0;
	const paidLines: { lineId: string; qty: number }[] = [];

	for (const selection of selections) {
		const { rows } = await client.query<{ table_id: string; qty: number; paid_qty: number; unit_price: string }>(
			`select o.table_id, ol.qty, ol.paid_qty, ol.unit_price
			from order_lines ol
			join orders o on o.id = ol.order_id
			where ol.id = $1 and ol.result = 'gebucht' and ol.status <> 'storniert'
			for update of ol`,
			[selection.lineId]
		);
		const line = rows[0];
		if (!line || line.table_id !== tableId) {
			throw new InvalidSelectionError(`Position ${selection.lineId} gehört nicht zu diesem Tisch.`);
		}
		const openQty = line.qty - line.paid_qty;
		if (selection.qty <= 0 || selection.qty > openQty) {
			throw new InvalidSelectionError(`Ungültige Menge für Position ${selection.lineId} (noch offen: ${openQty}).`);
		}

		const newPaidQty = line.paid_qty + selection.qty;
		await client.query(
			`update order_lines set paid_qty = $2, paid_at = case when $2 = qty then now() else paid_at end where id = $1`,
			[selection.lineId, newPaidQty]
		);
		amount += selection.qty * Number(line.unit_price);
		paidLines.push({ lineId: selection.lineId, qty: selection.qty });
	}

	amount = round2(amount);
	const roundedTip = round2(Math.max(0, tipAmount));

	const { rows: paymentRows } = await client.query<{ id: string }>(
		`insert into payments (table_id, amount, tip_amount, waiter_name) values ($1, $2, $3, $4) returning id`,
		[tableId, amount, roundedTip, waiterName]
	);
	const paymentId = paymentRows[0].id;
	for (const line of paidLines) {
		await client.query('insert into payment_lines (payment_id, order_line_id, qty) values ($1, $2, $3)', [
			paymentId,
			line.lineId,
			line.qty
		]);
	}

	// Abholschein-Druck bei Zahlung an der POS-Kasse (Ebene 11, hands-on
	// gemeldet, 2026-08-10: "an der POS-Kasse direkt die Abholscheine
	// gedruckt werden können") -- greift NUR für Direktverkauf-Tische
	// (`rooms.is_direktverkauf`), eine ganz normale Tischrechnung im
	// regulären Zahldialog löst hier nichts aus. Reiner Zusatzschritt in
	// derselben Transaktion, ohne Effekt auf den Zahl-Erfolg selbst (gleiches
	// Prinzip wie `enqueuePrintJob()` in printLine.ts) -- ein fehlendes
	// Event/eine fehlende Konfiguration führt einfach zu keinem Druckjob,
	// nie zu einem Fehler beim Kassieren.
	const { rows: contextRows } = await client.query<{
		is_direktverkauf: boolean;
		pos_kasse_receipt_mode: PosKasseReceiptMode;
		pos_kasse_print_instance_id: string | null;
	}>(
		`select r.is_direktverkauf, e.pos_kasse_receipt_mode, e.pos_kasse_print_instance_id
		from tables t
		join rooms r on r.id = t.room_id
		join events e on e.id = t.event_id
		where t.id = $1`,
		[tableId]
	);
	const context = contextRows[0];
	if (context?.is_direktverkauf && context.pos_kasse_receipt_mode !== 'aus') {
		const { rows: orderRows } = await client.query<{ order_id: string }>(
			'select distinct order_id from order_lines where id = any($1::uuid[])',
			[paidLines.map((l) => l.lineId)]
		);
		for (const { order_id } of orderRows) {
			await enqueueReceiptJobs(client, order_id, context.pos_kasse_receipt_mode, context.pos_kasse_print_instance_id);
		}
	}

	publishAfterCommit(client, { type: 'orders' });

	return { amount, tipAmount: roundedTip };
}

export interface UndoPaymentResult {
	tableId: string;
	amount: number;
}

/**
 * Macht eine Zahlung rückgängig (hands-on gewünscht, 2026-08-16: "wenn
 * abkassiert sollte es die möglichkeit geben, das rückgängig zu machen").
 *
 * Kehrt genau um, was `payTableLines` gemacht hat: `paid_qty` je betroffener
 * Zeile zurücknehmen, `paid_at` löschen, sobald die Zeile dadurch wieder
 * offen ist, und die Zahlung selbst entfernen. Löschen statt eines
 * "storniert"-Vermerks -- die Auswertung (`buildReportSummary.ts`) zählt
 * direkt aus `payments`/`payment_lines`; eine rückgängig gemachte Zahlung
 * soll dort so aussehen, als sei sie nie passiert, nicht als zusätzliche
 * Story-Zeile.
 *
 * Bewusst OHNE Zeitfenster oder Rollenprüfung -- dieselbe Vertrauensbasis
 * wie beim Stornieren einer Position oder einer Preisänderung (kein
 * Kassen-Login, siehe docs/architecture.md). Wer die Oberfläche bedient,
 * darf auch einen Fehlkassiervorgang zurücknehmen.
 */
export async function undoPayment(client: PoolClient, paymentId: string): Promise<UndoPaymentResult> {
	const { rows: paymentRows } = await client.query<{ table_id: string; amount: string }>(
		'select table_id, amount from payments where id = $1 for update',
		[paymentId]
	);
	const payment = paymentRows[0];
	if (!payment) throw new PaymentNotFoundError(paymentId);

	const { rows: lineRows } = await client.query<{ order_line_id: string; qty: number }>(
		'select order_line_id, qty from payment_lines where payment_id = $1',
		[paymentId]
	);
	for (const line of lineRows) {
		// `greatest(0, …)`: Schutznetz gegen negative paid_qty, falls je etwas
		// anderes an derselben Zeile gedreht hat -- darf im Normalbetrieb nie
		// greifen, ein Fehlerbild wäre hier schlimmer als eine geklemmte Zahl.
		await client.query(
			`update order_lines
			 set paid_qty = greatest(0, paid_qty - $2),
			     paid_at = case when greatest(0, paid_qty - $2) < qty then null else paid_at end
			 where id = $1`,
			[line.order_line_id, line.qty]
		);
	}

	// Löscht auch die payment_lines (on delete cascade, Migration 0006).
	await client.query('delete from payments where id = $1', [paymentId]);

	publishAfterCommit(client, { type: 'orders' });

	return { tableId: payment.table_id, amount: Number(payment.amount) };
}

export interface RecentPayment {
	id: string;
	amount: number;
	tipAmount: number;
	paidAt: number;
}

/**
 * Die jeweils letzte Zahlung je Tisch, für eine Menge von Tischen auf einmal
 * (eine Abfrage statt einer je Tisch) -- Grundlage für "Zuletzt bezahlt: X €
 * · Rückgängig" in der Kellner-Statusansicht (TableOrderStatus.svelte).
 *
 * Je TISCH statt je Bestellung: Eine Zahlung deckt oft mehrere Bestellungen
 * desselben Tisches ab (Sofortabrechnung, mehrere Bedienungen am selben
 * Tisch), eine Zuordnung zu genau einer Bestellung wäre keine ehrliche
 * Antwort auf "was würde rückgängig gemacht".
 */
export async function fetchLastPayments(
	client: Pick<PoolClient, 'query'>,
	tableIds: string[]
): Promise<Map<string, RecentPayment>> {
	if (tableIds.length === 0) return new Map();
	const { rows } = await client.query<{ id: string; table_id: string; amount: string; tip_amount: string; paid_at: string }>(
		`select distinct on (table_id) id, table_id, amount, tip_amount, paid_at
		 from payments
		 where table_id = any($1::uuid[])
		 order by table_id, paid_at desc`,
		[tableIds]
	);
	const result = new Map<string, RecentPayment>();
	for (const row of rows) {
		result.set(row.table_id, {
			id: row.id,
			amount: Number(row.amount),
			tipAmount: Number(row.tip_amount),
			paidAt: new Date(row.paid_at).getTime()
		});
	}
	return result;
}

export interface TableOverview {
	/** Noch nicht bezahlter Betrag (unabhängig vom Zubereitungsstatus -- bei Sofortabrechnung z. B. schon bezahlt, aber noch nicht fertig). */
	openTotal: number;
	/** Anzahl Positionen, die noch in Bearbeitung sind (offen/in_arbeit) -- unabhängig vom Bezahlstatus. */
	activeCount: number;
}

/**
 * Auf-einen-Blick-Übersicht je Tisch für die Tischliste (Ebene 1): offener
 * Betrag (Direktzugriff aus dem Sitzplan, Bassist-Vorbild) und Anzahl noch
 * in Bearbeitung befindlicher Positionen, in einer Abfrage statt zwei --
 * beide Kennzahlen sind unabhängig voneinander (eine Sofortabrechnung kann
 * z. B. schon bezahlt, aber noch nicht fertig sein).
 */
export async function getTableOverview(client: PoolClient): Promise<Record<string, TableOverview>> {
	const { rows } = await client.query<{ table_id: string; open_total: string | null; active_count: string }>(
		`select
			o.table_id,
			sum((ol.qty - ol.paid_qty) * ol.unit_price) filter (where ol.status <> 'storniert' and ol.paid_qty < ol.qty) as open_total,
			count(*) filter (where ol.status in ('offen', 'in_arbeit')) as active_count
		from order_lines ol
		join orders o on o.id = ol.order_id
		where ol.result = 'gebucht'
		group by o.table_id`
	);
	const overview: Record<string, TableOverview> = {};
	for (const row of rows) {
		overview[row.table_id] = {
			openTotal: round2(Number(row.open_total ?? 0)),
			activeCount: Number(row.active_count)
		};
	}
	return overview;
}
