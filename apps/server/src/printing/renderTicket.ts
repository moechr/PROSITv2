import type { PoolClient } from 'pg';
import type { EscPosOp } from './escpos.js';

/**
 * Reine Lesezugriffe hier brauchen keine Transaktion -- `Pool` selbst (jede
 * Abfrage holt/gibt automatisch eine eigene Verbindung zurück) reicht,
 * genauso wie ein expliziter `PoolClient` innerhalb einer laufenden
 * Transaktion (siehe printLine.ts). Beide erfüllen dieses schmale Interface.
 */
type Queryable = Pick<PoolClient, 'query'>;

export interface TicketData {
	productName: string;
	note: string | null;
	unitPrice: number;
	tableLabel: string;
	waiterName: string | null;
	shortLineId: string;
	finishedAt: Date | null;
}

export interface BonSettings {
	headerText: string;
	footerText: string;
	showPrices: boolean;
	showWaiter: boolean;
}

export const DEFAULT_BON_SETTINGS: BonSettings = {
	headerText: '',
	footerText: 'Danke für den Besuch!',
	showPrices: true,
	showWaiter: true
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
		finished_at: Date | null;
	}>(
		`select ol.id, ol.product_name, ol.note, ol.unit_price, ol.finished_at,
			t.label as table_label, o.waiter_name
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
		finishedAt: row.finished_at
	};
}

export async function loadBonSettings(client: Queryable, eventId: string): Promise<BonSettings> {
	const { rows } = await client.query<{
		header_text: string;
		footer_text: string;
		show_prices: boolean;
		show_waiter: boolean;
	}>('select header_text, footer_text, show_prices, show_waiter from bon_settings where event_id = $1', [eventId]);
	const row = rows[0];
	if (!row) return DEFAULT_BON_SETTINGS;
	return {
		headerText: row.header_text,
		footerText: row.footer_text,
		showPrices: row.show_prices,
		showWaiter: row.show_waiter
	};
}

function formatTime(ts: Date | null): string {
	if (!ts) return '';
	return ts.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Baut die Befehlsliste für einen einzelnen Arbeitsbon (Ebene 7/8: eine
 * Position = ein Bon, kein Sammel-Kassenbon). Reine, testbare Funktion --
 * kein DB-/Netzwerkzugriff hier, das erledigen die Aufrufer oben.
 */
export function renderTicket(data: TicketData, settings: BonSettings): EscPosOp[] {
	const ops: EscPosOp[] = [{ type: 'init' }, { type: 'align', value: 'center' }];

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

	const metaLine = [`#${data.shortLineId}`, settings.showWaiter && data.waiterName ? data.waiterName : null, formatTime(data.finishedAt)]
		.filter(Boolean)
		.join(' · ');
	ops.push({ type: 'text', value: metaLine });

	if (settings.footerText) {
		ops.push({ type: 'rule' }, { type: 'align', value: 'center' }, { type: 'text', value: settings.footerText });
	}

	ops.push({ type: 'feed', lines: 3 }, { type: 'cut' });
	return ops;
}
