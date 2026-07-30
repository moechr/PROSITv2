import type { PoolClient } from 'pg';
import { eventBus } from '../events/bus.js';
import { resolveLeafIngredientIds } from './bookOrder.js';
import { LineNotFoundError } from './cancelLine.js';

export class NotEditableError extends Error {
	constructor() {
		super('Position ist nicht mehr änderbar — schon an der Station oder abgeschlossen.');
	}
}

export class InsufficientStockError extends Error {
	constructor() {
		super('Nicht genug Bestand für die neue Menge.');
	}
}

export interface LineEdit {
	qty: number;
	note: string | null;
	priceOverride: number | null;
}

/**
 * Echtes In-Place-Bearbeiten einer bereits gesendeten Position, solange sie
 * noch im Änderungsfenster ist (vor der Freigabe an die Station, Ebene 1) —
 * bislang war Stornieren die einzige Möglichkeit, an einer gesendeten
 * Bestellung etwas zu ändern, was für "Kellner korrigiert nur die Menge"
 * unnötig grob war. Nach der Freigabe bleibt weiterhin nur Stornieren
 * möglich (die Station hat die Position dann schon gesehen) — dieselbe
 * Unterscheidung, die `isBeforeRelease`/`editHint` clientseitig schon zeigen.
 *
 * `for update` sperrt die Zeile, bevor über Änderungsfenster und Bestand
 * entschieden wird — derselbe Grund wie beim Buchen/Stornieren.
 */
export async function editLine(client: PoolClient, lineId: string, edit: LineEdit): Promise<void> {
	const { rows } = await client.query<{
		product_id: string;
		qty: number;
		result: 'gebucht' | 'ausverkauft';
		status: string;
		list_price: string;
		released_at: string;
	}>(
		`select ol.product_id, ol.qty, ol.result, ol.status, p.price as list_price,
			o.created_at + (coalesce(st.release_delay_seconds, 0) || ' seconds')::interval as released_at
		from order_lines ol
		join orders o on o.id = ol.order_id
		join products p on p.id = ol.product_id
		left join lateral (
			select ps.station_id from product_stations ps where ps.product_id = ol.product_id limit 1
		) station on true
		left join stations st on st.id = station.station_id
		where ol.id = $1
		for update of ol`,
		[lineId]
	);
	const line = rows[0];
	if (!line) throw new LineNotFoundError(lineId);
	if (line.status !== 'offen' || new Date() >= new Date(line.released_at)) {
		throw new NotEditableError();
	}

	// Menge kann rauf oder runter gehen (anders als beim reinen Stornieren,
	// das immer den vollen Bestand zurückbucht) — Differenz atomar auf den
	// Bestand anwenden, mit derselben Zutaten-Traversal wie beim Buchen.
	const qtyDelta = edit.qty - line.qty;
	if (qtyDelta !== 0 && line.result === 'gebucht') {
		const leafIds = await resolveLeafIngredientIds(client, line.product_id);
		if (qtyDelta > 0) {
			const locked = await client.query<{ id: string; stock: number | null }>(
				'select id, stock from products where id = any($1::uuid[]) for update',
				[leafIds]
			);
			const insufficient = locked.rows.some((r) => r.stock !== null && r.stock < qtyDelta);
			if (insufficient) throw new InsufficientStockError();
			await client.query(
				'update products set stock = stock - $2 where id = any($1::uuid[]) and stock is not null',
				[leafIds, qtyDelta]
			);
		} else {
			await client.query(
				'update products set stock = stock + $2 where id = any($1::uuid[]) and stock is not null',
				[leafIds, -qtyDelta]
			);
		}
	}

	// price_override = null heißt "kein Override, Listenpreis" -> unit_price
	// aus dem aktuellen Produktpreis neu ableiten, nicht den alten Wert stehen lassen.
	const unitPrice = edit.priceOverride ?? Number(line.list_price);
	await client.query(
		'update order_lines set qty = $2, note = $3, price_override = $4, unit_price = $5 where id = $1',
		[lineId, edit.qty, edit.note, edit.priceOverride, unitPrice]
	);

	eventBus.publish({ type: 'orders' });
	if (qtyDelta !== 0 && line.result === 'gebucht') eventBus.publish({ type: 'menu' });
}
