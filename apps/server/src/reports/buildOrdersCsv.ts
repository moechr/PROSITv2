import type { Pool } from 'pg';

/**
 * Rohdaten-Export als CSV, eine Zeile pro Bestellposition (Ebene 11,
 * Bassist-Vorbild Kapitel 7: genau dasselbe Prinzip -- "was die
 * vorgefertigten Auswertungen (buildReportSummary.ts) nicht abdecken,
 * deckt diese Datei ab", zum freien Weiterrechnen in Excel/Calc). Semikolon
 * als Trennzeichen + UTF-8-BOM, damit Excel die Datei ohne den manuellen
 * "Aus Text/CSV importieren"-Umweg direkt mit korrekten Umlauten öffnet
 * (Bassist-Manual warnt an genau dieser Stelle vor dem Gegenteil).
 *
 * PROSIT unterscheidet bewusst nicht bar/Karte (siehe docs/architecture.md,
 * "keine Zahlungsarten-Matrix") -- anders als Bassists ZAHLUNGSART-Spalte
 * gibt es hier keine entsprechende Spalte, nur OB/wann/von wem bezahlt
 * wurde.
 */

interface CsvRow {
	line_id: string;
	product_name: string;
	category_name: string | null;
	qty: number;
	unit_price: string;
	paid_qty: number;
	status: string;
	note: string | null;
	table_label: string;
	ordered_by: string | null;
	cashier_name: string | null;
	finished_by_name: string | null;
	cancelled_by_name: string | null;
	ordered_at: Date;
	paid_at: Date | null;
	finished_at: Date | null;
	cancelled_at: Date | null;
}

const COLUMNS = [
	'POSITION',
	'PRODUKT',
	'KATEGORIE',
	'MENGE',
	'PREIS',
	'BEZAHLTE_MENGE',
	'STATUS',
	'EXTRA',
	'TISCH',
	'BEDIENUNG',
	'KASSIERER',
	'WIRT',
	'STORNIERER',
	'BESTELLZEIT',
	'BEZAHLZEIT',
	'FERTIGZEIT',
	'STORNOZEIT'
] as const;

/** Feld-Escaping fürs Semikolon-getrennte Format: Anführungszeichen verdoppeln + in Anführungszeichen einschließen, sobald Trennzeichen/Zeilenumbruch/Anführungszeichen selbst vorkommen. */
function csvField(value: string | number | null | undefined): string {
	if (value === null || value === undefined) return '';
	const text = String(value);
	if (/[;"\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
	return text;
}

/** ISO-8601 wie im Bassist-Vorbild -- Excel erkennt das direkt als Datum/Uhrzeit, keine Umrechnung nötig. */
function isoOrEmpty(date: Date | null): string {
	return date ? date.toISOString() : '';
}

export async function buildOrdersCsv(pool: Pool, eventId: string): Promise<string> {
	const { rows } = await pool.query<CsvRow>(
		`select
			ol.id as line_id, p.name as product_name, c.name as category_name,
			ol.qty, ol.unit_price, ol.paid_qty, ol.status, ol.note,
			t.display_name as table_label,
			o.waiter_name as ordered_by,
			payment.waiter_name as cashier_name,
			finished_staff.name as finished_by_name,
			cancelled_staff.name as cancelled_by_name,
			o.created_at as ordered_at, payment.paid_at, ol.finished_at, ol.cancelled_at
		 from order_lines ol
		 join orders o on o.id = ol.order_id
		 join products p on p.id = ol.product_id
		 left join categories c on c.id = p.category_id
		 join tables t on t.id = o.table_id
		 left join staff finished_staff on finished_staff.id = ol.finished_by
		 left join staff cancelled_staff on cancelled_staff.id = ol.cancelled_by
		 -- Bei mehreren Teilzahlungen für dieselbe Position zählt die
		 -- zuletzt gebuchte -- eine Vereinfachung für den Regelfall (eine
		 -- Position wird in einem Rutsch bezahlt), keine eigene Zeile pro
		 -- Teilzahlung (das würde die "eine Zeile pro Bestellposition"-
		 -- Grundregel dieses Exports verletzen).
		 left join lateral (
			select pay.waiter_name, pay.paid_at
			from payment_lines pl join payments pay on pay.id = pl.payment_id
			where pl.order_line_id = ol.id
			order by pay.paid_at desc limit 1
		 ) payment on true
		 where o.event_id = $1 and ol.result = 'gebucht'
		 order by o.created_at asc, ol.id asc`,
		[eventId]
	);

	const lines = [COLUMNS.join(';')];
	for (const r of rows) {
		lines.push(
			[
				csvField(r.line_id),
				csvField(r.product_name),
				csvField(r.category_name ?? 'Ohne Kategorie'),
				csvField(r.qty),
				csvField(Number(r.unit_price).toFixed(2)),
				csvField(r.paid_qty),
				csvField(r.status),
				csvField(r.note ?? ''),
				csvField(r.table_label),
				csvField(r.ordered_by ?? ''),
				csvField(r.cashier_name ?? ''),
				csvField(r.finished_by_name ?? ''),
				csvField(r.cancelled_by_name ?? ''),
				csvField(isoOrEmpty(r.ordered_at)),
				csvField(isoOrEmpty(r.paid_at)),
				csvField(isoOrEmpty(r.finished_at)),
				csvField(isoOrEmpty(r.cancelled_at))
			].join(';')
		);
	}

	// UTF-8-BOM voranstellen (siehe Datei-Kommentar oben) -- U+FEFF.
	const BOM = '﻿';
	return BOM + lines.join('\r\n') + '\r\n';
}
