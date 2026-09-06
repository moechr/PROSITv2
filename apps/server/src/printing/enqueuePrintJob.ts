import type { PoolClient } from 'pg';
import { pendingCondition } from './jobExpiry.js';

/**
 * Weckt den serverseitigen Spooler (`spooler.ts`, transport='network').
 * Läuft absichtlich in DERSELBEN Transaktion wie das Einfügen des Jobs:
 * Postgres stellt die Benachrichtigung erst beim Commit zu und bei einem
 * Rollback gar nicht -- der Spooler wird also nie geweckt, bevor er die Zeile
 * sehen kann, und nie für einen Job, den es am Ende nicht gibt. Siehe
 * `startListening()` in spooler.ts für die ausführliche Begründung.
 */
async function wakeSpooler(client: PoolClient): Promise<void> {
	await client.query("select pg_notify('print_jobs', '')");
}

/**
 * Reiht beim Fertigmarkieren den Bon-Job für jede Station ein, die dieses
 * Produkt bedient -- m:n über `product_stations` (Ebene 6: ein Produkt kann
 * mehreren Stationen zugeordnet sein), praktisch fast immer genau eine.
 *
 * Der Bon ist in diesem Ablauf ein **Laufzettel**: die Bestellung kommt
 * digital herein, wird bearbeitet, und am Ende kommt der Zettel heraus, mit
 * dem der Helfer sie an den richtigen Tisch trägt (hands-on geklärt,
 * 2026-08-11).
 *
 * Gilt nur für `bon_mode = 'fertigstellung'`. Die anderen beiden Modi
 * erzeugen hier nichts: 'kein' arbeitet bewusst rein digital, 'eingang' hat
 * seinen Zettel längst beim Bestellen bekommen (`enqueueEntryTickets`) -- ein
 * zweiter beim Abschließen wäre ein doppelter Bon.
 *
 * Weiterer Grund, aus dem keine Zeile entsteht:
 * - **kein Drucker zugewiesen**: der Workflow-Abschluss (Status auf
 *   'fertig') funktioniert unverändert auch ohne konfigurierten Drucker, das
 *   Einreihen ist ein rein additiver Schritt. Anders als oben ist das aber
 *   meist ein Versehen -- die Verwaltung warnt deshalb davor, allerdings nur
 *   für Stationen, die überhaupt drucken sollen.
 */
export async function enqueuePrintJob(client: PoolClient, orderLineId: string, productId: string): Promise<void> {
	await client.query(
		`insert into print_jobs (print_instance_id, order_line_id, kind)
		select s.print_instance_id, $1, 'ticket'
		from product_stations ps
		join stations s on s.id = ps.station_id
		where ps.product_id = $2 and s.print_instance_id is not null and s.bon_mode = 'fertigstellung'`,
		[orderLineId, productId]
	);
	await wakeSpooler(client);
}

export interface ReprintErgebnis {
	/** Stationen mit zugeordnetem Drucker, die für dieses Produkt zuständig sind. */
	zustaendig: number;
	/** Tatsächlich neu eingereihte Aufträge. */
	eingereiht: number;
	/** Übersprungen, weil dort schon ein unausgelieferter Auftrag wartet. */
	schonInWarteschlange: number;
}

/**
 * Manueller Nachdruck einer einzelnen Position (`POST
 * /order-lines/:id/reprint`, hands-on gemeldet 2026-08-11: "Was soll ich
 * mit dem nicht gedruckt icon anfangen? ein retry wird mir nicht möglich
 * sein?"). Bewusst OHNE die `bon_mode`-Einschränkung von `enqueuePrintJob`
 * oben -- die gilt nur für den AUTOMATISCHEN Weg beim Abschließen (eine
 * 'eingang'-Station hat ihren Zettel schon beim Eintreffen bekommen, ein
 * zweiter automatischer wäre doppelt gedruckt). Ein manueller Nachdruck ist
 * eine bewusste Anforderung der Bedienung ("dieser Position fehlt Papier,
 * JETZT") -- unabhängig davon, über welchen Weg sie ihren Bon normalerweise
 * bekommen hätte. Einzige Bedingung bleibt: die zuständige Station braucht
 * überhaupt einen zugeordneten Drucker.
 *
 * Bug gefunden und behoben (2026-08-17): `/reprint` rief bisher
 * `enqueuePrintJob()` direkt auf -- für jede Station im Modus 'eingang'
 * lieferte das immer `enqueued: 0`, die Route meldete fälschlich "kein
 * Drucker zuständig", obwohl einer zugeordnet war. Sichtbar geworden über
 * zwei flackernde e2e-Tests (bon-nachdruck-position.spec.ts,
 * station-ungedruckte-bons.spec.ts), zunächst für eine seltene Race
 * gehalten -- tatsächlich aber ein deterministischer Fehler, der jede
 * 'eingang'-Station traf.
 */
/**
 * **Kein zweiter Auftrag, solange der erste noch wartet** (hands-on gemeldet,
 * 2026-09-06: "es werden aber die bons wiederholt gedruckt").
 *
 * Der Ablauf ohne diese Prüfung war im Zelt vorgezeichnet: Der Drucker ist
 * aus, es passiert sichtbar nichts, der Helfer drückt noch zweimal -- und
 * sobald der Drucker wieder da ist, kommen drei identische Laufzettel heraus.
 * Das ist schlechter als gar keiner: Drei Zettel für eine Position heißt, dass
 * jemand dieselbe Bestellung zweimal an den Tisch trägt.
 *
 * Die Grenze verläuft bewusst bei "wartet noch" und nicht bei "gab es schon
 * mal": Sobald der Bon tatsächlich herausgekommen ist, führt ein erneuter
 * Klick wieder zu einem frischen Zettel -- der berechtigte Fall "ich brauche
 * eine zweite Kopie" bleibt also erhalten. Verworfen wird nur die
 * Ungeduld-Wiederholung, und die ist am ausgeschalteten Drucker der einzige
 * Grund, mehrfach zu drücken.
 */
export async function enqueueReprint(
	client: PoolClient,
	orderLineId: string,
	productId: string
): Promise<ReprintErgebnis> {
	// Getrennt gezählt, weil der Aufrufer zwei Lagen unterscheiden muss, die
	// beide "nichts eingereiht" ergeben, aber völlig Verschiedenes bedeuten:
	// gar kein Drucker zuständig (Einrichtungsfehler, gehört gemeldet) gegen
	// steht schon an (alles in Ordnung, nur Geduld).
	const zustaendig = await client.query<{ count: string }>(
		`select count(*) from product_stations ps
		join stations s on s.id = ps.station_id
		where ps.product_id = $1 and s.print_instance_id is not null`,
		[productId]
	);

	const eingereiht = await client.query(
		`insert into print_jobs (print_instance_id, order_line_id, kind)
		select s.print_instance_id, $1, 'ticket'
		from product_stations ps
		join stations s on s.id = ps.station_id
		where ps.product_id = $2 and s.print_instance_id is not null
		  and not exists (
		    select 1 from print_jobs pj
		    where pj.order_line_id = $1
		      and pj.print_instance_id = s.print_instance_id
		      and ${pendingCondition('pj.')}
		  )`,
		[orderLineId, productId]
	);
	await wakeSpooler(client);

	const anzahlZustaendig = Number(zustaendig.rows[0]?.count ?? 0);
	const anzahlEingereiht = eingereiht.rowCount ?? 0;
	return {
		zustaendig: anzahlZustaendig,
		eingereiht: anzahlEingereiht,
		schonInWarteschlange: anzahlZustaendig - anzahlEingereiht
	};
}

/**
 * Reiht die **Arbeitsbons** einer frisch gebuchten Bestellung ein (Modus
 * `bon_mode = 'eingang'`, Migration 0025).
 *
 * Anders als der Laufzettel oben ist das hier ein Arbeitsauftrag: der Zettel
 * kommt heraus, sobald die Position an der Station sichtbar wird, und jemand
 * fängt an, sie zu machen.
 *
 * **`not_before` ist der Kern.** Der Auftrag entsteht sofort, darf aber erst
 * nach dem Änderungsfenster der Station ausgeliefert werden. Vorher ist die
 * Position für die Station ohnehin unsichtbar und die Bedienung darf sie noch
 * spurlos ändern oder stornieren -- ein sofort gedruckter Bon hätte bei jedem
 * Storno in dieser Frist einen Storno-Bon nach sich gezogen: zwei Zettel für
 * nichts.
 *
 * Nur `result = 'gebucht'`: eine ausverkauft abgelehnte Position soll an der
 * Station gar nicht erst auftauchen.
 */
export async function enqueueEntryTickets(client: PoolClient, orderId: string, onlyLineIds?: string[]): Promise<void> {
	// `onlyLineIds` für nachträglich hinzugefügte Positionen (Ersatzartikel,
	// siehe appendOrderLines): ohne diese Einschränkung bekämen die bereits
	// vorhandenen Zeilen derselben Bestellung ein zweites Mal einen Bon.
	await client.query(
		`insert into print_jobs (print_instance_id, order_line_id, kind, not_before)
		select s.print_instance_id, ol.id, 'ticket',
		       coalesce(ol.added_at, o.created_at) + (s.release_delay_seconds || ' seconds')::interval
		from order_lines ol
		join orders o on o.id = ol.order_id
		join product_stations ps on ps.product_id = ol.product_id
		join stations s on s.id = ps.station_id
		where ol.order_id = $1
		  and ol.result = 'gebucht'
		  and ($2::uuid[] is null or ol.id = any($2::uuid[]))
		  and s.print_instance_id is not null
		  and s.bon_mode = 'eingang'`,
		[orderId, onlyLineIds ?? null]
	);
	await wakeSpooler(client);
}

/**
 * Nach einer Stornierung: entweder den noch nicht ausgelieferten Arbeitsbon
 * zurückziehen -- oder, wenn er schon gedruckt wurde, einen Storno-Bon
 * hinterherschicken.
 *
 * Der zweite Fall ist der Grund, warum es diese Funktion gibt (hands-on,
 * 2026-08-12): "anders kann ein gedruckter bon nicht aus dem workflow geholt
 * werden". Ein Zettel, der schon in der Küche hängt, verschwindet nicht
 * dadurch, dass jemand am Handy storniert.
 *
 * Der erste Fall spart das Papier: liegt der Auftrag noch in der
 * Warteschlange (Änderungsfenster läuft, Drucker war weg), wird er einfach
 * entfernt -- es kam nie etwas heraus, also braucht es auch keinen Widerruf.
 *
 * Gibt zurück, wie viele Storno-Bons entstanden sind -- für Tests und damit
 * der Aufrufer weiß, ob überhaupt etwas zu drucken ist.
 */
export async function enqueueStornoTickets(client: PoolClient, orderLineId: string): Promise<number> {
	// 1. Nie ausgelieferte Arbeitsbons dieser Position zurückziehen.
	await client.query(
		`delete from print_jobs
		where order_line_id = $1 and kind = 'ticket' and printed_at is null and expired_at is null`,
		[orderLineId]
	);

	// 2. Für tatsächlich gedruckte Arbeitsbons je Drucker EINEN Storno-Bon.
	//    `distinct`, damit ein mehrfach nachgedruckter Bon nicht mehrere
	//    Widerrufe erzeugt -- einer je Drucker sagt alles Nötige.
	const { rowCount } = await client.query(
		// `$1::uuid` explizit: dieselbe Zahl steht einmal im WHERE und einmal als
		// eingefügter Wert -- ohne Cast kann Postgres den Typ nicht ableiten
		// ("inconsistent types deduced for parameter $1").
		`insert into print_jobs (print_instance_id, order_line_id, kind)
		select distinct pj.print_instance_id, $1::uuid, 'storno'
		from print_jobs pj
		where pj.order_line_id = $1::uuid and pj.kind = 'ticket' and pj.printed_at is not null`,
		[orderLineId]
	);

	if (rowCount) await wakeSpooler(client);
	return rowCount ?? 0;
}

export type PosKasseReceiptMode = 'aus' | 'pro_station' | 'einzelbon';

/**
 * Reiht Abholschein-Jobs für eine ganze Bestellung ein (Ebene 11, hands-on
 * gemeldet, 2026-08-10) -- ausgelöst beim Kassieren an der POS-Kasse
 * (`payTable.ts`), nicht beim Fertigstellen einer einzelnen Position wie
 * `enqueuePrintJob()` oben.
 *
 * `'pro_station'`: ein Job PRO Ausgabestelle, die mindestens eine Position
 * dieser Bestellung bedient -- ALLE diese Einzelzettel gehen an denselben
 * einen, in der Verwaltung zugewiesenen POS-Kasse-Drucker (Korrektur
 * 2026-08-10, hands-on: ursprünglich fälschlich an den jeweils EIGENEN
 * Drucker jeder Station geroutet -- das war falsch, "es geht hier nichts
 * ums drucken direkt an der Station"). Die Station selbst bekommt dabei
 * KEINEN Abholschein-Job -- sie druckt weiterhin nur ihren ganz normalen
 * Arbeitsbon (`kind='ticket'`) beim Fertigmarkieren wie bisher, komplett
 * unverändert; Personal gleicht Kundenbon/Abholschein manuell damit ab.
 * `station_id` markiert trotzdem, für welche Station der jeweilige Job
 * gedacht ist (steuert beim Rendern, auf welche Positionen gefiltert wird,
 * siehe renderReceipt.ts) -- nur das Druckziel hat sich geändert, nicht der
 * Inhalt.
 *
 * `'einzelbon'`: genau EIN Job mit allen Positionen (`station_id = null`),
 * an denselben POS-Kasse-Drucker wie oben.
 *
 * Beide Modi nutzen dasselbe `posKassePrintInstanceId`-Feld -- ein Verkauf
 * hat ohnehin immer nur einen aktiven Modus, ein gemeinsames Feld reicht
 * (bewusste Entscheidung, kein zweites Druckerfeld). Ohne konfigurierten
 * Drucker wird in beiden Modi still kein Job eingereiht (kein Fehler: der
 * Zahlvorgang selbst darf davon nie abhängen, gleiches Prinzip wie bei
 * `enqueuePrintJob()`).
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
	if (!posKassePrintInstanceId) return;

	if (mode === 'pro_station') {
		// $2 zweimal an unterschiedlichen Stellen (einmal als einzufügender
		// Wert, einmal im WHERE-Vergleich) ließ Postgres trotz identischen
		// Werts nicht zuverlässig auf uuid schließen ("inconsistent types
		// deduced for parameter $1", real beim Testen aufgefallen) --
		// deshalb zweimal explizit übergeben statt denselben Platzhalter
		// wiederzuverwenden.
		await client.query(
			`insert into print_jobs (print_instance_id, order_id, station_id, kind)
			select distinct $1::uuid, $2::uuid, s.id, 'receipt'
			from order_lines ol
			join product_stations ps on ps.product_id = ol.product_id
			join stations s on s.id = ps.station_id
			where ol.order_id = $3::uuid and ol.result = 'gebucht' and ol.status <> 'storniert'`,
			[posKassePrintInstanceId, orderId, orderId]
		);
		await wakeSpooler(client);
		return;
	}

	// mode === 'einzelbon'
	await client.query(
		`insert into print_jobs (print_instance_id, order_id, station_id, kind)
		values ($1, $2, null, 'receipt')`,
		[posKassePrintInstanceId, orderId]
	);
	await wakeSpooler(client);
}
