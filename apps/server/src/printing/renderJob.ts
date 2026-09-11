import type { EscPosOp } from './escpos.js';
import { loadReceiptData, renderReceipt } from './renderReceipt.js';
import {
	loadSammelData,
	loadTicketData,
	renderSammel,
	renderTicket,
	type BonSettings,
	type Queryable
} from './renderTicket.js';

/** Eine Zeile aus `print_jobs`, soweit fürs Rendern gebraucht. */
export interface PrintJobRow {
	id: string;
	order_line_id: string | null;
	order_id: string | null;
	station_id: string | null;
	kind: string;
	/** Nur 'sammel' (Migration 0048): die Positionen auf diesem Zettel. */
	order_line_ids?: string[] | null;
}

/**
 * Rendert einen Job aus der Warteschlange zu ESC/POS-Operationen -- die eine
 * Stelle, an der die Verzweigung nach `kind` passiert:
 *
 * - 'ticket'  = Bon einer einzelnen Position -- je nach Stationsmodus beim
 *               Eintreffen (Arbeitsbon) oder beim Abschließen (Laufzettel),
 *               Datenquelle `loadTicketData`.
 * - 'storno'  = Widerruf eines schon gedruckten Arbeitsbons (Migration
 *               0025). Gleiche Daten wie 'ticket', nur deutlich als Storno
 *               ausgezeichnet -- er landet auf demselben Stapel.
 * - 'receipt' = Abholschein einer ganzen Bestellung (Kassieren an der
 *               POS-Kasse), Datenquelle `loadReceiptData`; `station_id`
 *               entscheidet, ob auf eine Ausgabestelle gefiltert wird.
 * - 'sammel'  = Sammelzettel eines Direktverkaufs (Migration 0048): mehrere
 *               Positionen einer Bestellung für EINE Station auf einem
 *               Arbeitsbon, Datenquelle `loadSammelData`.
 *
 * Bewusst hier statt in `routes/printing.ts`: seit es neben dem Poll-Endpunkt
 * auch den serverseitigen Spooler (`spooler.ts`, transport='network') gibt,
 * brauchen ZWEI Aufrufer exakt dieselbe Verzweigung -- doppelt gepflegt
 * würde früher oder später einer der beiden einen neuen `kind`-Wert
 * verpassen.
 *
 * `null` heißt "zu diesem Job gibt es keine Daten mehr" (Position/Bestellung
 * inzwischen gelöscht -- sollte praktisch nie vorkommen); Aufrufer
 * überspringen den Job dann, statt zu crashen.
 */
export async function renderJob(
	client: Queryable,
	job: PrintJobRow,
	settings: BonSettings
): Promise<EscPosOp[] | null> {
	if (job.kind === 'receipt') {
		if (!job.order_id) return null;
		const data = await loadReceiptData(client, job.order_id, job.station_id);
		return data ? renderReceipt(data, settings) : null;
	}

	if (job.kind === 'sammel') {
		if (!job.order_id || !job.order_line_ids?.length) return null;
		const data = await loadSammelData(client, job.order_id, job.station_id, job.order_line_ids);
		return data ? renderSammel(data, settings) : null;
	}

	if (!job.order_line_id) return null;
	const data = await loadTicketData(client, job.order_line_id, job.station_id);
	return data ? renderTicket(data, settings, job.kind === 'storno') : null;
}

/** Spaltenliste für `print_jobs`-Abfragen, die anschließend `renderJob()` füttern. */
export const PRINT_JOB_COLUMNS = 'id, order_line_id, order_id, station_id, kind, order_line_ids';
