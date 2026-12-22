import type { Pool } from 'pg';
import { nurBonStation } from '../printing/druckAbschluss.js';

/**
 * Rohstoff für "Verlauf" und "Tische" in der Auswertung: jede gebuchte, nicht
 * stornierte Position mit ihren Zeitpunkten. Zusammengezählt wird im Browser
 * (apps/web/src/lib/verlauf.ts), damit Umschalten zwischen Bestellwert/Artikel
 * und Kategorie/Station ohne neue Anfrage geht.
 *
 * Bereiche stehen als Index in den Listen, nicht als Text je Zeile -- bei
 * einigen tausend Positionen sonst ein Vielfaches an Daten.
 */
export interface VerlaufStation {
	name: string;
	/** Schließt der Druck ab (Migration 0055), ist finished_at keine Zubereitungszeit. */
	nurBon: boolean;
}

export interface VerlaufTisch {
	name: string;
	raum: string;
	direktverkauf: boolean;
}

export interface VerlaufPosition {
	/** Laufende Nummer der Bestellung, nur zum Zusammenfassen. */
	bestellung: number;
	/** Index in `tische`. */
	tisch: number;
	/** Index in `kategorien`, null = ohne Kategorie. */
	kategorie: number | null;
	/** Index in `stationen`, null = ohne Ausgabestelle. */
	station: number | null;
	/** Epoche in ms. */
	bestellt: number;
	fertig: number | null;
	menge: number;
	wert: number;
}

export interface Verlauf {
	kategorien: string[];
	stationen: VerlaufStation[];
	tische: VerlaufTisch[];
	positionen: VerlaufPosition[];
}

export async function buildVerlauf(pool: Pool, eventId: string): Promise<Verlauf> {
	const [kategorien, stationen, tische, positionen] = await Promise.all([
		pool.query<{ id: string; name: string }>('select id, name from categories where event_id = $1 order by sort_order, name', [eventId]),
		pool.query<{ id: string; name: string; nur_bon: boolean }>(
			`select s.id, s.name, ${nurBonStation('s')} as nur_bon from stations s where s.event_id = $1 order by s.sort_order, s.name`,
			[eventId]
		),
		pool.query<{ id: string; name: string; raum: string; direktverkauf: boolean }>(
			`select t.id, t.display_name as name, r.label as raum, (t.is_direktverkauf or r.is_direktverkauf) as direktverkauf
			 from tables t join rooms r on r.id = t.room_id
			 where t.event_id = $1
			 order by r.sort_order, r.label, t.table_number nulls last, t.display_name`,
			[eventId]
		),
		pool.query<{
			order_id: string;
			table_id: string;
			category_id: string | null;
			station_id: string | null;
			bestellt: Date;
			fertig: Date | null;
			qty: number;
			wert: string;
		}>(
			`select ol.order_id, o.table_id, p.category_id, station.station_id,
			        coalesce(ol.added_at, o.created_at) as bestellt,
			        coalesce(ol.finished_at, ol.served_at) as fertig,
			        ol.qty, ol.qty * ol.unit_price as wert
			 from order_lines ol
			 join orders o on o.id = ol.order_id
			 join products p on p.id = ol.product_id
			 left join lateral (select ps.station_id from product_stations ps where ps.product_id = p.id order by ps.station_id limit 1) station on true
			 where o.event_id = $1 and ol.result = 'gebucht' and ol.status <> 'storniert'
			 order by bestellt, ol.id`,
			[eventId]
		)
	]);

	const index = (zeilen: { id: string }[]) => new Map(zeilen.map((z, i) => [z.id, i]));
	const kategorieIndex = index(kategorien.rows);
	const stationIndex = index(stationen.rows);
	const tischIndex = index(tische.rows);
	const bestellIndex = new Map<string, number>();

	return {
		kategorien: kategorien.rows.map((k) => k.name),
		stationen: stationen.rows.map((s) => ({ name: s.name, nurBon: s.nur_bon })),
		tische: tische.rows.map((t) => ({ name: t.name, raum: t.raum, direktverkauf: t.direktverkauf })),
		positionen: positionen.rows.map((p) => {
			let bestellung = bestellIndex.get(p.order_id);
			if (bestellung === undefined) {
				bestellung = bestellIndex.size;
				bestellIndex.set(p.order_id, bestellung);
			}
			return {
				bestellung,
				tisch: tischIndex.get(p.table_id) ?? -1,
				kategorie: p.category_id === null ? null : (kategorieIndex.get(p.category_id) ?? null),
				station: p.station_id === null ? null : (stationIndex.get(p.station_id) ?? null),
				bestellt: p.bestellt.getTime(),
				fertig: p.fertig?.getTime() ?? null,
				menge: p.qty,
				wert: Number(p.wert)
			};
		})
	};
}
