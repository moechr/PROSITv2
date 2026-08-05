import type { PoolClient } from 'pg';

/**
 * Gewichtung des gleitenden Mittelwerts (Ebene 7, "geschätzte Wartezeit pro
 * Gericht", Modell in docs/architecture.md skizziert) -- 0,2 reagiert auf
 * aktuelle Küchenlast, ohne bei jeder einzelnen Position stark zu springen.
 * Erster plausibler Wert, nicht empirisch kalibriert.
 */
export const AVG_PREP_ALPHA = 0.2;

/**
 * Aktualisiert `products.avg_prep_seconds` inkrementell bei jedem Abschluss
 * einer Position -- kein Batch-Job, eine einzelne UPDATE-Anweisung direkt in
 * derselben Transaktion wie der Abschluss selbst (siehe printLine.ts).
 * `orders.created_at` statt einer eigenen order_lines-Spalte, aus demselben
 * Grund wie überall sonst in diesem Projekt: alle Zeilen einer Bestellung
 * teilen sich einen "bestellt um"-Zeitpunkt.
 */
export async function updateAvgPrepTime(client: PoolClient, productId: string, orderId: string): Promise<void> {
	// $1 (Alpha) explizit als numeric gecastet: ohne den Cast leitet Postgres
	// den Parametertyp aus dem literalen "1" in "1 - $1" als integer ab (echter
	// Bug, gefunden beim ersten Testlauf: "invalid input syntax for type
	// integer: 0.2") -- der Node-Treiber schickt 0.2 dann als Text, den
	// Postgres nicht in integer parsen kann.
	await client.query(
		`update products p
		set avg_prep_seconds = case
			when p.avg_prep_seconds is null then extract(epoch from (now() - o.created_at))
			else p.avg_prep_seconds * (1 - $1::numeric) + extract(epoch from (now() - o.created_at)) * $1::numeric
		end
		from orders o
		where p.id = $2 and o.id = $3`,
		[AVG_PREP_ALPHA, productId, orderId]
	);
}
