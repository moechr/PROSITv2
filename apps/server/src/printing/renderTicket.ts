import type { PoolClient } from 'pg';
import type { EscPosOp } from './escpos.js';

/**
 * Reine Lesezugriffe hier brauchen keine Transaktion -- `Pool` selbst (jede
 * Abfrage holt/gibt automatisch eine eigene Verbindung zurück) reicht,
 * genauso wie ein expliziter `PoolClient` innerhalb einer laufenden
 * Transaktion (siehe printLine.ts). Beide erfüllen dieses schmale Interface.
 */
export type Queryable = Pick<PoolClient, 'query'>;

export interface TicketData {
	productName: string;
	note: string | null;
	unitPrice: number;
	tableLabel: string;
	waiterName: string | null;
	shortLineId: string;
	/** Wann die Bestellung aufgegeben wurde (o.created_at) -- auf dem Bon von "gedruckt" unterschieden (hands-on gemeldet, 2026-08-05). */
	orderedAt: Date;
	/** Wann diese Position abgeschlossen/gedruckt wurde (ol.finished_at). Bei der Bon-Layout-Vorschau ohne echte Position: die aktuelle Zeit. */
	printedAt: Date | null;
}

export interface BonSettings {
	headerText: string;
	footerText: string;
	showPrices: boolean;
	showWaiter: boolean;
	/** Umlaute umschreiben statt auf die Zeichentabelle des Geräts zu vertrauen -- siehe escposText.ts. */
	asciiOnly: boolean;
}

export const DEFAULT_BON_SETTINGS: BonSettings = {
	headerText: '',
	footerText: 'Danke für den Besuch!',
	showPrices: true,
	showWaiter: true,
	// Sicher als Standard: lieber "Gruesse" als Buchstabensalat auf einem
	// Gerät, das die Zeichentabelle ignoriert.
	asciiOnly: true
};

/**
 * Letzte 4 Zeichen der UUID, groß geschrieben -- identisch zur Client-Logik
 * in orderstate/orderStatus.ts (`shortLineId`). Serverseitig noch mal separat
 * gebaut statt geteilt importiert, weil Client/Server bewusst getrennte
 * Build-Ziele sind (kein gemeinsames Paket in diesem Projekt).
 */
function shortLineId(lineId: string): string {
	return lineId.replace(/-/g, '').slice(-4).toUpperCase();
}

/** Holt alles, was für einen Bon zu einer order_line-ID gebraucht wird, in einer Abfrage. */
export async function loadTicketData(client: Queryable, orderLineId: string): Promise<TicketData | null> {
	const { rows } = await client.query<{
		product_name: string;
		note: string | null;
		unit_price: string;
		table_label: string;
		waiter_name: string | null;
		id: string;
		ordered_at: Date;
		finished_at: Date | null;
	}>(
		`select ol.id, ol.product_name, ol.note, ol.unit_price, ol.finished_at,
			t.display_name as table_label, o.waiter_name, o.created_at as ordered_at
		from order_lines ol
		join orders o on o.id = ol.order_id
		join tables t on t.id = o.table_id
		where ol.id = $1`,
		[orderLineId]
	);
	const row = rows[0];
	if (!row) return null;
	return {
		productName: row.product_name,
		note: row.note,
		unitPrice: Number(row.unit_price),
		tableLabel: row.table_label,
		waiterName: row.waiter_name,
		shortLineId: shortLineId(row.id),
		orderedAt: row.ordered_at,
		printedAt: row.finished_at
	};
}

export async function loadBonSettings(client: Queryable, eventId: string): Promise<BonSettings> {
	const { rows } = await client.query<{
		header_text: string;
		footer_text: string;
		show_prices: boolean;
		show_waiter: boolean;
		ascii_only: boolean;
	}>('select header_text, footer_text, show_prices, show_waiter, ascii_only from bon_settings where event_id = $1', [eventId]);
	const row = rows[0];
	if (!row) return DEFAULT_BON_SETTINGS;
	return {
		headerText: row.header_text,
		footerText: row.footer_text,
		showPrices: row.show_prices,
		showWaiter: row.show_waiter,
		asciiOnly: row.ascii_only
	};
}

/**
 * Datum + Uhrzeit statt nur Uhrzeit (hands-on gemeldet, 2026-08-05: "auf die
 * Bons soll noch das Bestell- und Druckdatum als Zeitstempel mit drauf") --
 * ein Vereinsfest kann sich über mehrere Tage erstrecken, eine reine Uhrzeit
 * wäre dann mehrdeutig.
 */
export function formatDateTime(ts: Date | null): string {
	if (!ts) return '';
	return ts.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/**
 * Baut die Befehlsliste für einen einzelnen Arbeitsbon (Ebene 7/8: eine
 * Position = ein Bon, kein Sammel-Kassenbon). Reine, testbare Funktion --
 * kein DB-/Netzwerkzugriff hier, das erledigen die Aufrufer oben.
 */
export function renderTicket(data: TicketData, settings: BonSettings, storno = false): EscPosOp[] {
	const ops: EscPosOp[] = [{ type: 'init' }, { type: 'align', value: 'center' }];

	// Der Widerruf eines schon gedruckten Arbeitsbons (Migration 0025).
	// Ganz oben, doppelt groß und fett: er landet auf demselben Stapel wie die
	// echten Arbeitsbons und muss sich beim Durchblättern auf einen Blick
	// unterscheiden -- ein Hinweis irgendwo im Kleingedruckten wäre genau
	// dort wertlos, wo es darauf ankommt.
	if (storno) {
		ops.push(
			{ type: 'doubleSize', on: true },
			{ type: 'bold', on: true },
			{ type: 'text', value: '*** STORNO ***' },
			{ type: 'bold', on: false },
			{ type: 'doubleSize', on: false },
			{ type: 'text', value: 'Diese Position NICHT zubereiten' },
			{ type: 'rule' }
		);
	}

	if (settings.headerText) {
		ops.push({ type: 'bold', on: true }, { type: 'text', value: settings.headerText }, { type: 'bold', on: false });
	}

	ops.push(
		{ type: 'doubleSize', on: true },
		{ type: 'bold', on: true },
		{ type: 'text', value: data.tableLabel },
		{ type: 'bold', on: false },
		{ type: 'doubleSize', on: false },
		{ type: 'align', value: 'left' },
		{ type: 'rule' },
		{ type: 'bold', on: true },
		{ type: 'text', value: data.productName },
		{ type: 'bold', on: false }
	);

	if (data.note) ops.push({ type: 'text', value: `Anmerkung: ${data.note}` });
	if (settings.showPrices) ops.push({ type: 'text', value: `${data.unitPrice.toFixed(2)} EUR` });

	const metaLine = [`#${data.shortLineId}`, settings.showWaiter && data.waiterName ? data.waiterName : null]
		.filter(Boolean)
		.join(' · ');
	ops.push({ type: 'text', value: metaLine });
	// Bestellt/Gedruckt getrennt (hands-on gemeldet, 2026-08-05) -- bei einer
	// Position, die lange in der Küche/Warteschlange lag, können beide Zeiten
	// deutlich auseinanderliegen, das war bisher am Bon nicht ablesbar.
	ops.push({ type: 'text', value: `bestellt ${formatDateTime(data.orderedAt)}` });
	ops.push({ type: 'text', value: `gedruckt ${formatDateTime(data.printedAt)}` });

	if (storno) {
		// Noch einmal am Ende: wer den Zettel von unten aus dem Drucker zieht,
		// sieht zuerst diese Zeile.
		ops.push({ type: 'rule' }, { type: 'bold', on: true }, { type: 'text', value: '*** STORNIERT ***' }, { type: 'bold', on: false });
	}

	if (settings.footerText) {
		ops.push({ type: 'rule' }, { type: 'align', value: 'center' }, { type: 'text', value: settings.footerText });
	}

	ops.push({ type: 'feed', lines: 3 }, { type: 'cut' });
	return ops;
}
