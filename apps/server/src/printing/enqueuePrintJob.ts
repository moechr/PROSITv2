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
