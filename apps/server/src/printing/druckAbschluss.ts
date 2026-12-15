import type { PoolClient } from 'pg';
import { publishAfterCommit } from '../events/bus.js';

/**
 * Bedingung "diese Station arbeitet nur mit dem Bon" (Migration 0055) -- an
 * EINER Stelle, damit Abschluss, Wartezeit und Bericht dieselbe Regel haben.
 * `alias` ist der Tabellenalias von `stations`.
 */
export function nurBonStation(alias: string): string {
	return `(${alias}.bon_mode = 'eingang' and ${alias}.arbeitsbon_schliesst_ab)`;
}

/**
 * Nach dem bestätigten Druck eines Arbeitsbons die Positionen darauf
 * abschließen, wenn die Station das so will (hands-on 2026-12-12, siehe
 * Migration 0055 und docs/plan-2026-12-arbeitsbon-schliesst-ab.md).
 *
 * Aufgerufen von BEIDEN Bestätigungswegen, jeweils in derselben Transaktion
 * wie `print_jobs.printed_at`: dem Spooler für Netzwerkdrucker und
 * `DELETE /print-jobs/:id` für den Druck-Client.
 *
 * - Erst der bestätigte Druck zählt: Ein Bon, der nie herauskam (Drucker aus,
 *   Auftrag verfallen), lässt die Position offen und am Display sichtbar. Ein
 *   Nachdruck schließt sie ab, sobald er bestätigt ist.
 * - Nur Arbeitsbon und Sammelzettel, kein Storno-Bon und kein Beleg.
 * - Nur `offen`/`in_arbeit`: Eine Position, die am Display zurückgeholt oder
 *   schon abgehakt wurde, fasst ein späterer Druck nicht mehr an -- außer
 *   über einen neuen Auftrag (Nachdruck).
 * - Hängt das Produkt zusätzlich an einer Station ohne diesen Haken, bleibt
 *   die Position dort zum Abhaken stehen. Im Produkt-Editor ist nur eine
 *   Station wählbar; das ist die Absicherung für Importe.
 *
 * `finished_at` wird gesetzt, damit die Position am Display unter "Zuletzt
 * fertig" erscheint. Tempo, Wartezeit und Bericht lassen solche Stationen aus
 * (`nurBonStation`), weil der Druckzeitpunkt nichts über die Zubereitung sagt.
 */
export async function nachDruckAbschliessen(client: PoolClient, jobId: string): Promise<number> {
	// Erst auswählen und sperren, dann ändern -- und gesperrte Zeilen
	// überspringen statt auf sie zu warten. Der Aufrufer hält die Sperre auf
	// print_jobs (Quittung); ein gleichzeitiger Storno sperrt umgekehrt zuerst
	// die Zeile und dann den Auftrag. Wer hier auf die Zeile WARTET, bildet mit
	// ihm einen Kreis ("deadlock detected", der Storno scheitert mit 500).
	// Eine übersprungene Zeile wird gerade storniert oder am Display
	// abgehakt -- sie braucht den Abschluss nicht mehr.
	const { rows: zeilen } = await client.query<{ id: string }>(
		`select ol.id
		from order_lines ol
		join print_jobs pj on (ol.id = pj.order_line_id or ol.id = any(pj.order_line_ids))
		join stations s on s.id = pj.station_id
		where pj.id = $1
		  and pj.kind in ('ticket', 'sammel')
		  and ${nurBonStation('s')}
		  and ol.result = 'gebucht'
		  and ol.status in ('offen', 'in_arbeit')
		  and not exists (
		    select 1 from product_stations ps
		    join stations andere on andere.id = ps.station_id
		    where ps.product_id = ol.product_id and not ${nurBonStation('andere')}
		  )
		order by ol.id
		for no key update of ol skip locked`,
		[jobId]
	);
	if (zeilen.length === 0) return 0;
	const { rowCount } = await client.query(
		`update order_lines set status = 'fertig', finished_at = now()
		where id = any($1::uuid[]) and status in ('offen', 'in_arbeit')`,
		[zeilen.map((z) => z.id)]
	);
	const anzahl = rowCount ?? 0;
	if (anzahl > 0) publishAfterCommit(client, { type: 'orders' });
	return anzahl;
}

/**
 * Altbestand beim Einschalten des Hakens (Entscheidung E6): Positionen dieser
 * Station, deren Arbeitsbon schon bestätigt gedruckt ist, aber noch offen
 * stehen. `nurZaehlen` für die Rückfrage in der Verwaltung ("N Positionen
 * werden abgeschlossen").
 */
export async function altbestandAbschliessen(client: PoolClient, stationId: string, nurZaehlen: boolean): Promise<number> {
	const auswahl = `
		from order_lines ol
		where ol.result = 'gebucht'
		  and ol.status in ('offen', 'in_arbeit')
		  and exists (
		    select 1 from print_jobs pj
		    where pj.station_id = $1
		      and pj.kind in ('ticket', 'sammel')
		      and pj.printed_at is not null
		      and (pj.order_line_id = ol.id or pj.order_line_ids @> array[ol.id])
		  )
		  -- Diese Station selbst ausgenommen: Gezählt wird für die Rückfrage,
		  -- BEVOR der Haken gespeichert ist.
		  and not exists (
		    select 1 from product_stations ps
		    join stations andere on andere.id = ps.station_id
		    where ps.product_id = ol.product_id and ps.station_id <> $1 and not ${nurBonStation('andere')}
		  )`;
	if (nurZaehlen) {
		const { rows } = await client.query<{ anzahl: string }>(`select count(*) as anzahl ${auswahl}`, [stationId]);
		return Number(rows[0]?.anzahl ?? 0);
	}
	const { rowCount } = await client.query(
		`update order_lines set status = 'fertig', finished_at = now()
		where id in (select ol.id ${auswahl})`,
		[stationId]
	);
	const anzahl = rowCount ?? 0;
	if (anzahl > 0) publishAfterCommit(client, { type: 'orders' });
	return anzahl;
}
