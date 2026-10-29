import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db.js';
import { commitAndPublish, discardPendingEvents, eventBus } from '../events/bus.js';
import { geteilt, GETEILT_MAX_ALTER_MS } from '../events/geteilteAntwort.js';
import { AlreadyServedError, cancelLine, LineNotFoundError } from '../orders/cancelLine.js';
import { editLine, NotEditableError } from '../orders/editLine.js';
import {
	getTableBill,
	getTableOverview,
	InvalidSelectionError,
	PaymentIdConflictError,
	payTableLines,
	TableNotFoundError
} from '../orders/payTable.js';
import { logAction } from '../logging/actionLog.js';
import { computeStationWaitData } from '../menu/waitEstimate.js';
import { NotPrintableError, printLine, printLines } from '../orders/printLine.js';
import { enqueueReprint } from '../printing/enqueuePrintJob.js';
import { fehlertext, meldung } from '../i18n/meldungen.js';

/**
 * Response-Form bewusst deckungsgleich mit apps/web's ServerOrder/ServerLine
 * (src/lib/orderstate/orderStatus.ts) gehalten, damit das spätere Umstellen
 * von mockServer auf echte fetch-Calls kein Umformen der Daten braucht,
 * nur einen anderen Datenursprung.
 */

const LINE_STATUS = ['offen', 'in_arbeit', 'fertig', 'serviert'] as const;

/** Ein deployter Server bedient genau ein laufendes Fest (siehe routes/menu.ts) -- dieselbe Abfrage, hier nur lokal statt exportiert, um keine Querabhängigkeit zwischen den beiden Routendateien einzuführen. */
async function currentEventId(pool: ReturnType<typeof getPool>): Promise<string | null> {
	const { rows } = await pool.query<{ id: string }>('select id from events order by created_at desc limit 1');
	return rows[0]?.id ?? null;
}

/**
 * Zeitfenster für "Zuletzt fertig/storniert" an der Station -- begrenzt, wie
 * weit /stations/:id/open-lines in die Vergangenheit zurückfragt (siehe dort).
 * Noch eine feste Zahl, kein `bon_settings`-artiges Event-Setting (hands-on
 * gemeldet, 2026-08-05: "sowas wird auch mal konfigurierbar werden") -- bis
 * dahin bekommt der Client den tatsächlichen Wert über einen Response-Header
 * mit (`X-Finished-History-Hours`, siehe `/open-lines` unten), damit die
 * Anzeige "Verlauf der letzten X Stunden" nicht als separat gepflegte, leicht
 * abweichende Zahl im Client dupliziert werden muss -- diese eine Stelle
 * bleibt die Quelle der Wahrheit, auch für die künftige echte Konfiguration.
 */
const FINISHED_HISTORY_HOURS = 3;
const FINISHED_HISTORY_WINDOW = `interval '${FINISHED_HISTORY_HOURS} hours'`;

/**
 * Zusätzliche Zeilen-Obergrenze für "Zuletzt fertig/storniert" (Ebene 11,
 * per Stresstest-Protokoll gefunden, 2026-08-09: an einem einzigen
 * Ladevorgang der Theke-Station kam `/open-lines` auf 1,6 MB/~750ms, weil
 * binnen der letzten 3 Stunden ~2900 Positionen fertig geworden waren --
 * bei einem wirklich gut besuchten Fest real möglich, kein reines
 * Stresstest-Artefakt). Das Zeitfenster allein (`FINISHED_HISTORY_WINDOW`)
 * begrenzt nur die Vergangenheit, nicht die Menge -- bei hohem Durchsatz
 * wächst die Antwort trotzdem unbegrenzt, obwohl `StationSummary.svelte`
 * (`COLLAPSED_FINISHED_GROUPS`) ohnehin nur eine Handvoll Gruppen
 * standardmäßig anzeigt (und beim manuellen Ausklappen "alle weiteren" nun
 * eben bis zu dieser Grenze statt wirklich aller). Nur die Anzahl deckeln,
 * nicht das Zeitfenster selbst verkürzen -- 3 Stunden bleiben die fachlich
 * sinnvolle Definition von "kürzlich", das Zeilenlimit ist eine reine
 * Performance-Notbremse für den (seltenen) Fall, dass in diesem Fenster
 * ungewöhnlich viel zusammenkommt.
 *
 * 2026-08-10 von 200 auf 100 halbiert (hands-on): der Verlauf ist der feste
 * Sockel jedes Stations-Schnappschusses, und der wird bei JEDER
 * Fertigmeldung von JEDEM verbundenen Gerät komplett neu geladen (grobes
 * SSE-"orders"-Event, siehe events/bus.ts). Gemessen waren es 350 KB für
 * 712 Positionen, davon 178 aus dem Verlauf -- der Verlauf ist damit der
 * Teil, der sich am billigsten kürzen lässt, ohne die Arbeitsansicht
 * anzutasten: sichtbar sind ohnehin nur wenige Gruppen
 * (`COLLAPSED_FINISHED_GROUPS` in StationSummary.svelte).
 */
const FINISHED_HISTORY_LIMIT = 100;

/**
 * Obergrenze für offene/in Arbeit befindliche Positionen JE STATION (Lasttest
 * auf echter Hardware, 2026-10-29): Die Annahme "durch die Auslastung
 * natürlich klein" hielt nicht -- eine überlastete Theke sammelte 4.000-8.000
 * offene Positionen, jeder Abruf schleppte sie alle samt Anzeige-Joins mit,
 * Postgres lief bei bis zu 258 % CPU. Niemand arbeitet 8.000 Positionen auf
 * einem Bildschirm ab: Gezeigt werden die in Arbeit befindlichen und dann die
 * ältesten, die Gesamtzahl kommt als Header mit (`X-Open-Lines-Total`), damit
 * die Station sagt, wie viele noch dahinter warten (hands-on entschieden,
 * 2026-10-29: "Ja, begrenzen").
 */
const OPEN_LINES_LIMIT = 200;

interface LineRow {
	/** Gewählte Zutaten eines zusammengestellten Getränks (Migration 0037) -- leeres Array bei jedem normalen Produkt. */
	components: { id: string; name: string; qty: number }[];
	line_id: string;
	product_id: string;
	product_name: string;
	qty: number;
	unit_price: string;
	note: string | null;
	station_id: string | null;
	status: string;
	ordered_at: string;
	started_at: string | null;
	finished_at: string | null;
	served_at: string | null;
	cancelled_at: string | null;
	released_at: string;
	order_id: string;
	table_id: string;
	table_label: string;
	staff_name: string | null;
	order_created_at: string;
	print_job_id: string | null;
	print_job_printed_at: string | null;
	print_job_expired_at: string | null;
	is_direktverkauf: boolean;
	paid_qty: number;
	effective_price: string;
}

function toEpochMs(value: string): number {
	return new Date(value).getTime();
}

/**
 * `waitSeconds` kommt separat rein statt aus `row` (siehe `computeStationWaitData`
 * in menu/waitEstimate.ts): sie braucht den event-weiten Warteschlangenstand
 * ALLER Stationen, nicht nur der hier gerade abgefragten Zeilen -- eine
 * einzelne Zeile "kennt" ihre Position in der Schlange nicht aus sich heraus.
 * `undefined`, wenn der Aufrufer die Berechnung gar nicht mitgibt (Stations-
 * Ansichten unten -- dort ist keine Wartezeit-Anzeige nötig).
 */
function mapRowToLine(row: LineRow, waitSeconds?: number) {
	return {
		lineId: row.line_id,
		productId: row.product_id,
		name: row.product_name,
		qty: row.qty,
		price: Number(row.unit_price),
		note: row.note ?? undefined,
		// Nur mitgeben, wenn wirklich etwas zusammengestellt wurde -- ein leeres
		// Array an JEDER Zeile wäre reine Last auf einem Endpunkt, der ohnehin
		// schon auf Antwortgröße getrimmt ist (siehe Kommentar bei lineFilterJoins).
		components: row.components && row.components.length > 0 ? row.components : undefined,
		/**
		 * Wie viele Einheiten dieser Position schon bezahlt sind, und wie viel
		 * Geld daran hängt (hands-on gewünscht, 2026-08-13): wird eine bereits
		 * bezahlte Position storniert -- weil der Gast nach "ausverkauft"
		 * lieber gar nichts mag --, muss jemand Geld zurückgeben. Ohne diese
		 * Zahl merkt das niemand.
		 *
		 * Betrag serverseitig gerechnet, nicht im Client: der Preis-Override
		 * gehört dazu, und Geld soll nur an einer Stelle multipliziert werden.
		 */
		paidQty: row.paid_qty,
		paidAmount: Math.round(row.paid_qty * Number(row.effective_price) * 100) / 100,
		stationId: row.station_id ?? '',
		status: row.status,
		orderedAt: toEpochMs(row.ordered_at),
		startedAt: row.started_at ? toEpochMs(row.started_at) : undefined,
		finishedAt: row.finished_at ? toEpochMs(row.finished_at) : undefined,
		servedAt: row.served_at ? toEpochMs(row.served_at) : undefined,
		cancelledAt: row.cancelled_at ? toEpochMs(row.cancelled_at) : undefined,
		// Ab wann die Station diese Position sehen kann/konnte (release_delay_seconds
		// der zugeordneten Station, 0 falls keine zugeordnet) — der Client zeigt
		// damit "noch änderbar" vs. "schon an der Station, nur stornierbar" an.
		releasedAt: toEpochMs(row.released_at),
		// Vier Zustände, weil sie für die Ausgabestelle vier VERSCHIEDENE
		// Handlungen bedeuten (hands-on gemeldet, 2026-08-11: "Was soll ich mit
		// dem nicht gedruckt icon anfangen? ein retry wird mir nicht möglich
		// sein?"). Vorher waren die letzten drei nicht unterscheidbar:
		//
		// - null      es wurde nie ein Job angelegt (kein Drucker zugeordnet
		//             oder die Station arbeitet papierlos) -- kommt nie von
		//             selbst, nur ein neuer Auftrag hilft.
		// - 'printed' bestätigt gedruckt (DELETE /print-jobs/:id).
		// - 'queued'  wartet noch auf einen Druck-Client -- kommt von selbst,
		//             sobald der Drucker wieder da ist. Nichts zu tun.
		// - 'expired' war zu alt zum Drucken (printing/jobExpiry.ts) -- kommt
		//             NIE mehr von selbst. Genau der Fall, der vorher als
		//             "wartet" aussah und einen ewig warten ließ.
		printStatus:
			row.print_job_id === null
				? null
				: row.print_job_printed_at !== null
					? 'printed'
					: row.print_job_expired_at !== null
						? 'expired'
						: 'queued',
		// Direktverkauf/Bon-Verkauf (Ebene 11): Gast wartet live vor Ort, im
		// Gegensatz zur Tischbestellung, wo die Bedienung später serviert --
		// der Client hebt diese Positionen hervor/priorisiert sie.
		isDirektverkauf: row.is_direktverkauf,
		// Vorausschauend statt nur der Produkt-Historie (siehe waitEstimate.ts) --
		// null, wenn der Aufrufer keine Berechnung mitgibt oder die Station (noch)
		// kein verlässliches aktuelles Tempo hat. Der Client fällt dann auf den
		// Produkt-Mittelwert zurück (siehe TableOrderStatus.svelte).
		estimatedWaitSeconds: waitSeconds ?? null
	};
}

/**
 * Eine order_line kann über product_stations mehreren Stationen zugeordnet
 * sein (Ebene 7); für die Tisch-/Stations-Ansichten reicht hier die erste
 * zugeordnete Station – Mehrfachzuordnung betrifft in der Praxis das
 * Routing für den Druck, nicht die Statusanzeige.
 */
const lineSelect = `
	select
		ol.id as line_id, ol.product_id, ol.product_name, ol.qty, ol.unit_price, ol.note,
		ol.paid_qty, coalesce(ol.price_override, ol.unit_price) as effective_price,
		-- order_lines hat normalerweise keinen eigenen Zeitpunkt: alle Zeilen einer Bestellung
		-- entstehen in derselben Transaktion, orders.created_at ist für alle dasselbe "bestellt um".
		-- Ausnahme sind nachträglich hinzugefügte Positionen (Ersatzartikel, Migration 0027) --
		-- deren Fristen laufen ab IHREM Zeitpunkt, sonst wäre das Änderungsfenster bei ihnen
		-- schon abgelaufen, bevor sie überhaupt existieren.
		ol.status, coalesce(ol.added_at, o.created_at) as ordered_at, ol.started_at, ol.finished_at, ol.served_at, ol.cancelled_at,
		coalesce(ol.added_at, o.created_at) + (coalesce(st.release_delay_seconds, 0) || ' seconds')::interval as released_at,
		o.id as order_id, o.table_id, o.created_at as order_created_at,
		t.display_name as table_label,
		-- staff_id/echtes Login kommt später (Migration 0002); bis dahin ist waiter_name
		-- der Freitext-Name aus apps/web's session.currentUser.
		coalesce(o.waiter_name, staff.name) as staff_name,
		station.station_id,
		print_job.id as print_job_id, print_job.printed_at as print_job_printed_at,
		print_job.expired_at as print_job_expired_at,
		r.is_direktverkauf,
		components.items as components
	from order_lines ol
	join orders o on o.id = ol.order_id
	join tables t on t.id = o.table_id
	join rooms r on r.id = t.room_id
	left join staff on staff.id = o.staff_id
	left join lateral (
		select ps.station_id from product_stations ps where ps.product_id = ol.product_id limit 1
	) station on true
	left join stations st on st.id = station.station_id
	-- Neuester Druck-Job dieser Position, falls einer existiert (Ebene 8) --
	-- treibt das Drucker-Icon bei "Zuletzt fertig" an der Station. Seit
	-- Migration 0048 auch ein Sammelzettel, auf dem sie mit draufsteht --
	-- beide Wege mit eigenem Index (btree bzw. GIN), siehe dort.
	left join lateral (
		select pj.id, pj.printed_at, pj.expired_at from print_jobs pj
		where pj.order_line_id = ol.id or pj.order_line_ids @> array[ol.id]
		order by pj.created_at desc limit 1
	) print_job on true
	-- Zusammenstellung eines gemischten Getränks (Migration 0037). Trifft nur
	-- die wenigen Zeilen, die überhaupt Zutaten haben -- der Primärschlüssel
	-- (order_line_id, ingredient_id) deckt den Zugriff ab, für alle übrigen
	-- Zeilen ist es ein Index-Treffer ins Leere.
	left join lateral (
		select coalesce(
			json_agg(json_build_object('id', olc.ingredient_id, 'name', zutat.name, 'qty', olc.qty) order by zutat.name),
			'[]'::json
		) as items
		from order_line_components olc
		join products zutat on zutat.id = olc.ingredient_id
		where olc.order_line_id = ol.id
	) components on true
`;

/**
 * Nur die für Filterung/Sortierung nötigen Joins (Freigabezeit hängt an der
 * zugeordneten Station) -- bewusst OHNE die reinen Anzeige-Joins aus
 * `lineSelect` (tables/rooms/staff, vor allem aber die `print_jobs`-Lateral-
 * Subquery, die pro Zeile einzeln nachschlägt). Für `fetchOpenAndRecentLines()`s
 * Vorauswahl der "gewinnenden" fertig/storniert-IDs (siehe dort) -- ohne
 * diese Trennung liefen die teuren Anzeige-Joins auf JEDER Kandidatenzeile
 * VOR dem LIMIT statt nur auf den tatsächlich zurückgegebenen (per
 * Stresstest gemessen: das Zeilenlimit allein drückte die Antwortgröße um
 * 86%, die Serverzeit aber kaum, weil genau diese Joins weiterhin auf allen
 * ~3000 Kandidaten statt nur den 200 gewinnenden liefen).
 */
const lineFilterJoins = `
	from order_lines ol
	join orders o on o.id = ol.order_id
	left join lateral (
		select ps.station_id from product_stations ps where ps.product_id = ol.product_id limit 1
	) station on true
	left join stations st on st.id = station.station_id
`;

/**
 * Gemeinsame Abfrage für beide "offene Positionen einer/aller Stationen"-
 * Routen unten -- getrennte, jeweils für sich begrenzte Abfragen statt einer
 * einzigen (offene/in Arbeit: die ältesten `OPEN_LINES_LIMIT` je Station;
 * fertig/storniert: Zeitfenster plus `FINISHED_HISTORY_LIMIT`) statt einer
 * Abfrage mit gemischten, teils limitierten Bedingungen -- so bleibt jede
 * für sich lesbar.
 *
 * Für fertig/storniert zweistufig: erst NUR die IDs der 200 neuesten
 * ermitteln (leichte Abfrage, siehe `lineFilterJoins`), dann erst die vollen
 * Anzeige-Joins aus `lineSelect` gezielt auf genau diese IDs anwenden --
 * sonst liefen sie auf jeder Kandidatenzeile vor dem LIMIT.
 *
 * `stationExistsClause` referenziert `$1` -- entweder eine feste Station
 * (`ps.station_id = $1`) oder alle Stationen eines Events (`s.event_id = $1`,
 * Supervisions-Ansicht), je nach Aufrufer.
 */
async function fetchOpenAndRecentLines(
	pool: ReturnType<typeof getPool>,
	stationExistsClause: string,
	param: string
): Promise<{ rows: LineRow[]; openTotal: number }> {
	const commonWhere = `
		${stationExistsClause}
		and ol.result = 'gebucht'
		and now() >= coalesce(ol.added_at, o.created_at) + (coalesce(st.release_delay_seconds, 0) || ' seconds')::interval
	`;

	// Fertige und stornierte getrennt, je nach ihrem eigenen Zeitpunkt sortiert:
	// So kann jede Abfrage ihren Index (Migration 0052) von der neuesten
	// Position rückwärts lesen und nach `FINISHED_HISTORY_LIMIT` Treffern
	// aufhören. Eine gemeinsame Abfrage mit `or` und `coalesce` im `order by`
	// las alle Kandidaten der letzten drei Stunden und sortierte erst dann --
	// im Lasttest auf echter Hardware (2026-10-29) 9.400 Zeilen je Abruf.
	//
	// Offene ebenso zweistufig, je Station gedeckelt (`OPEN_LINES_LIMIT`) --
	// je Station, damit in der Supervisions-Ansicht eine überlaufende Theke
	// nicht die übrigen Stationen verdrängt.
	const [openIdResult, fertigResult, storniertResult] = await Promise.all([
		pool.query<{ id: string; gesamt: string }>(
			`select id, gesamt from (
				select ol.id,
					row_number() over (
						partition by station.station_id
						order by (ol.status = 'in_arbeit') desc, coalesce(ol.added_at, o.created_at), ol.id
					) as rang,
					count(*) over () as gesamt
				${lineFilterJoins}
				where ${commonWhere} and ol.status in ('offen', 'in_arbeit')
			) kandidaten
			where rang <= ${OPEN_LINES_LIMIT}`,
			[param]
		),
		pool.query<{ id: string; zeit: Date }>(
			`select ol.id, ol.finished_at as zeit
			${lineFilterJoins}
			where ${commonWhere}
			and ol.status = 'fertig' and ol.finished_at >= now() - ${FINISHED_HISTORY_WINDOW}
			order by ol.finished_at desc
			limit ${FINISHED_HISTORY_LIMIT}`,
			[param]
		),
		pool.query<{ id: string; zeit: Date }>(
			`select ol.id, ol.cancelled_at as zeit
			${lineFilterJoins}
			where ${commonWhere}
			and ol.status = 'storniert'
			and ol.cancelled_at >= coalesce(ol.added_at, o.created_at) + (coalesce(st.release_delay_seconds, 0) || ' seconds')::interval
			and ol.cancelled_at >= now() - ${FINISHED_HISTORY_WINDOW}
			order by ol.cancelled_at desc
			limit ${FINISHED_HISTORY_LIMIT}`,
			[param]
		)
	]);

	const historyIds = [...fertigResult.rows, ...storniertResult.rows]
		.sort((a, b) => new Date(b.zeit).getTime() - new Date(a.zeit).getTime())
		.slice(0, FINISHED_HISTORY_LIMIT)
		.map((r) => r.id);
	const ids = [...openIdResult.rows.map((r) => r.id), ...historyIds];
	const { rows } = ids.length > 0 ? await pool.query<LineRow>(`${lineSelect} where ol.id = any($1::uuid[])`, [ids]) : { rows: [] as LineRow[] };

	// Wieder chronologisch nach Bestellzeit zusammenführen -- die ID-Vorauswahl
	// sortierte zwischenzeitlich nach Fertigstellung, nur um die neuesten zu treffen.
	return {
		rows: rows.sort((a, b) => toEpochMs(a.order_created_at) - toEpochMs(b.order_created_at)),
		openTotal: Number(openIdResult.rows[0]?.gesamt ?? 0)
	};
}

export function registerOrderStatusRoutes(app: FastifyInstance) {
	app.get('/tables/:tableId/orders', async (request, reply) => {
		const params = z.object({ tableId: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_params' });

		const pool = getPool();
		// result = 'ausverkauft': nie tatsächlich gebucht, existiert nur als
		// Audit-Zeile (Migration 0001) — die Outbox informiert die Bedienung
		// darüber bereits synchron über die POST-/orders-Antwort. Ohne diesen
		// Filter tauchte eine solche Zeile hier fälschlich als normale,
		// wartende Position auf (status defaultet auf 'offen'), obwohl nie
		// etwas dahintersteht — real beobachtet: eine ausverkaufte Pizza wurde
		// so aus Versehen wie eine echte Position storniert.
		const eventId = await currentEventId(pool);
		const [{ rows }, waitData] = await Promise.all([
			pool.query<LineRow>(
				`${lineSelect} where o.table_id = $1 and ol.result = 'gebucht' order by o.created_at desc`,
				[params.data.tableId]
			),
			eventId ? computeStationWaitData(pool, eventId) : Promise.resolve(null)
		]);

		const byOrder = new Map<string, ReturnType<typeof mapRowToLine>[]>();
		const orderMeta = new Map<string, { tableId: string; tableLabel: string; waiterName: string | null; createdAt: number }>();
		for (const row of rows) {
			if (!byOrder.has(row.order_id)) {
				byOrder.set(row.order_id, []);
				orderMeta.set(row.order_id, {
					tableId: row.table_id,
					tableLabel: row.table_label,
					waiterName: row.staff_name,
					createdAt: toEpochMs(row.order_created_at)
				});
			}
			byOrder.get(row.order_id)!.push(mapRowToLine(row, waitData?.lineWaitSecondsById.get(row.line_id)));
		}

		const orders = [...byOrder.entries()].map(([orderId, lines]) => ({
			id: orderId,
			...orderMeta.get(orderId)!,
			lines
		}));

		return reply.send(orders);
	});

	/**
	 * Server-gestützte Bestellhistorie für "Meine Bestellungen" (Ebene 1,
	 * lange als offener Punkt dokumentiert): die Outbox zeigt bewusst nur den
	 * lokalen, transienten Sendezustand (verschwindet ~2s nach Bestätigung) —
	 * für "was habe ich vorhin bestellt, ist das durch?" braucht es echte,
	 * serverseitige Historie, die einen Reload/Geräte-/App-Wechsel übersteht.
	 * `waiterName` ist Freitext (noch kein echtes Login, siehe Migration
	 * 0002) — dieselbe Zuordnung wie beim bestehenden "Nur meine"-Filter in
	 * TableOrderStatus.svelte, kein separates Auth-Konzept nötig.
	 * `limit` deckelt auf die letzten 50 Bestellungen: genug für einen
	 * Schichtüberblick, ohne bei vielen Bestellungen unbegrenzt zu wachsen.
	 */
	app.get('/waiters/:waiterName/orders', async (request, reply) => {
		const params = z.object({ waiterName: z.string().min(1) }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_params' });

		const pool = getPool();
		const eventId = await currentEventId(pool);
		const [{ rows }, waitData] = await Promise.all([
			pool.query<LineRow>(
				`${lineSelect} where o.waiter_name = $1 and ol.result = 'gebucht' order by o.created_at desc limit 500`,
				[params.data.waiterName]
			),
			eventId ? computeStationWaitData(pool, eventId) : Promise.resolve(null)
		]);

		const byOrder = new Map<string, ReturnType<typeof mapRowToLine>[]>();
		const orderMeta = new Map<string, { tableId: string; tableLabel: string; waiterName: string | null; createdAt: number }>();
		for (const row of rows) {
			if (!byOrder.has(row.order_id)) {
				byOrder.set(row.order_id, []);
				orderMeta.set(row.order_id, {
					tableId: row.table_id,
					tableLabel: row.table_label,
					waiterName: row.staff_name,
					createdAt: toEpochMs(row.order_created_at)
				});
			}
			byOrder.get(row.order_id)!.push(mapRowToLine(row, waitData?.lineWaitSecondsById.get(row.line_id)));
		}

		// Erst nach dem Gruppieren auf Bestellungen deckeln (nicht auf Zeilen) —
		// sonst könnte eine mehrzeilige Bestellung an der Grenze zerrissen werden.
		const orders = [...byOrder.entries()]
			.map(([orderId, lines]) => ({ id: orderId, ...orderMeta.get(orderId)!, lines }))
			.slice(0, 50);

		return reply.send(orders);
	});

	/**
	 * Supervisions-Ansicht (Ebene 11, hands-on gemeldet, 2026-08-08: "die
	 * supervisions ansicht soll auch mit aufgenommen werden") -- dieselbe
	 * Abfrage wie unten (/stations/:stationId/open-lines), aber über ALLE
	 * Stationen des Events hinweg statt nur einer. Für jemanden, der
	 * Überblick behalten oder kurzfristig einspringen will, ohne an eine
	 * Station gebunden zu sein -- volle Handlungsfähigkeit (fertig
	 * markieren, drucken), keine reine Beobachtungs-Ansicht: dieselben
	 * Aktions-Routen (setLineStatus/printLine/Batch-Varianten weiter unten)
	 * arbeiten schon pro Zeile, stationsunabhängig auf API-Ebene, brauchen
	 * dafür keine Anpassung. Muss VOR `/stations/:stationId/open-lines`
	 * registriert werden -- sonst würde Fastify "open-lines" fälschlich als
	 * `:stationId`-Wert einer anderen Route interpretieren (hier aber kein
	 * Problem, da unterschiedliche Pfadform: `/stations/open-lines/all` vs.
	 * `/stations/:stationId/open-lines`).
	 */
	app.get('/stations/open-lines/all', async (_request, reply) => {
		const pool = getPool();
		const { rows: eventRows } = await pool.query<{ id: string }>('select id from events order by created_at desc limit 1');
		const eventId = eventRows[0]?.id;
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const { rows, openTotal } = await fetchOpenAndRecentLines(
			pool,
			`exists (
				select 1 from product_stations ps
				join stations s on s.id = ps.station_id
				where ps.product_id = ol.product_id and s.event_id = $1
			)`,
			eventId
		);

		const lines = rows.map((row) => ({
			line: mapRowToLine(row),
			order: {
				id: row.order_id,
				tableId: row.table_id,
				tableLabel: row.table_label,
				waiterName: row.staff_name,
				createdAt: toEpochMs(row.order_created_at)
			}
		}));

		reply.header('X-Finished-History-Hours', String(FINISHED_HISTORY_HOURS));
		reply.header('X-Finished-History-Limit', String(FINISHED_HISTORY_LIMIT));
		reply.header('X-Open-Lines-Total', String(openTotal));
		reply.header('X-Open-Lines-Limit', String(OPEN_LINES_LIMIT));
		return reply.send(lines);
	});

	app.get('/stations/:stationId/open-lines', async (request, reply) => {
		const params = z.object({ stationId: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_params' });

		// Vor der Freigabe (release_delay_seconds) ist eine Position für die Station
		// unsichtbar — genau das Änderungsfenster aus Ebene 1. 'storniert' zeigt sich
		// hier nur, wenn schon freigegeben war, als der Storno passierte (sonst hat
		// die Station die Position nie gesehen, ein Geister-Storno wäre nur verwirrend).
		// 'serviert' bleibt draußen, endgültig abgeschlossen. result = 'ausverkauft'
		// ebenfalls draußen — nie tatsächlich gebucht, siehe Kommentar bei /tables/:id/orders.
		//
		// 'fertig'/'storniert' sind zusätzlich auf FINISHED_HISTORY_WINDOW UND
		// FINISHED_HISTORY_LIMIT begrenzt (hands-on gemeldet, 2026-08-05: "gibt
		// es ... ein lazy load?"; Zeilenlimit ergänzt 2026-08-09, siehe dortige
		// Begründung) -- ohne das Zeitfenster würde diese Abfrage über einen
		// ganzen Festivaltag hinweg JEDE je fertiggestellte/stornierte Position
		// seit Eventbeginn mitschleppen, bei jedem SSE-Reload neu, obwohl
		// "Zuletzt fertig" ohnehin nur die letzten paar Einträge anzeigt
		// (COLLAPSED_FINISHED_GROUPS in StationSummary.svelte). Kein echtes
		// Nachladen älterer Einträge ("load more") -- das wäre zusätzliche
		// Pagination-UI, die für den eigentlichen Zweck ("was ist gerade fertig
		// geworden") nicht gebraucht wird. Offene/in Arbeit befindliche
		// Positionen sind seit 2026-10-29 ebenfalls gedeckelt, siehe
		// `OPEN_LINES_LIMIT`.
		//
		// Geteilt (events/geteilteAntwort.ts): Mehrere Bildschirme derselben
		// Station laden nach jedem Ereignis gleichzeitig -- einmal rechnen genügt.
		// Nur 1 s statt GETEILT_MAX_ALTER_MS: Das Ende des Änderungsfensters löst
		// kein Ereignis aus, eine länger gemerkte Antwort hielte eine gerade
		// freigegebene Position bis zum nächsten Abruf zurück.
		const stationId = params.data.stationId;
		const { lines, openTotal } = await geteilt(`open-lines:${stationId}`, 1000, async () => {
			const { rows, openTotal } = await fetchOpenAndRecentLines(
				getPool(),
				`exists (select 1 from product_stations ps where ps.product_id = ol.product_id and ps.station_id = $1)`,
				stationId
			);
			const lines = rows.map((row) => ({
				line: mapRowToLine(row),
				order: {
					id: row.order_id,
					tableId: row.table_id,
					tableLabel: row.table_label,
					waiterName: row.staff_name,
					createdAt: toEpochMs(row.order_created_at)
				}
			}));
			return { lines, openTotal };
		});

		// Header statt Body-Feld, damit die Antwort ein einfaches Array bleibt
		// (siehe StationLine[] auf dem Client) -- die Station zeigt damit an,
		// wie weit "Zuletzt fertig/storniert" tatsächlich zurückreicht, statt
		// diese Zahl separat und potenziell abweichend im Client zu pflegen.
		reply.header('X-Finished-History-Hours', String(FINISHED_HISTORY_HOURS));
		reply.header('X-Finished-History-Limit', String(FINISHED_HISTORY_LIMIT));
		reply.header('X-Open-Lines-Total', String(openTotal));
		reply.header('X-Open-Lines-Limit', String(OPEN_LINES_LIMIT));
		return reply.send(lines);
	});

	// Rückgängig (status 'offen'/'in_arbeit') räumt spätere Zeitstempel wieder ab,
	// sonst friert die Wartezeit-Anzeige auf einem alten Wert ein — spiegelt
	// exakt mockServer.svelte.ts's setLineStatus. Gemeinsam für den Einzel- und
	// den Batch-Endpunkt unten, damit beide garantiert dieselbe Zeitstempel-Logik
	// anwenden.
	function statusSetClauses(status: (typeof LINE_STATUS)[number]): string[] {
		const timestampColumn =
			status === 'in_arbeit' ? 'started_at' : status === 'fertig' ? 'finished_at' : status === 'serviert' ? 'served_at' : null;
		const clears =
			status === 'offen'
				? ['started_at', 'finished_at', 'served_at']
				: status === 'in_arbeit'
					? ['finished_at', 'served_at']
					: status === 'fertig'
						? ['served_at']
						: [];
		const setClauses = ['status = $2', ...clears.map((c) => `${c} = null`)];
		if (timestampColumn) setClauses.push(`${timestampColumn} = now()`);
		return setClauses;
	}

	app.patch('/order-lines/:lineId', async (request, reply) => {
		const params = z.object({ lineId: z.string().uuid() }).safeParse(request.params);
		const body = z.object({ status: z.enum(LINE_STATUS) }).safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const setClauses = statusSetClauses(body.data.status);

		const { rowCount } = await pool.query(
			`update order_lines set ${setClauses.join(', ')} where id = $1`,
			[params.data.lineId, body.data.status]
		);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });

		eventBus.publish({ type: 'orders' });

		return reply.send({ lineId: params.data.lineId, status: body.data.status });
	});

	/**
	 * Mehrere Positionen als eine Aktion auf einen Status setzen -- v. a. für
	 * "alle N zurückholen" bei einer gruppiert abgeschlossenen Batch (siehe
	 * printLines() oben für dasselbe Muster beim Drucken). Vorher rief
	 * `undoGroup()` im Frontend den Einzel-Endpunkt N-mal ungebremst
	 * hintereinander auf -- bei einer großen Gruppe (in einem hands-on
	 * gemeldeten Fall >200 Zeilen) löste das ebenso viele fast gleichzeitige
	 * SSE-"orders"-Events aus, jedes davon einen vollen Reload des
	 * (unbegrenzt wachsenden) Stations-Snapshots auf jedem verbundenen Client
	 * -- gemessen: >200 Ladungen à mehrere hundert KB in ~3 Sekunden. Eine
	 * Transaktion + ein Publish löst das an der Wurzel, exakt wie beim
	 * Batch-Druck.
	 */
	app.patch('/order-lines/status-batch', async (request, reply) => {
		const body = z
			.object({ lineIds: z.array(z.string().uuid()).min(1), status: z.enum(LINE_STATUS) })
			.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const client = await pool.connect();
		try {
			await client.query('begin');
			const setClauses = statusSetClauses(body.data.status);
			for (const lineId of body.data.lineIds) {
				await client.query(`update order_lines set ${setClauses.join(', ')} where id = $1`, [lineId, body.data.status]);
			}
			await commitAndPublish(client);
		} catch (err) {
			await client.query('rollback');
			discardPendingEvents(client);
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}

		eventBus.publish({ type: 'orders' });

		return reply.send({ lineIds: body.data.lineIds, status: body.data.status });
	});

	/**
	 * Bon einer BEREITS abgeschlossenen Position neu einreihen (Ebene 8,
	 * hands-on gemeldet 2026-08-11: "Was soll ich mit dem nicht gedruckt icon
	 * anfangen? ein retry wird mir nicht möglich sein?").
	 *
	 * Genau der fehlende Ausweg: eine Position kann fertig sein, ohne dass je
	 * ein Bon herauskam -- weil zu dem Zeitpunkt kein Drucker zugeordnet war
	 * oder der Auftrag zu alt wurde (jobExpiry.ts). Beides löst sich NIE von
	 * selbst, und `/print` hilft dort nicht: das schließt die Position ab und
	 * scheitert bei einer bereits abgeschlossenen mit `NotPrintableError`.
	 *
	 * Deshalb ein eigener Weg, der ausschließlich einen Druckauftrag anlegt
	 * und den Status NICHT anfasst. `enqueueReprint` bringt seine eigenen
	 * Regeln mit (kein Drucker zugeordnet) -- gibt es danach keinen neuen
	 * Auftrag, sagt die Antwort das ehrlich, statt Erfolg zu melden und den
	 * Benutzer auf Papier warten zu lassen.
	 *
	 * Bewusst NICHT `enqueuePrintJob` (die für den automatischen Weg beim
	 * Abschließen zuständige Funktion, auf `bon_mode = 'fertigstellung'`
	 * eingeschränkt) -- ein manueller Nachdruck soll bei JEDER Station mit
	 * zugeordnetem Drucker funktionieren, unabhängig vom Bon-Modus. Bug
	 * gefunden und behoben (2026-08-17): siehe enqueuePrintJob.ts für die
	 * volle Begründung.
	 */
	app.post('/order-lines/:lineId/reprint', async (request, reply) => {
		const params = z.object({ lineId: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rows } = await pool.query<{ product_id: string; product_name: string; status: string }>(
			'select product_id, product_name, status from order_lines where id = $1',
			[params.data.lineId]
		);
		if (rows.length === 0) return reply.code(404).send({ error: 'not_found' });

		const client = await pool.connect();
		try {
			await client.query('begin');
			const ergebnis = await enqueueReprint(client, params.data.lineId, rows[0].product_id);
			await commitAndPublish(client);

			// Drei Ausgaenge, die frueher alle als "kein Drucker" endeten --
			// die Zahl allein sagt eben nicht, WARUM nichts eingereiht wurde.
			if (ergebnis.zustaendig === 0) {
				return reply.code(409).send({
					error: 'no_printer',
					message: meldung(request, 'druck.keinDrucker')
				});
			}
			if (ergebnis.eingereiht === 0) {
				// Kein Fehler: Der Bon ist unterwegs, nur der Drucker noch nicht
				// so weit. Ein weiterer Auftrag wuerde ihn spaeter doppelt
				// ausgeben (siehe enqueueReprint).
				return reply.send({
					lineId: params.data.lineId,
					enqueued: 0,
					schonInWarteschlange: ergebnis.schonInWarteschlange,
					message: meldung(request, 'druck.schonInWarteschlange')
				});
			}
			const enqueued = ergebnis.eingereiht;
			logAction('nachdruck', { product: rows[0].product_name });
			eventBus.publish({ type: 'orders' });
			return reply.send({ lineId: params.data.lineId, enqueued });
		} catch (err) {
			await client.query('rollback');
			discardPendingEvents(client);
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
	});

	/**
	 * "Bon drucken" an der Station (Ebene 7/8) — schließt die Position direkt
	 * ab, siehe printLine.ts. `scope: 'one'` druckt/schließt nur eine
	 * Einheit einer mengenbasierten Position ab (spaltet den Rest als
	 * weiterhin offene Zeile ab), `'all'` immer die ganze Zeile.
	 */
	app.post('/order-lines/:lineId/print', async (request, reply) => {
		const params = z.object({ lineId: z.string().uuid() }).safeParse(request.params);
		const body = z.object({ scope: z.enum(['one', 'all']) }).safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const client = await pool.connect();
		try {
			await client.query('begin');
			// Vor dem Abschluss abfragen, nicht danach -- Name/Menge sollen die
			// abgeschlossene Position beschreiben, nicht die ggf. abgespaltene
			// Restzeile (siehe printLine.ts, `scope: 'one'` bei qty > 1).
			const { rows: infoRows } = await client.query<{ product_name: string; qty: number }>(
				'select product_name, qty from order_lines where id = $1',
				[params.data.lineId]
			);
			await printLine(client, params.data.lineId, body.data.scope);
			await commitAndPublish(client);
			logAction('fertig', {
				product: infoRows[0]?.product_name,
				qty: body.data.scope === 'one' ? 1 : infoRows[0]?.qty
			});
			return reply.send({ lineId: params.data.lineId });
		} catch (err) {
			await client.query('rollback');
			discardPendingEvents(client);
			if (err instanceof LineNotFoundError) return reply.code(404).send({ error: 'not_found', message: fehlertext(request, err), lineId: err.lineId });
			if (err instanceof NotPrintableError) return reply.code(409).send({ error: 'not_printable', message: fehlertext(request, err), lineId: err.lineId });
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
	});

	/**
	 * Mehrere Positionen als eine Aktion drucken/abschließen ("Alle Bons
	 * drucken" pro Tisch, "alle" pro Produktgruppe in "Insgesamt
	 * herzustellen") — eine Transaktion für alle Zeilen, siehe printLines()
	 * für den Grund (gemeinsamer finished_at-Zeitstempel fürs gruppierte
	 * Zurückholen).
	 */
	app.post('/order-lines/print-batch', async (request, reply) => {
		const body = z
			.object({ lineIds: z.array(z.string().uuid()).min(1), scope: z.enum(['one', 'all']) })
			.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const client = await pool.connect();
		try {
			await client.query('begin');
			await printLines(client, body.data.lineIds, body.data.scope);
			await commitAndPublish(client);
			// Eine Sammel-Zeile statt einer je Position -- ein "alle"-Abschluss
			// kann hunderte Positionen umfassen (siehe station-finished-batch.spec.ts),
			// eine Zeile pro Position würde das Protokoll selbst fluten.
			logAction('fertig', { qty: body.data.lineIds.length, product: 'Positionen (Sammel-Abschluss)' });
			return reply.send({ lineIds: body.data.lineIds });
		} catch (err) {
			await client.query('rollback');
			discardPendingEvents(client);
			if (err instanceof LineNotFoundError) return reply.code(404).send({ error: 'not_found', message: fehlertext(request, err), lineId: err.lineId });
			if (err instanceof NotPrintableError) return reply.code(409).send({ error: 'not_printable', message: fehlertext(request, err), lineId: err.lineId });
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
	});

	app.post('/order-lines/:lineId/cancel', async (request, reply) => {
		const params = z.object({ lineId: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_params' });

		const pool = getPool();
		const client = await pool.connect();
		try {
			await client.query('begin');
			const { rows: infoRows } = await client.query<{ product_name: string; qty: number }>(
				'select product_name, qty from order_lines where id = $1',
				[params.data.lineId]
			);
			await cancelLine(client, params.data.lineId);
			await commitAndPublish(client);
			logAction('storniert', { product: infoRows[0]?.product_name, qty: infoRows[0]?.qty });
			return reply.send({ lineId: params.data.lineId, status: 'storniert' });
		} catch (err) {
			await client.query('rollback');
			discardPendingEvents(client);
			if (err instanceof LineNotFoundError) return reply.code(404).send({ error: 'not_found', message: fehlertext(request, err), lineId: err.lineId });
			if (err instanceof AlreadyServedError) return reply.code(409).send({ error: 'already_served', message: fehlertext(request, err) });
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
	});

	/**
	 * Echtes In-Place-Bearbeiten (Ebene 1) statt nur Stornieren, solange die
	 * Position noch im Änderungsfenster ist (vor der Freigabe an die
	 * Station). Kein `qty`-Feld mehr (2026-08-04): seit jede bestellte
	 * Einheit eine eigene Zeile ist (bookOrder.ts), heißt "eine Einheit
	 * weniger" jetzt schlicht "diese Zeile stornieren" (/cancel), "eine
	 * Einheit mehr" heißt nachbestellen — beides längst vorhanden, keine
	 * eigene Mengenänderung mehr nötig.
	 */
	app.patch('/order-lines/:lineId/edit', async (request, reply) => {
		const params = z.object({ lineId: z.string().uuid() }).safeParse(request.params);
		const body = z
			.object({
				note: z.string().nullish(),
				priceOverride: z.number().nonnegative().nullish()
			})
			.safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const client = await pool.connect();
		try {
			await client.query('begin');
			const { rows: infoRows } = await client.query<{ product_name: string }>(
				'select product_name from order_lines where id = $1',
				[params.data.lineId]
			);
			await editLine(client, params.data.lineId, {
				note: body.data.note ?? null,
				priceOverride: body.data.priceOverride ?? null
			});
			await commitAndPublish(client);
			logAction('bearbeitet', {
				product: infoRows[0]?.product_name,
				detail: [body.data.note ? 'Anmerkung geändert' : null, body.data.priceOverride != null ? 'Preis geändert' : null]
					.filter(Boolean)
					.join(', ') || undefined
			});
			return reply.send({ lineId: params.data.lineId });
		} catch (err) {
			await client.query('rollback');
			discardPendingEvents(client);
			if (err instanceof LineNotFoundError) return reply.code(404).send({ error: 'not_found', message: fehlertext(request, err), lineId: err.lineId });
			if (err instanceof NotEditableError) return reply.code(409).send({ error: 'not_editable', message: fehlertext(request, err) });
			request.log.error(err);
			return reply.code(500).send({ error: 'internal_error' });
		} finally {
			client.release();
		}
	});

	/** Grundlage für den Zahldialog (Ebene 1): Summe der aktuell offenen, unbezahlten Positionen eines Tisches. */
	app.get('/tables/:tableId/bill', async (request, reply) => {
		const params = z.object({ tableId: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_params' });

		const pool = getPool();
		const client = await pool.connect();
		try {
			const bill = await getTableBill(client, params.data.tableId);
			return reply.send(bill);
		} catch (err) {
			if (err instanceof TableNotFoundError) return reply.code(404).send({ error: 'not_found', message: fehlertext(request, err) });
			throw err;
		} finally {
			client.release();
		}
	});

	/**
	 * "Als bezahlt markieren" — kassiert eine konkrete Auswahl an
	 * Positionen/Mengen (Ebene 1: Teilbeträge
	 * möglich, nicht nur die ganze Rechnung auf einmal). Trinkgeld optional,
	 * gehört zu diesem einen Kassiervorgang.
	 *
	 * Wer kassiert hat, kommt aus dem Token, nicht aus dem Body -- dasselbe
	 * wie bei POST /orders (siehe orders.ts). `waiterName` im Body wird von
	 * älteren Geräten noch mitgeschickt und deshalb weiter angenommen, aber
	 * ignoriert. `id` (optional, vom Gerät erzeugt) macht eine Wiederholung
	 * nach verlorener Antwort unschädlich, siehe payTableLines().
	 */
	app.post('/tables/:tableId/pay', async (request, reply) => {
		const params = z.object({ tableId: z.string().uuid() }).safeParse(request.params);
		const body = z
			.object({
				id: z.string().uuid().optional(),
				lines: z.array(z.object({ lineId: z.string().uuid(), qty: z.number().int().positive() })).min(1),
				tipAmount: z.number().nonnegative().optional(),
				waiterName: z.string().nullish()
			})
			.safeParse(request.body);
		if (!params.success || !body.success) return reply.code(400).send({ error: 'invalid_request' });

		// Ohne Token nur auf einer fabrikfrischen Installation (siehe
		// frischeInstallation() in requireAuth.ts) -- dann gibt es auch keinen Namen.
		const kassiert = request.staffAuth?.name ?? null;

		const pool = getPool();
		const client = await pool.connect();
		try {
			await client.query('begin');
			const result = await payTableLines(
				client,
				params.data.tableId,
				body.data.lines,
				body.data.tipAmount ?? 0,
				kassiert,
				body.data.id ?? null
			);
			await commitAndPublish(client);

			// Eine Wiederholung hat nichts gebucht -- also auch keine zweite Zeile im Protokoll.
			if (!result.wiederholt) {
				// Über `client`, nicht `pool.query` -- siehe routes/orders.ts.
				const { rows: tableRows } = await client.query<{ display_name: string }>(
					'select display_name from tables where id = $1',
					[params.data.tableId]
				);
				logAction('bezahlt', {
					staff: kassiert,
					table: tableRows[0]?.display_name,
					amount: result.amount,
					detail: result.tipAmount > 0 ? `davon ${result.tipAmount.toFixed(2)} € Trinkgeld` : undefined
				});
			}

			return reply.send({ amount: result.amount, tipAmount: result.tipAmount });
		} catch (err) {
			await client.query('rollback');
			discardPendingEvents(client);
			if (err instanceof InvalidSelectionError) return reply.code(409).send({ error: 'invalid_selection', message: fehlertext(request, err) });
			if (err instanceof PaymentIdConflictError) return reply.code(409).send({ error: 'payment_id_conflict', message: fehlertext(request, err) });
			throw err;
		} finally {
			client.release();
		}
	});

	/**
	 * Auf-einen-Blick-Übersicht für die Tischliste (Ebene 1): offener Betrag
	 * (Direktzugriff in den Zahldialog) + Anzahl noch in
	 * Bearbeitung befindlicher Positionen je Tisch, für alle Tische auf einmal.
	 */
	app.get('/tables/overview', async (_request, reply) => {
		// Jede Bedienung lädt das nach jeder Bestellung irgendwo im Zelt --
		// einmal rechnen und teilen, siehe events/geteilteAntwort.ts.
		const overview = await geteilt('tables-overview', GETEILT_MAX_ALTER_MS, async () => {
			const client = await getPool().connect();
			try {
				return await getTableOverview(client);
			} finally {
				client.release();
			}
		});
		return reply.send({ overview });
	});
}
