import type { PoolClient } from 'pg';
import type { getPool } from '../db.js';
import { nurBonStation } from '../printing/druckAbschluss.js';

/**
 * Vorausschauende Wartezeit-Schätzung (Ebene 7, Verfeinerung 2026-08-18,
 * hands-on angestoßen: "die schätzung der wartezeit sollte vorausblickend
 * sein -- wenn artikel immer länger in der abarbeitung dauern, dann wird der
 * folgeartikel auch länger dauern"). Ersetzt NICHT `products.avg_prep_seconds`
 * (bleibt unverändert für den Auswertungsbericht, siehe reports/buildReportSummary.ts
 * -- ein historischer Durchschnitt ist dort genau richtig), sondern ergänzt
 * eine zweite, live berechnete Zahl für Tisch-/Bestellansicht und die
 * Artikel-Kachel.
 *
 * Der Unterschied: `avg_prep_seconds` ist ein über die gesamte Historie
 * geglätteter Mittelwert (EWMA, α=0.2) -- reagiert erst NACH einigen
 * Fertigmeldungen auf einen wachsenden Rückstand, und selbst dann nur zu 20%
 * pro Fertigmeldung. Diese Schätzung hier schaut stattdessen auf die
 * TATSÄCHLICH GERADE WARTENDE Menge an einer Station (`openCount`/Warteschlangen-
 * Position) und multipliziert mit deren AKTUELLEM Tempo (`paceSeconds`,
 * jüngste Fertigmeldungen) -- ein wachsender Rückstand schlägt sich sofort
 * nieder, nicht erst nach dessen Auflösung.
 *
 * Bewusst zwei getrennte, einfache Abfragen statt einer großen: "Tempo pro
 * Station" (Frage: wie schnell arbeitet die Station GERADE) und "Position pro
 * offener Zeile" (Frage: wie viele sind an DIESER Station gerade noch vor
 * mir) sind unabhängig gut lesbar und einzeln testbar.
 */

/** Wie viele der jüngsten Fertigmeldungen einer Station für ihr aktuelles Tempo zählen -- erster plausibler Wert, nicht empirisch kalibriert (wie schon AVG_PREP_ALPHA in avgPrepTime.ts). Genug, um kurzfristiges Rauschen zu glätten, klein genug, um einen echten Tempowechsel schnell zu übernehmen. */
export const PACE_SAMPLE_SIZE = 8;

export interface StationWaitData {
	/** Sekunden pro fertiggestellter Position, je Station -- fehlt ein Eintrag, gibt es (noch) zu wenige jüngste Fertigmeldungen für eine verlässliche Schätzung. */
	paceSecondsByStation: Map<string, number>;
	/** Wartezeit inkl. der eigenen Zubereitung dieser Position -- nur für gerade offene/in Arbeit befindliche Zeilen, deren Station ein Tempo hat. */
	lineWaitSecondsById: Map<string, number>;
	/** Wie viele Positionen gerade insgesamt an dieser Station offen/in Arbeit sind -- Grundlage für die Schätzung eines NOCH NICHT bestellten Artikels (der würde sich hinten anstellen). */
	openCountByStation: Map<string, number>;
}

/**
 * Tempo je Station: Durchschnittsabstand zwischen den letzten `PACE_SAMPLE_SIZE`
 * Fertigmeldungen. Braucht mindestens zwei jüngste Fertigmeldungen, um
 * überhaupt einen Abstand zu haben -- Stationen mit nur einer oder gar keiner
 * bleiben ohne Eintrag (Aufrufer fallen dann auf `avgPrepSeconds` zurück).
 */
async function fetchStationPace(pool: PoolClient | ReturnType<typeof getPool>, eventId: string): Promise<Map<string, number>> {
	const { rows } = await pool.query<{ station_id: string; avg_pace_seconds: string }>(
		`with recent as (
			select station.station_id, ol.finished_at,
				row_number() over (partition by station.station_id order by ol.finished_at desc) as rn
			from order_lines ol
			join lateral (select ps.station_id from product_stations ps where ps.product_id = ol.product_id limit 1) station on true
			join stations st on st.id = station.station_id
			where ol.status = 'fertig' and ol.finished_at is not null and st.event_id = $1
			  -- Stationen, an denen der Druck abschließt (Migration 0055): Ihr
			  -- "Tempo" wäre das des Druckers, nicht das der Küche. Ohne Tempo
			  -- fällt die Anzeige auf den Mittelwert zurück bzw. zeigt nichts.
			  and not ${nurBonStation('st')}
		),
		windowed as (
			select station_id, finished_at from recent where rn <= $2
		),
		gaps as (
			select station_id,
				extract(epoch from (finished_at - lag(finished_at) over (partition by station_id order by finished_at))) as gap_seconds
			from windowed
		)
		select station_id, avg(gap_seconds) as avg_pace_seconds
		from gaps
		where gap_seconds is not null
		group by station_id
		having count(*) >= 1`,
		[eventId, PACE_SAMPLE_SIZE]
	);
	return new Map(rows.map((r) => [r.station_id, Number(r.avg_pace_seconds)]));
}

/**
 * Warteschlangen-Position jeder offenen/in Arbeit befindlichen Zeile
 * innerhalb IHRER Station (event-weit, nicht auf einen Tisch/eine Bedienung
 * beschränkt -- die Warteschlange an einer Ausgabestelle kennt keine
 * Tischgrenzen). `rank` ist 1-basiert: die älteste offene Position an einer
 * Station bekommt 1 (niemand davor, ihre eigene Zubereitung ist die gesamte
 * Wartezeit).
 */
async function fetchQueueRanks(
	pool: PoolClient | ReturnType<typeof getPool>,
	eventId: string
): Promise<{ lineId: string; stationId: string; rank: number }[]> {
	const { rows } = await pool.query<{ line_id: string; station_id: string; rank: string }>(
		`select ol.id as line_id, station.station_id,
			row_number() over (partition by station.station_id order by coalesce(ol.added_at, o.created_at), ol.id) as rank
		from order_lines ol
		join orders o on o.id = ol.order_id
		join lateral (select ps.station_id from product_stations ps where ps.product_id = ol.product_id limit 1) station on true
		join stations st on st.id = station.station_id
		where ol.status in ('offen', 'in_arbeit') and ol.result = 'gebucht' and st.event_id = $1`,
		[eventId]
	);
	return rows.map((r) => ({ lineId: r.line_id, stationId: r.station_id, rank: Number(r.rank) }));
}

export async function computeStationWaitData(pool: PoolClient | ReturnType<typeof getPool>, eventId: string): Promise<StationWaitData> {
	const [paceSecondsByStation, ranks] = await Promise.all([fetchStationPace(pool, eventId), fetchQueueRanks(pool, eventId)]);

	const lineWaitSecondsById = new Map<string, number>();
	const openCountByStation = new Map<string, number>();
	for (const { lineId, stationId, rank } of ranks) {
		openCountByStation.set(stationId, Math.max(openCountByStation.get(stationId) ?? 0, rank));
		const pace = paceSecondsByStation.get(stationId);
		if (pace != null) lineWaitSecondsById.set(lineId, Math.round(rank * pace));
	}

	return { paceSecondsByStation, lineWaitSecondsById, openCountByStation };
}

/** Was eine Schätzung für einen noch nicht bestellten Artikel braucht: Tempo und Anzahl offener Positionen je Station. */
export type StationLoad = Pick<StationWaitData, 'paceSecondsByStation' | 'openCountByStation'>;

/**
 * Wie `computeStationWaitData`, aber ohne die Position jeder einzelnen
 * offenen Zeile -- für die Bestellung (bookOrder.ts) und die Speisekarte,
 * die nur "wie viele warten an der Station" brauchen. Die Ränge zu
 * berechnen hieß, ALLE offenen Positionen zu sortieren und zu übertragen; im
 * Lasttest auf echter Hardware (2026-10-29, 8.400 offene an der Theke) 51 ms
 * je Bestellung, mitten in ihrer Transaktion. Gezählt sind es 10 ms.
 */
export async function computeStationLoad(pool: PoolClient | ReturnType<typeof getPool>, eventId: string): Promise<StationLoad> {
	const [paceSecondsByStation, { rows }] = await Promise.all([
		fetchStationPace(pool, eventId),
		pool.query<{ station_id: string; offen: string }>(
			`select station.station_id, count(*) as offen
			from order_lines ol
			join lateral (select ps.station_id from product_stations ps where ps.product_id = ol.product_id limit 1) station on true
			join stations st on st.id = station.station_id
			where ol.status in ('offen', 'in_arbeit') and ol.result = 'gebucht' and st.event_id = $1
			group by station.station_id`,
			[eventId]
		)
	]);
	return { paceSecondsByStation, openCountByStation: new Map(rows.map((r) => [r.station_id, Number(r.offen)])) };
}

/** Schätzung für einen noch NICHT bestellten Artikel -- reiht sich hinter allen gerade offenen Positionen seiner Station ein. `null` ohne Station oder ohne verlässliches Tempo (Aufrufer fällt dann auf `avgPrepSeconds` zurück). */
export function estimateProductWaitSeconds(data: StationLoad, stationId: string | null): number | null {
	if (!stationId) return null;
	const pace = data.paceSecondsByStation.get(stationId);
	if (pace == null) return null;
	const openCount = data.openCountByStation.get(stationId) ?? 0;
	return Math.round((openCount + 1) * pace);
}
