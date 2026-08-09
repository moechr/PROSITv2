import type { PoolClient } from 'pg';

/**
 * Reiht einen Arbeitsbon-Job für jede Station ein, die dieses Produkt bedient
 * UND einen Drucker (`print_instance_id`) zugewiesen hat -- m:n über
 * `product_stations` (Ebene 6: ein Produkt kann mehreren Stationen
 * zugeordnet sein), praktisch fast immer genau eine. Stationen ohne
 * zugewiesenen Drucker werden stillschweigend übersprungen -- der
 * Workflow-Abschluss (Status auf 'fertig') funktioniert unverändert auch
 * ohne konfigurierten Drucker, das Queueing ist ein rein additiver Schritt,
 * kein neues Pflichtfeld.
 */
export async function enqueuePrintJob(client: PoolClient, orderLineId: string, productId: string): Promise<void> {
	await client.query(
		`insert into print_jobs (print_instance_id, order_line_id, kind)
		select s.print_instance_id, $1, 'ticket'
		from product_stations ps
		join stations s on s.id = ps.station_id
		where ps.product_id = $2 and s.print_instance_id is not null`,
		[orderLineId, productId]
	);
}

export type PosKasseReceiptMode = 'aus' | 'pro_station' | 'einzelbon';

/**
 * Reiht Abholschein-Jobs für eine ganze Bestellung ein (Ebene 11, hands-on
 * gemeldet, 2026-08-10) -- ausgelöst beim Kassieren an der POS-Kasse
 * (`payTable.ts`), nicht beim Fertigstellen einer einzelnen Position wie
 * `enqueuePrintJob()` oben.
 *
 * `'pro_station'`: ein Job PRO Ausgabestelle, die mindestens eine Position
 * dieser Bestellung bedient UND einen Drucker zugewiesen hat -- nutzt
 * dieselbe, ohnehin schon vorhandene Stations-Drucker-Zuordnung wie die
 * Arbeitsbons (`stations.print_instance_id`), KEINE eigene Zuordnung nötig.
 * `station_id` markiert, für welche Station der jeweilige Job gedacht ist
 * (steuert beim Rendern, auf welche Positionen gefiltert wird, siehe
 * renderReceipt.ts).
 *
 * `'einzelbon'`: genau EIN Job mit allen Positionen (`station_id = null`),
 * an den in der Verwaltung zugewiesenen POS-Kasse-Drucker -- übersprungen,
 * wenn keiner konfiguriert ist (still, kein Fehler: der Zahlvorgang selbst
 * darf davon nie abhängen, gleiches Prinzip wie bei `enqueuePrintJob()`).
 *
 * `'aus'`: no-op.
 */
export async function enqueueReceiptJobs(
	client: PoolClient,
	orderId: string,
	mode: PosKasseReceiptMode,
	posKassePrintInstanceId: string | null
): Promise<void> {
	if (mode === 'aus') return;

	if (mode === 'pro_station') {
		// $1 zweimal an unterschiedlichen Stellen (einmal als einzufügender
		// Wert, einmal im WHERE-Vergleich) ließ Postgres trotz identischen
		// Werts nicht zuverlässig auf uuid schließen ("inconsistent types
		// deduced for parameter $1", real beim Testen aufgefallen) --
		// deshalb zweimal explizit übergeben statt denselben Platzhalter
		// wiederzuverwenden.
		await client.query(
			`insert into print_jobs (print_instance_id, order_id, station_id, kind)
			select distinct s.print_instance_id, $1::uuid, s.id, 'receipt'
			from order_lines ol
			join product_stations ps on ps.product_id = ol.product_id
			join stations s on s.id = ps.station_id
			where ol.order_id = $2::uuid and ol.result = 'gebucht' and ol.status <> 'storniert' and s.print_instance_id is not null`,
			[orderId, orderId]
		);
		return;
	}

	// mode === 'einzelbon'
	if (!posKassePrintInstanceId) return;
	await client.query(
		`insert into print_jobs (print_instance_id, order_id, station_id, kind)
		values ($1, $2, null, 'receipt')`,
		[posKassePrintInstanceId, orderId]
	);
}
