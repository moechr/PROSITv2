import { t } from '$lib/i18n/index.svelte';
import { apiBase } from '../api';
import { fetchWithTimeout } from '../fetchWithTimeout';
import type { LineStatus, ServerLine, ServerOrder } from './orderStatus';

/**
 * Alle Aufrufe in dieser Datei sind direkte, synchrone API-Aufrufe (im
 * Unterschied zum Bestellen selbst, das über die Outbox läuft, siehe
 * `$lib/api.ts`) -- jemand wartet aktiv auf ein Ergebnis (Bezahlen, Bon
 * abschließen, Status ändern). Ohne Timeout kann ein hängender Request
 * (z. B. bei einer echten Netzwerk-Interface-Umstellung) ein UI-Element
 * dauerhaft in seinem "läuft gerade"-Zustand einfrieren lassen -- gefunden
 * per Stresstest-Protokoll (2026-08-09, siehe apps/web/stress/README.md).
 * `fetch` deshalb hier durchgehend durch `fetchWithTimeout` ersetzt (8s
 * Default, siehe dortige Begründung).
 */

/**
 * SSE (Ebene 4) treibt jetzt die eigentliche Aktualisierung (siehe
 * `$lib/sse.ts` + die "orders"-Events aus `apps/server/src/events/bus.ts`) —
 * dieses Intervall ist nur noch das dokumentierte Fallback-Netz, falls SSE
 * dauerhaft nicht zustande kommt (Proxy blockt EventSource, alter Browser,
 * o.ä.). Bewusst deutlich langsamer als die frühere alleinige Polling-
 * Implementierung (vormals 4s), weil es im Normalfall nie greift.
 */
export const POLL_INTERVAL_MS = 25000;

/** Schmalere Sicht auf eine Bestellung für Stationsansichten — ohne die Zeilenliste, die dort ungenutzt wäre. */
export interface StationOrderRef {
	id: string;
	tableId: string;
	tableLabel: string;
	waiterName: string | null;
	createdAt: number;
}

export interface StationLine {
	line: ServerLine;
	order: StationOrderRef;
}

export async function fetchTableOrders(tableId: string): Promise<ServerOrder[]> {
	// Der Uhrabgleich passiert in fetchWithTimeout für alle Aufrufe.
	const res = await fetchWithTimeout(`${apiBase}/tables/${tableId}/orders`);
	if (!res.ok) throw new Error(`${t('fehler.bestellstatusLaden')} (${res.status})`);
	return res.json();
}

/** Server-gestützte Bestellhistorie einer Bedienung (Freitext-Name) — für "Meine Bestellungen", übersteht Reload/Geräte-/App-Wechsel. */
export async function fetchWaiterOrders(waiterName: string): Promise<ServerOrder[]> {
	const res = await fetchWithTimeout(`${apiBase}/waiters/${encodeURIComponent(waiterName)}/orders`);
	if (!res.ok) throw new Error(`${t('fehler.bestellhistorieLaden')} (${res.status})`);
	return res.json();
}

export interface StationLinesResult {
	lines: StationLine[];
	/**
	 * Wie viele Stunden "Zuletzt fertig/storniert" tatsächlich zurückreicht
	 * (`FINISHED_HISTORY_WINDOW` in orderStatus.ts, noch fest, kein Setting --
	 * hands-on gemeldet, 2026-08-05: "sowas wird auch mal konfigurierbar
	 * werden") -- als Response-Header statt Body-Feld, damit die Antwort
	 * selbst ein einfaches Array bleibt. `null`, falls der Header fehlt
	 * (ältere/andere Serverversion), der Client zeigt dann einfach nichts an.
	 */
	finishedHistoryHours: number | null;
	/**
	 * Zusätzliche Zeilenobergrenze für denselben Verlauf (`FINISHED_HISTORY_LIMIT`
	 * in orderStatus.ts, ergänzt 2026-08-09 per Stresstest-Fund -- ohne das
	 * konnte die Antwort bei sehr hohem Durchsatz auf über 1 MB anwachsen).
	 * `null` unter denselben Bedingungen wie `finishedHistoryHours`.
	 */
	finishedHistoryLimit: number | null;
	/**
	 * Wie viele offene/in Arbeit befindliche Positionen es insgesamt gibt --
	 * der Server liefert je Station nur die ältesten `openLinesLimit`
	 * (`OPEN_LINES_LIMIT` in orderStatus.ts, Lasttest 2026-10-29). `null`
	 * bei einer älteren Serverversion ohne Deckel.
	 */
	openLinesTotal: number | null;
	openLinesLimit: number | null;
}

/** Supervisions-Kennung "alle" (Ebene 11) -- kein echter Stations-Datensatz, sondern der Sonderwert, mit dem `fetchStationLines` auf die Alle-Stationen-Route umleitet. */
export const SUPERVISION_STATION_ID = 'alle';

function parseIntHeader(res: Response, name: string): number | null {
	const value = res.headers.get(name);
	const n = value !== null && value !== '' ? Number(value) : NaN;
	return Number.isFinite(n) ? n : null;
}

export async function fetchStationLines(stationId: string): Promise<StationLinesResult> {
	const url =
		stationId === SUPERVISION_STATION_ID
			? `${apiBase}/stations/open-lines/all`
			: `${apiBase}/stations/${stationId}/open-lines`;
	const res = await fetchWithTimeout(url);
	if (!res.ok) throw new Error(`${t('fehler.stationsdatenLaden')} (${res.status})`);
	const finishedHistoryHours = parseIntHeader(res, 'X-Finished-History-Hours');
	const finishedHistoryLimit = parseIntHeader(res, 'X-Finished-History-Limit');
	const openLinesTotal = parseIntHeader(res, 'X-Open-Lines-Total');
	const openLinesLimit = parseIntHeader(res, 'X-Open-Lines-Limit');
	const lines: StationLine[] = await res.json();
	return { lines, finishedHistoryHours, finishedHistoryLimit, openLinesTotal, openLinesLimit };
}

/**
 * Trägt (falls vom Server mitgeliefert) die konkrete Zeile, die eine
 * Aktion hat scheitern lassen (hands-on gemeldet, 2026-08-05, per HAR
 * belegt: ein 409 "bereits abgeschlossen" landete bisher nur als
 * allgemeiner Banner oben auf der Seite -- bei vielen offenen Positionen
 * war nicht erkennbar, welche gemeint war). Bei einer Batch-Aktion ist es
 * die eine Zeile, die den ganzen Batch hat scheitern lassen (printLines()
 * bricht beim ersten Fehler ab, siehe printLine.ts auf dem Server).
 */
export class LineActionError extends Error {
	readonly lineId?: string;
	constructor(message: string, lineId?: string) {
		super(message);
		this.lineId = lineId;
	}
}

async function throwLineActionError(res: Response, fallback: string): Promise<never> {
	const body = await res.json().catch(() => null);
	throw new LineActionError(body?.message ?? `${fallback} (${res.status})`, body?.lineId);
}

export async function setLineStatus(lineId: string, status: LineStatus): Promise<void> {
	const res = await fetchWithTimeout(`${apiBase}/order-lines/${lineId}`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ status })
	});
	if (!res.ok) await throwLineActionError(res, t('station.statusFehler'));
}

/**
 * Mehrere Zeilen in einer Aktion auf einen Status setzen (v. a. "alle N
 * zurückholen" bei einer Batch-Gruppe) -- eine Transaktion/ein SSE-Event
 * serverseitig statt N einzelner `setLineStatus`-Aufrufe, die sonst bei
 * einer großen Gruppe ebenso viele fast gleichzeitige Reloads auf jedem
 * verbundenen Client auslösen (hands-on gemeldet, 2026-08-04, per HAR
 * gemessen: >200 Ladungen in ~3s).
 */
export async function setLineStatusBatch(lineIds: string[], status: LineStatus): Promise<void> {
	const res = await fetchWithTimeout(`${apiBase}/order-lines/status-batch`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ lineIds, status })
	});
	if (!res.ok) await throwLineActionError(res, t('station.statusFehler'));
}

export type PrintScope = 'one' | 'all';

/**
 * "Bon drucken" an der Station (Ebene 7/8) — schließt die Position direkt
 * ab, kein separater "gestartet"-Zwischenschritt mehr nötig. Nur der
 * Workflow-Effekt (Status/Zähler serverseitig), noch kein echter
 * ESC/POS-Druckaufruf (siehe printLine.ts). `scope: 'one'` druckt/schließt
 * bei einer mengenbasierten Position (z. B. "3× Pommes") nur eine Einheit
 * ab, der Rest bleibt offen; `'all'` immer die ganze Zeile.
 */
export async function printLine(lineId: string, scope: PrintScope): Promise<void> {
	const res = await fetchWithTimeout(`${apiBase}/order-lines/${lineId}/print`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ scope })
	});
	if (!res.ok) await throwLineActionError(res, t('station.druckenFehler'));
}

/**
 * Bon einer BEREITS abgeschlossenen Position neu einreihen -- der Ausweg aus
 * "nicht gedruckt" (hands-on gemeldet, 2026-08-11: "ein retry wird mir nicht
 * möglich sein?").
 *
 * Bewusst nicht `printLine`: das schließt die Position ab und scheitert bei
 * einer schon abgeschlossenen. Hier ändert sich der Status nicht, es entsteht
 * nur ein neuer Druckauftrag.
 */
export async function reprintLine(lineId: string): Promise<void> {
	const res = await fetchWithTimeout(`${apiBase}/order-lines/${lineId}/reprint`, { method: 'POST' });
	if (!res.ok) await throwLineActionError(res, t('station.nachdruckFehler'));
}

/**
 * Mehrere Positionen als eine Aktion drucken/abschließen ("Alle Bons
 * drucken" pro Tisch, "alle" pro Produktgruppe in "Insgesamt herzustellen")
 * — eine Server-Transaktion für alle Zeilen statt einem Request pro Zeile,
 * damit sie sich beim gruppierten Zurückholen in "Zuletzt fertig" wieder als
 * zusammengehörig erkennen lassen (identischer finished_at-Zeitstempel,
 * siehe printLine.ts auf dem Server).
 */
export async function printLinesBatch(lineIds: string[], scope: PrintScope): Promise<void> {
	const res = await fetchWithTimeout(`${apiBase}/order-lines/print-batch`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ lineIds, scope })
	});
	if (!res.ok) await throwLineActionError(res, t('station.druckenFehler'));
}

/**
 * Bleibt immer möglich, auch nach der Freigabe an die Station (Ebene 1) —
 * gibt bei Bedarf serverseitig den Bestand zurück (apps/server/src/orders/cancelLine.ts).
 */
export async function cancelLine(lineId: string): Promise<void> {
	const res = await fetchWithTimeout(`${apiBase}/order-lines/${lineId}/cancel`, { method: 'POST' });
	if (!res.ok) throw new Error(`${t('tisch.stornierenFehler')} (${res.status})`);
}

export interface LineEdit {
	note: string | null;
	priceOverride: number | null;
}

/**
 * Echtes In-Place-Bearbeiten einer bereits gesendeten, noch nicht
 * freigegebenen Position (Ebene 1) — im Unterschied zu `cancelLine` nur
 * innerhalb des Änderungsfensters möglich, siehe `isBeforeRelease` in
 * `orderStatus.ts`. Kein `qty`-Feld mehr (2026-08-04): seit jede bestellte
 * Einheit eine eigene Zeile ist (bookOrder.ts), ist "eine Einheit weniger"
 * jetzt `cancelLine`, "eine Einheit mehr" ein normaler Nachbestellvorgang.
 * Gibt bei Ablehnung (schon freigegeben/gestartet) die konkrete Server-
 * Meldung weiter statt nur des Statuscodes — der Grund ist hier wichtig
 * genug, um ihn dem Kellner zu zeigen, nicht nur "hat nicht geklappt".
 */
export async function editLine(lineId: string, edit: LineEdit): Promise<void> {
	const res = await fetchWithTimeout(`${apiBase}/order-lines/${lineId}/edit`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(edit)
	});
	if (!res.ok) {
		const body = await res.json().catch(() => null);
		throw new Error(body?.message ?? `${t('tisch.bearbeitenFehler')} (${res.status})`);
	}
}

export interface BillLine {
	lineId: string;
	name: string;
	unitPrice: number;
	/** Noch nicht bezahlte Menge dieser Zeile — eine Zeile kann in mehreren Vorgängen (Teilbeträgen) bezahlt werden. */
	openQty: number;
	total: number;
}

export interface TableBill {
	tableId: string;
	tableLabel: string;
	lines: BillLine[];
	total: number;
}

/** Grundlage für den Zahldialog (Ebene 1) — Summe der aktuell offenen, unbezahlten Positionen eines Tisches. */
export async function fetchTableBill(tableId: string): Promise<TableBill> {
	const res = await fetchWithTimeout(`${apiBase}/tables/${tableId}/bill`);
	if (!res.ok) throw new Error(`${t('fehler.rechnungLaden')} (${res.status})`);
	return res.json();
}

export interface PaymentSelection {
	lineId: string;
	qty: number;
}

export interface PaymentResult {
	amount: number;
	tipAmount: number;
}

/**
 * "Als bezahlt markieren" — kassiert eine konkrete Auswahl an
 * Positionen/Mengen (Ebene 1): Teilbeträge sind möglich,
 * nicht nur die ganze Rechnung auf einmal. Trinkgeld gehört zu diesem einen
 * Kassiervorgang.
 *
 * `paymentId` erzeugt der Aufrufer EINMAL je Kassiervorgang und schickt sie
 * bei einem erneuten Versuch unverändert wieder mit: Kam die erste Anfrage
 * an und nur die Antwort nicht zurück (Zeitüberschreitung), bucht der Server
 * dann nicht ein zweites Mal. Wer kassiert hat, nimmt der Server aus dem
 * Token -- deshalb kein Name mehr im Body.
 */
export async function payTable(
	paymentId: string,
	tableId: string,
	lines: PaymentSelection[],
	tipAmount: number
): Promise<PaymentResult> {
	const res = await fetchWithTimeout(`${apiBase}/tables/${tableId}/pay`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ id: paymentId, lines, tipAmount })
	});
	if (!res.ok) {
		const body = await res.json().catch(() => null);
		throw new Error(body?.message ?? `${t('fehler.bezahlen')} (${res.status})`);
	}
	return res.json();
}

export interface TableOverview {
	/** Noch nicht bezahlter Betrag — Direktzugriff aus dem Sitzplan (Ebene 1). */
	openTotal: number;
	/** Anzahl Positionen, die noch in Bearbeitung sind (offen/in_arbeit) — unabhängig vom Bezahlstatus. */
	activeCount: number;
}

/** Auf-einen-Blick-Übersicht für die Tischliste (Ebene 1) — für alle Tische auf einmal. */
export async function fetchTableOverview(): Promise<Record<string, TableOverview>> {
	const res = await fetchWithTimeout(`${apiBase}/tables/overview`);
	if (!res.ok) throw new Error(`${t('fehler.tischuebersichtLaden')} (${res.status})`);
	const body = await res.json();
	return body.overview;
}

// Sofortabrechnung ist seit Ebene 11 eine globale Event-Einstellung (siehe
// $lib/admin/api.ts saveEvent) statt eines Tisch-Flags -- kein
// setTableBillingMode mehr.

/**
 * Zustand des Druckers dieser Ausgabestelle (Ebene 8, hands-on 2026-08-10).
 * Grundlage für die Warnung an der Station: ein Druck gilt schon als
 * erfolgreich, sobald das Betriebssystem den Auftrag angenommen hat -- ist
 * der Drucker aus oder ohne Papier, fehlen die Bons still. Der lokale
 * Druck-Agent erkennt das und meldet es; hier wird es abgeholt.
 */
export interface StationPrinterStatus {
	id: string;
	name: string;
	lastError: string | null;
	lastErrorAt: number | null;
	/**
	 * Ab diesem Zeitpunkt würde nachgedruckt. Kommt vom Server, weil das
	 * Fenster bewusst VOR der Fehlermeldung beginnt -- betroffen sind die
	 * Bons, die kurz vor dem Bemerken noch als gedruckt verbucht wurden.
	 */
	reprintSince: number | null;
	/** Bons in diesem Fenster -- genau die käme ein Nachdruck erneut. */
	affectedJobs: number;
}

export async function fetchStationPrinterStatus(stationId: string): Promise<StationPrinterStatus | null> {
	const res = await fetchWithTimeout(`${apiBase}/stations/${stationId}/printer-status`);
	if (!res.ok) return null;
	const data = (await res.json()) as { printer: StationPrinterStatus | null };
	return data.printer;
}

/** Reiht die Bons aus dem Problemzeitraum erneut ein. */
export async function reprintSince(printInstanceId: string, since: number): Promise<number> {
	const res = await fetchWithTimeout(`${apiBase}/print-instances/${printInstanceId}/reprint`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ since })
	});
	if (!res.ok) throw new Error(`${t('station.nachdruckFehler')} (${res.status})`);
	const data = (await res.json()) as { reprinted: number };
	return data.reprinted;
}

/**
 * Hängt Positionen an eine bereits gesendete Bestellung an -- der
 * Ersatzartikel für etwas Ausverkauftes (hands-on gewünscht, 2026-08-13:
 * "ein ersatzartikel soll - wenn möglich - der selben bestellung zugeordnet
 * werden können").
 *
 * Bewusst NICHT über die Outbox: die ist für den Weg vom Warenkorb zum
 * Server da, mit unbegrenztem Retry. Hier steht die Bedienung vor dem Gast
 * und braucht sofort eine Antwort -- vor allem, weil auch der Ersatz
 * ausverkauft sein kann und dann eine neue Entscheidung fällig ist.
 */
export async function appendOrderLines(
	orderId: string,
	lines: { lineId: string; productId: string; name: string; price: number; qty: number; note?: string | null }[]
): Promise<{ lineId: string; result: 'gebucht' | 'ausverkauft' }[]> {
	const res = await fetchWithTimeout(`${apiBase}/orders/${orderId}/lines`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			lines: lines.map((l) => ({
				id: l.lineId,
				productId: l.productId,
				name: l.name,
				price: l.price,
				qty: l.qty,
				note: l.note ?? null
			}))
		})
	});
	if (!res.ok) {
		const body = await res.json().catch(() => null);
		throw new Error(body?.message ?? `${t('ausverkauft.ersatzFehler')} (${res.status})`);
	}
	const data = (await res.json()) as { lines: { lineId: string; result: 'gebucht' | 'ausverkauft' }[] };
	return data.lines;
}
