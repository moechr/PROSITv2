import type { PoolClient } from 'pg';
import { publishAfterCommit } from '../events/bus.js';
import { enqueueReceiptJobs, type PosKasseReceiptMode } from '../printing/enqueuePrintJob.js';
import { m, UebersetzbarerFehler } from '../i18n/meldungen.js';

export class TableNotFoundError extends UebersetzbarerFehler {
	constructor(tableId: string) {
		super(m('tisch.unbekannt', { tisch: tableId }));
	}
}

export class InvalidSelectionError extends UebersetzbarerFehler {}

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
	/** Diese Zahlungs-ID war schon gebucht -- nichts wurde verändert, das Ergebnis ist das der ersten Buchung. */
	wiederholt?: true;
}

/** Eine Zahlungs-ID, die schon zu einem anderen Tisch gehört -- kein Wiederholungsfall, sondern ein Fehler des Geräts. */
export class PaymentIdConflictError extends UebersetzbarerFehler {}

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
 * Kassiert eine konkrete Auswahl an Positionen/Mengen (Ebene 1: "Teilbetrag"
 * antippen statt immer nur die ganze Rechnung). Jede Auswahl wird gegen die
 * aktuell wirklich offene Menge geprüft und per-Zeile gesperrt (`for update of ol`), bevor irgendetwas
 * geschrieben wird -- zwei gleichzeitige Kassiervorgänge auf dieselbe Zeile
 * (zwei Geräte, ein hastiger Doppel-Tap) können sich so nie gegenseitig
 * überbuchen. Trinkgeld hängt am gesamten Vorgang, nicht an einer Zeile.
 *
 * `paymentId` (vom Gerät erzeugt) macht den Vorgang wiederholbar: Geht die
 * Antwort verloren (Zeitüberschreitung im Zelt-WLAN) und tippt die Bedienung
 * erneut, kommt dieselbe ID an -- dann wird nichts ein zweites Mal gebucht,
 * sondern das Ergebnis der ersten Buchung zurückgegeben. Ohne das wurde bei
 * einer Teilzahlung (noch Restmenge offen) still doppelt kassiert. Ältere
 * Geräte schicken keine ID; für sie bleibt alles wie bisher.
 */
export async function payTableLines(
	client: PoolClient,
	tableId: string,
	selections: PaymentSelection[],
	tipAmount: number,
	waiterName: string | null,
	paymentId: string | null = null
): Promise<PaymentResult> {
	if (selections.length === 0) throw new InvalidSelectionError(m('auswahl.leer'));

	if (paymentId) {
		// Zwei gleichzeitige Anfragen mit derselben ID (Doppel-Tap während die
		// erste noch läuft): Die zweite wartet hier, bis die erste committet
		// hat, und findet sie dann unten -- statt erst beim Insert an der
		// Primärschlüssel-Verletzung zu scheitern.
		await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [paymentId]);
		const { rows } = await client.query<{ table_id: string; amount: string; tip_amount: string }>(
			'select table_id, amount, tip_amount from payments where id = $1',
			[paymentId]
		);
		const bisher = rows[0];
		if (bisher) {
			if (bisher.table_id !== tableId) throw new PaymentIdConflictError(m('auswahl.zahlungsIdVergeben'));
			return { amount: Number(bisher.amount), tipAmount: Number(bisher.tip_amount), wiederholt: true };
		}
	}

	// Alle Zeilen vorab in fester Reihenfolge sperren. Die Schleife unten
	// sperrt in Auswahlreihenfolge; zwei Kassiervorgänge am selben Tisch (zwei
	// Geräte, oder Outboxen, die nach einem Server-Neustart gleichzeitig
	// nachliefern) warteten so über Kreuz aufeinander (Kontrolllauf 2026-10-29).
	await client.query('select id from order_lines where id = any($1::uuid[]) order by id for update', [
		selections.map((s) => s.lineId)
	]);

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
			throw new InvalidSelectionError(m('auswahl.fremdePosition', { position: selection.lineId }));
		}
		const openQty = line.qty - line.paid_qty;
		if (selection.qty <= 0 || selection.qty > openQty) {
			throw new InvalidSelectionError(m('auswahl.ungueltigeMenge', { position: selection.lineId, offen: openQty }));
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
		`insert into payments (id, table_id, amount, tip_amount, waiter_name)
		 values (coalesce($5::uuid, gen_random_uuid()), $1, $2, $3, $4) returning id`,
		[tableId, amount, roundedTip, waiterName, paymentId]
	);
	const gebuchteId = paymentRows[0].id;
	for (const line of paidLines) {
		await client.query('insert into payment_lines (payment_id, order_line_id, qty) values ($1, $2, $3)', [
			gebuchteId,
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

export interface TableOverview {
	/** Noch nicht bezahlter Betrag (unabhängig vom Zubereitungsstatus -- bei Sofortabrechnung z. B. schon bezahlt, aber noch nicht fertig). */
	openTotal: number;
	/** Anzahl Positionen, die noch in Bearbeitung sind (offen/in_arbeit) -- unabhängig vom Bezahlstatus. */
	activeCount: number;
}

/**
 * Auf-einen-Blick-Übersicht je Tisch für die Tischliste (Ebene 1): offener
 * Betrag (Direktzugriff aus dem Sitzplan) und Anzahl noch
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
