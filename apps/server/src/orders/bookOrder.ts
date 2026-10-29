import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { freigabeNachCommit, publishAfterCommit } from '../events/bus.js';
import { computeStationLoad, estimateProductWaitSeconds, type StationLoad } from '../menu/waitEstimate.js';
import { enqueueEntryTickets } from '../printing/enqueuePrintJob.js';
import { m, UebersetzbarerFehler } from '../i18n/meldungen.js';

/** Eine vom Bediener gewählte Zutat eines zusammengestellten Getränks (Migration 0037). */
export interface IncomingLineComponent {
	ingredientId: string;
	/** "doppelter Wodka" ist bei gemischten Schnäpsen der Normalfall, nicht die Ausnahme. */
	qty: number;
}

export interface IncomingOrderLine {
	id: string;
	productId: string;
	name: string;
	price: number;
	qty: number;
	note?: string | null;
	priceOverride?: number | null;
	/**
	 * Nur bei `products.is_mixable` gesetzt (Migration 0037): was die
	 * Bedienung für diese Position zusammengestellt hat. Bestimmt dann den
	 * Bestandsabzug ANSTELLE des festen Rezepts -- siehe `bookLine`.
	 */
	components?: IncomingLineComponent[] | null;
}

export interface IncomingOrder {
	id: string;
	tableId: string;
	staffId?: string | null;
	/** Freitext statt echter staff_id, solange es kein Login gibt (siehe Migration 0002). */
	waiterName?: string | null;
	lines: IncomingOrderLine[];
}

export interface BookedLineResult {
	lineId: string;
	result: 'gebucht' | 'ausverkauft';
}

export class UnknownTableError extends UebersetzbarerFehler {
	constructor(tableId: string) {
		super(m('tisch.unbekannt', { tisch: tableId }));
	}
}

/**
 * Löst die Blatt-Zutaten eines Produkts auf (Ebene 6): rekursiv über
 * product_ingredients, aber nur die Knoten, die selbst keine weiteren
 * Zutaten referenzieren — nur die haben eine gepflegte stock-Spalte, ein
 * Kombiprodukt in der Mitte des Baums hat nie einen eigenständigen Bestand.
 * Hat das Produkt gar keine Zutaten, ist es selbst das Blatt.
 */
export async function resolveLeafIngredientIds(client: PoolClient, productId: string): Promise<string[]> {
	const { rows } = await client.query<{ product_id: string }>(
		`with recursive tree as (
			select ingredient_id as product_id from product_ingredients where product_id = $1
			union
			select pi.ingredient_id from product_ingredients pi join tree t on pi.product_id = t.product_id
		)
		select t.product_id from tree t
		where not exists (select 1 from product_ingredients pi2 where pi2.product_id = t.product_id)`,
		[productId]
	);
	return rows.length === 0 ? [productId] : rows.map((r) => r.product_id);
}

/**
 * Sperrt den Bestand ALLER Positionen einer Bestellung auf einmal und in
 * fester Reihenfolge (nach ID), bevor bookLine Position für Position bucht.
 *
 * Ohne das sperrt jede Position ihre Blätter erst, wenn sie dran ist, also in
 * der Reihenfolge, in der die Bedienung getippt hat. Bestellung 1 mit Bier und
 * Pizza, gleichzeitig Bestellung 2 mit Pizza und Bier: Jede hält eine Zeile
 * und wartet auf die andere, Postgres bricht eine davon mit "deadlock
 * detected" ab und die Bedienung sieht einen Fehler. Im Lasttest (30
 * Bedienungen, Spitzenlast, 2026-10-29) passierte das mehrmals pro Minute.
 * Wer die Sperren immer in derselben Reihenfolge nimmt, kann nicht über Kreuz
 * warten; die Sperren in bookLine selbst finden die Zeilen danach schon
 * gesperrt vor und warten nicht mehr.
 *
 * Gibt zurück, ob überhaupt ein gezählter Bestand dabei ist. Ohne den ändert
 * die Bestellung an der Speisekarte nichts, und das `menu`-Ereignis, das
 * alle Geräte die Speisekarte neu laden lässt, kann entfallen.
 *
 * Gesperrt wird nur, was einen gezählten Bestand hat (`stock is not null`):
 * Bei Fassbier ohne Zählung gibt es nichts zu schützen, und die Sperre ließ
 * jede Bierbestellung auf die vorige warten. Dieselbe Reihenfolge (nach ID)
 * halten alle ein, die mehrere Produktzeilen sperren -- auch das Abschließen
 * an der Station (printLine.ts), das die Zubereitungszeit am Produkt
 * fortschreibt. Im Langlauf (2026-10-29) liefen genau diese beiden über Kreuz.
 * Gesperrt wird mit `for no key update`, damit die Sperre nicht auf die
 * `key share`-Sperren wartet, die neue Bestellzeilen über ihren Fremdschlüssel
 * aufs Produkt nehmen (Begründung in printLine.ts).
 */
async function bestandVorabSperren(client: PoolClient, lines: IncomingOrderLine[]): Promise<boolean> {
	const ids = new Set<string>();
	for (const line of lines) {
		const quellen = line.components && line.components.length > 0 ? line.components.map((k) => k.ingredientId) : [line.productId];
		for (const quelle of quellen) for (const id of await resolveLeafIngredientIds(client, quelle)) ids.add(id);
	}
	if (ids.size === 0) return false;
	const { rows } = await client.query<{ stock: number | null }>(
		'select stock from products where id = any($1::uuid[]) and stock is not null order by id for no key update',
		[[...ids]]
	);
	return rows.some((r) => r.stock !== null);
}

/**
 * Bucht eine Zeile atomar: SELECT ... FOR UPDATE sperrt alle betroffenen
 * Blatt-Zutaten, bevor entschieden wird — das ist der eigentliche
 * Check-and-Decrement aus Ebene 3. Zwei gleichzeitige Transaktionen auf
 * dieselbe letzte Einheit serialisieren sich über die Zeilensperre, eine
 * gewinnt (`gebucht`), die andere sieht danach `stock < qty` (`ausverkauft`).
 * stock = NULL heißt "keine Bestandsführung" (z. B. Fassbier ohne
 * Stückzählung) und wird nie geprüft oder dekrementiert.
 *
 * Bei Ablehnung wird per Savepoint nur diese eine Zeile zurückgerollt — eine
 * ausverkaufte Position darf die anderen Positionen derselben Bestellung
 * nicht mitreißen (Ebene 2: Ergebnis pro Position, nicht pro Bestellung).
 */
async function bookLine(
	client: PoolClient,
	orderId: string,
	line: IncomingOrderLine,
	savepointIndex: number,
	/**
	 * Trotz zu geringem Bestand buchen (Event-Einstellung `allow_oversell`,
	 * Migration 0022). Der gezählte Bestand stimmt auf einem Fest regelmäßig
	 * nicht -- die Bedienung sieht die Ware stehen, das System sagt
	 * "ausverkauft", und der Verkauf steht.
	 */
	allowOversell: boolean,
	/**
	 * Nachträglich zu einer bestehenden Bestellung hinzugefügt (Ersatzartikel,
	 * Migration 0027) -- setzt `added_at`, woran beide Fristen hängen. Muss
	 * hier gesetzt werden und nicht nachträglich per UPDATE: eine Zeile mit
	 * qty>1 wird unten in mehrere Zeilen aufgeteilt, von denen nur die erste
	 * die vom Client bekannte ID behält.
	 */
	nachtraeglich = false,
	/**
	 * Schatten-Modus der vorausschauenden Wartezeit-Schätzung (Ebene 7,
	 * hands-on gewünscht 2026-08-18: "im hintergrund verifizieren ... der
	 * kellner sieht die anzeige noch nicht"). Einmal je Bestellung berechnet
	 * (siehe bookOrder() unten), nicht je Position -- der Warteschlangen-
	 * stand ändert sich innerhalb einer einzigen Bestellung nicht merklich,
	 * und es sind sonst N identische Abfragen für dieselbe Antwort. `null`,
	 * wenn der Aufrufer (der Idempotenz-Kurzschluss oben, oder
	 * appendOrderLines) keine mitgibt.
	 */
	waitData: StationLoad | null = null
): Promise<'gebucht' | 'ausverkauft'> {
	const savepoint = `line_${savepointIndex}`;
	await client.query(`savepoint ${savepoint}`);

	/**
	 * Zusammengestelltes Getränk (Migration 0037): Der Bestand hängt an dem,
	 * was die Bedienung TATSÄCHLICH gewählt hat, nicht an einem festen Rezept
	 * -- ein Cocktail hat keines. Jede gewählte Zutat wird über dieselbe
	 * Blatt-Auflösung geschickt wie sonst das Rezept, damit auch eine Zutat,
	 * die selbst ein Kombiprodukt ist, korrekt bis auf ihre bestandsgeführten
	 * Blätter herunterbricht.
	 *
	 * `mengeJeBlatt` statt einer reinen ID-Liste: Zwei gewählte Zutaten
	 * können auf dasselbe Blatt zeigen (z. B. "Wodka" und "doppelter Wodka"),
	 * und "2× Wodka" muss dann auch zweimal abziehen. Die alte Fassung zog
	 * über `id = any(...)` pauschal einmal je Blatt ab -- für ein festes
	 * Rezept richtig, für eine freie Zusammenstellung falsch.
	 */
	const komponenten = line.components ?? [];
	const mengeJeBlatt = new Map<string, number>();
	if (komponenten.length > 0) {
		for (const komponente of komponenten) {
			for (const blattId of await resolveLeafIngredientIds(client, komponente.ingredientId)) {
				mengeJeBlatt.set(blattId, (mengeJeBlatt.get(blattId) ?? 0) + komponente.qty);
			}
		}
	} else {
		for (const blattId of await resolveLeafIngredientIds(client, line.productId)) {
			mengeJeBlatt.set(blattId, (mengeJeBlatt.get(blattId) ?? 0) + 1);
		}
	}
	const leafIds = [...mengeJeBlatt.keys()];
	const locked = await client.query<{ id: string; stock: number | null }>(
		'select id, stock from products where id = any($1::uuid[]) and stock is not null order by id for no key update',
		[leafIds]
	);
	// Der Bestand läuft dabei bewusst ins Negative statt bei null zu klemmen:
	// "-3" sagt ehrlich "drei mehr verkauft als gezählt" und ist ein
	// brauchbarer Hinweis für die Nachzählung. Geklemmt wäre die Information
	// weg.
	const insufficient =
		!allowOversell &&
		locked.rows.some((r) => r.stock !== null && r.stock < line.qty * (mengeJeBlatt.get(r.id) ?? 1));

	let result: 'gebucht' | 'ausverkauft';
	if (insufficient) {
		result = 'ausverkauft';
		await client.query(`rollback to savepoint ${savepoint}`);
	} else {
		result = 'gebucht';
		// Je Blatt mit seiner eigenen Menge abziehen (siehe `mengeJeBlatt`) --
		// `unnest` paart IDs und Mengen in einem einzigen Statement, statt je
		// Zutat eine eigene Abfrage abzusetzen.
		await client.query(
			`update products p set stock = p.stock - (v.faktor * $3)
			 from (select unnest($1::uuid[]) as id, unnest($2::int[]) as faktor) v
			 where p.id = v.id and p.stock is not null`,
			[leafIds, leafIds.map((id) => mengeJeBlatt.get(id) ?? 1), line.qty]
		);
	}

	// Schatten-Modus-Schnappschuss (siehe `waitData`-Parameter oben) -- ein
	// Ergebnis pro Position (unabhängig von `qty`), da alle Einheiten
	// unten denselben Warteschlangen-/Tempo-Stand teilen.
	let predictedWaitSeconds: number | null = null;
	if (waitData) {
		const { rows: stationRows } = await client.query<{ station_id: string }>(
			'select station_id from product_stations where product_id = $1 limit 1',
			[line.productId]
		);
		predictedWaitSeconds = estimateProductWaitSeconds(waitData, stationRows[0]?.station_id ?? null);
	}

	// Jede bestellte Einheit als eigene Zeile (qty immer 1), nicht eine Zeile
	// mit qty=N -- hands-on entschieden (2026-08-04), löst die alte
	// "mehrere gleiche Positionen einzeln abarbeitbar"-Frage an der Wurzel:
	// Küchen-/Stationsansichten und Kurzkennungen (shortLineId) brauchen
	// dadurch keine Sonderbehandlung mehr für mengenbasierte Zeilen. Die
	// erste Zeile behält `line.id` (die vom Client erzeugte, idempotenz-
	// relevante ID der Warenkorb-Position); alle weiteren Einheiten bekommen
	// eine serverseitig neu erzeugte ID -- rein intern, die Bestell-Antwort
	// berichtet weiterhin nur ein Ergebnis pro ursprünglicher Warenkorb-Zeile
	// (siehe bookOrder unten), nicht pro Einheit.
	for (let unit = 0; unit < line.qty; unit++) {
		const zeilenId = unit === 0 ? line.id : randomUUID();
		await client.query(
			`insert into order_lines (id, order_id, product_id, product_name, unit_price, qty, note, price_override, result, added_at, predicted_wait_seconds)
			values ($1, $2, $3, $4, $5, 1, $6, $7, $8, ${nachtraeglich ? 'now()' : 'null'}, $9)`,
			[
				zeilenId,
				orderId,
				line.productId,
				line.name,
				line.price,
				line.note ?? null,
				line.priceOverride ?? null,
				result,
				predictedWaitSeconds
			]
		);

		// Zusammenstellung an JEDE Einheit hängen (Migration 0037), nicht nur
		// an die erste: Jede Einheit ist eine eigenständige Position mit
		// eigenem Bon und eigenem Status -- der Ausschank muss an jeder
		// einzelnen sehen, was hineingehört.
		for (const komponente of komponenten) {
			await client.query(
				`insert into order_line_components (order_line_id, ingredient_id, qty) values ($1, $2, $3)
				 on conflict (order_line_id, ingredient_id) do update set qty = order_line_components.qty + excluded.qty`,
				[zeilenId, komponente.ingredientId, komponente.qty]
			);
		}
	}

	return result;
}

export class UnknownOrderError extends UebersetzbarerFehler {
	constructor(orderId: string) {
		super(m('bestellung.unbekannt', { bestellung: orderId }));
	}
}

/**
 * Hängt Positionen an eine BESTEHENDE Bestellung an (hands-on gewünscht,
 * 2026-08-13: "ein ersatzartikel soll -- wenn möglich -- der selben
 * bestellung zugeordnet werden können").
 *
 * Der Fall dahinter: eine Position war ausverkauft, der Gast nimmt etwas
 * anderes. Als eigene, zweite Bestellung wäre das für alle Beteiligten eine
 * Bestellung zu viel -- die Ausgabe sähe zwei Vorgänge für einen Tisch, die
 * Rechnung ebenso, und der Zusammenhang zum Ersetzten ginge verloren.
 *
 * Dieselbe Buchungslogik wie beim ersten Senden (`bookLine`): der Ersatz kann
 * seinerseits ausverkauft sein, und das muss er genauso ehrlich melden.
 *
 * `added_at` (Migration 0027) markiert die neuen Zeilen als nachträglich --
 * daran hängen beide Fristen (Änderungsfenster der Station, Arbeitsbon), die
 * sonst ab der ursprünglichen Bestellzeit liefen und damit längst abgelaufen
 * wären.
 */
export async function appendOrderLines(
	client: PoolClient,
	orderId: string,
	lines: IncomingOrderLine[]
): Promise<BookedLineResult[]> {
	const order = await client.query<{ event_id: string }>('select event_id from orders where id = $1', [orderId]);
	if (order.rowCount === 0) throw new UnknownOrderError(orderId);

	// Idempotenz wie bei bookOrder, nur auf Zeilenebene: ein Wiederholungs-
	// versuch nach verlorener Antwort darf den Ersatz nicht doppelt buchen.
	const bekannt = await client.query<{ id: string; result: 'gebucht' | 'ausverkauft' }>(
		'select id, result from order_lines where id = any($1::uuid[])',
		[lines.map((l) => l.id)]
	);
	if (bekannt.rowCount === lines.length) {
		return bekannt.rows.map((r) => ({ lineId: r.id, result: r.result }));
	}

	const eventSettings = await client.query<{ allow_oversell: boolean }>(
		'select allow_oversell from events where id = $1',
		[order.rows[0].event_id]
	);
	const allowOversell = eventSettings.rows[0]?.allow_oversell ?? false;

	// Vorher/nachher vergleichen, statt die vom Client bekannten IDs zu
	// nehmen: eine Zeile mit qty>1 wird in mehrere aufgeteilt, von denen nur
	// die erste diese ID behält -- die übrigen Einheiten bekämen sonst keinen
	// Arbeitsbon. Über `added_at` ginge es nicht: eine frühere Ersatzrunde
	// derselben Bestellung trägt dieselbe Markierung und hat ihren Bon schon.
	const vorher = new Set(
		(await client.query<{ id: string }>('select id from order_lines where order_id = $1', [orderId])).rows.map(
			(r) => r.id
		)
	);

	// Erst schätzen, dann sperren: Die Schätzung liest viele Positionen und
	// soll nicht laufen, während andere Bestellungen auf den Bestand warten.
	const waitData = await computeStationLoad(client, order.rows[0].event_id);
	const bestandGefuehrt = await bestandVorabSperren(client, lines);

	const results: BookedLineResult[] = [];
	for (const [index, line] of lines.entries()) {
		const result = await bookLine(client, orderId, line, index, allowOversell, true, waitData);
		results.push({ lineId: line.id, result });
	}

	const neueIds = (
		await client.query<{ id: string }>('select id from order_lines where order_id = $1', [orderId])
	).rows
		.map((r) => r.id)
		.filter((id) => !vorher.has(id));
	await enqueueEntryTickets(client, orderId, neueIds);

	publishAfterCommit(client, { type: 'orders' });
	await freigabenAnkuendigen(client, orderId);
	if (bestandGefuehrt && results.some((r) => r.result === 'gebucht')) publishAfterCommit(client, { type: 'menu' });

	return results;
}

/**
 * Für jede Station dieser Bestellung mit Änderungsfenster ein `orders`, wenn
 * das Fenster abläuft -- sonst sieht die Station die Position erst beim
 * nächsten Polling (siehe freigabeNachCommit in events/bus.ts).
 */
async function freigabenAnkuendigen(client: PoolClient, orderId: string): Promise<void> {
	const { rows } = await client.query<{ sekunden: number }>(
		`select distinct st.release_delay_seconds as sekunden
		from order_lines ol
		join product_stations ps on ps.product_id = ol.product_id
		join stations st on st.id = ps.station_id
		where ol.order_id = $1 and st.release_delay_seconds > 0`,
		[orderId]
	);
	if (rows.length > 0) freigabeNachCommit(client, rows.map((r) => r.sekunden));
}

/**
 * Muss innerhalb einer bereits offenen Transaktion aufgerufen werden
 * (BEGIN/COMMIT liegt beim Aufrufer, siehe routes/orders.ts) — bookLine
 * braucht ihrerseits Savepoints innerhalb dieser äußeren Transaktion.
 *
 * Idempotenz (Ebene 2): orders.id ist der Primary Key und vom Client
 * erzeugt. Existiert die ID schon, wird nicht neu gebucht, sondern das
 * gespeicherte Ergebnis von damals zurückgegeben — ein Retry nach
 * verlorener Server-Antwort dupliziert nichts.
 */
export async function bookOrder(client: PoolClient, order: IncomingOrder): Promise<BookedLineResult[]> {
	// Zwei gleichzeitige Anfragen mit derselben ID (die Outbox wiederholt,
	// während der erste Versuch noch läuft) sahen beide noch keine Bestellung
	// und fügten beide ein -- eine scheiterte am Primärschlüssel mit 500
	// (Lasttest auf echter Hardware, 2026-10-29). Wie beim Kassieren
	// (payTable.ts): Die zweite wartet hier, bis die erste committet hat, und
	// findet sie dann unten.
	await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [order.id]);
	const existing = await client.query('select id from orders where id = $1', [order.id]);
	if (existing.rowCount) {
		// Nur nach den ursprünglichen Warenkorb-Zeilen-IDs suchen, nicht nach
		// allen order_lines dieser Bestellung -- seit der Aufteilung in
		// echte Pro-Einheit-Zeilen (s.o.) hat eine mengenbasierte Warenkorb-
		// Zeile mehr DB-Zeilen als ursprünglich übermittelte Zeilen; die
		// Antwort soll trotzdem weiterhin genau ein Ergebnis pro Warenkorb-
		// Zeile enthalten, exakt wie beim ersten (nicht-replay) Durchlauf.
		const lineIds = order.lines.map((l) => l.id);
		const lines = await client.query<{ id: string; result: 'gebucht' | 'ausverkauft' }>(
			'select id, result from order_lines where id = any($1::uuid[])',
			[lineIds]
		);
		return lines.rows.map((r) => ({ lineId: r.id, result: r.result }));
	}

	const table = await client.query<{ event_id: string }>('select event_id from tables where id = $1', [
		order.tableId
	]);
	if (table.rowCount === 0) {
		throw new UnknownTableError(order.tableId);
	}
	const eventId = table.rows[0].event_id;

	// Einmal je Bestellung lesen, nicht je Position: der Wert kann sich
	// innerhalb einer Bestellung nicht ändern, und es sind sonst N Abfragen
	// für dieselbe Antwort.
	const eventSettings = await client.query<{ allow_oversell: boolean }>(
		'select allow_oversell from events where id = $1',
		[eventId]
	);
	const allowOversell = eventSettings.rows[0]?.allow_oversell ?? false;

	await client.query(
		'insert into orders (id, event_id, table_id, staff_id, waiter_name) values ($1, $2, $3, $4, $5)',
		[order.id, eventId, order.tableId, order.staffId ?? null, order.waiterName ?? null]
	);

	// Einmal je Bestellung, nicht je Position (siehe `waitData`-Parameter bei
	// bookLine) -- derselbe Warteschlangen-/Tempo-Schnappschuss gilt für alle
	// Positionen dieser einen Bestellung.
	const waitData = await computeStationLoad(client, eventId);
	// Nach der Schätzung, siehe appendOrderLines.
	const bestandGefuehrt = await bestandVorabSperren(client, order.lines);

	const results: BookedLineResult[] = [];
	for (const [index, line] of order.lines.entries()) {
		const result = await bookLine(client, order.id, line, index, allowOversell, false, waitData);
		results.push({ lineId: line.id, result });
	}

	// Arbeitsbons der Stationen, die beim EINTREFFEN drucken (Migration 0025).
	// Nach dem Einfügen aller Zeilen, weil es sie alle auf einmal einreiht --
	// und ausdrücklich nicht beim Idempotenz-Replay oben, sonst käme bei
	// jedem Wiederholungsversuch ein zweiter Zettel heraus.
	await enqueueEntryTickets(client, order.id);

	// Nur hier (frischer Insert, nicht der Idempotenz-Replay oben) wirklich
	// etwas passiert ist, das andere Clients interessiert.
	// Erst nach dem Commit verschicken -- siehe events/bus.ts.
	publishAfterCommit(client, { type: 'orders' });
	await freigabenAnkuendigen(client, order.id);
	if (bestandGefuehrt && results.some((r) => r.result === 'gebucht')) publishAfterCommit(client, { type: 'menu' });

	return results;
}
