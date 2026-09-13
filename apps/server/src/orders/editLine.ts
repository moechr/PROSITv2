import type { PoolClient } from 'pg';
import { publishAfterCommit } from '../events/bus.js';
import { LineNotFoundError } from './cancelLine.js';
import { m, UebersetzbarerFehler } from '../i18n/meldungen.js';

export class NotEditableError extends UebersetzbarerFehler {
	constructor() {
		super(m('position.nichtAenderbar'));
	}
}

export interface LineEdit {
	note: string | null;
	priceOverride: number | null;
}

/**
 * Echtes In-Place-Bearbeiten einer bereits gesendeten Position, solange sie
 * noch im Änderungsfenster ist (vor der Freigabe an die Station, Ebene 1) —
 * nach der Freigabe bleibt weiterhin nur Stornieren möglich (dieselbe
 * Unterscheidung, die `isBeforeRelease`/`editHint` clientseitig schon zeigen).
 *
 * Kein `qty`-Feld mehr (Bruch mit der früheren Fassung dieser Funktion,
 * 2026-08-04): seit `bookOrder.ts` jede bestellte Einheit als eigene Zeile
 * mit qty=1 anlegt statt einer Zeile mit qty=N, ist die Menge einer
 * einzelnen Zeile keine sinnvoll editierbare Eigenschaft mehr -- "eine
 * Einheit weniger" heißt jetzt schlicht "diese eine Zeile stornieren"
 * (bestehendes `cancelLine`), "eine Einheit mehr" heißt "nachbestellen"
 * (normaler Bestellvorgang). Damit entfällt hier auch die gesamte
 * Bestands-Delta-Logik der Vorgängerversion -- eine Notiz/Preis-Änderung an
 * einer bereits gebuchten Einheit rührt den Bestand nicht an.
 *
 * `for update` sperrt die Zeile, bevor über das Änderungsfenster entschieden
 * wird — dasselbe Muster wie beim Buchen/Stornieren.
 */
export async function editLine(client: PoolClient, lineId: string, edit: LineEdit): Promise<void> {
	const { rows } = await client.query<{
		status: string;
		list_price: string;
		released_at: string;
	}>(
		`select ol.status, p.price as list_price,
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

	// price_override = null heißt "kein Override, Listenpreis" -> unit_price
	// aus dem aktuellen Produktpreis neu ableiten, nicht den alten Wert stehen lassen.
	const unitPrice = edit.priceOverride ?? Number(line.list_price);
	await client.query('update order_lines set note = $2, price_override = $3, unit_price = $4 where id = $1', [
		lineId,
		edit.note,
		edit.priceOverride,
		unitPrice
	]);

	publishAfterCommit(client, { type: 'orders' });
}
