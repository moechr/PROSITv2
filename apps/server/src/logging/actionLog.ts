import { createRotatingFileLog } from './rotatingFile.js';
import { ortsZeit } from '../zeit.js';

/**
 * Transaktions-/Handlungsprotokoll: WER hat WAS getan (Ebene 11, hands-on
 * nachgefragt 2026-08-18, als Reaktion auf das reine Server-Debug-Log --
 * "sollten da nicht eher die transaktionen der kellner und stationen
 * geloggt werden? wäre das im debug fall nicht interessanter?"). Zu Recht:
 * `fileLog.ts` deckt "ist das System okay" ab (HTTP/Fehler), aber ein Gast-
 * oder Kassenstreit vor Ort braucht eher "wer hat wann Tisch 7 bezahlt,
 * bevor die Reklamation kam" -- genau dafür ist dieses Log da.
 *
 * Eine Zeile pro Aktion, absichtlich knapp und für Menschen lesbar (kein
 * Payload-Dump wie im Server-Log) -- Zeit, Aktion, wer, worum es ging.
 * Dieselbe Rotation/Größenbegrenzung wie das Server-Log (siehe
 * rotatingFile.ts), eigene Datei (`actions.log`), damit die Handvoll
 * Transaktionen pro Minute nicht in der viel höherfrequenten HTTP-Zeilenflut
 * untergeht.
 *
 * Bewusst NUR die Aktionen, die an Geld/Bestand/Kundenerlebnis hängen und
 * sich eine Bedienung/Station hinterher fragen könnte ("wer hat das
 * storniert?") -- reine Lesezugriffe (GET-Routen) erzeugen keine Zeile,
 * das wäre wieder die HTTP-Flut, die dieses Log gerade vermeiden soll.
 */

const actionLog = createRotatingFileLog('actions.log', 5 * 1024 * 1024);

export type ActionType =
	| 'bestellt'
	| 'ersatz_angehaengt'
	| 'storniert'
	| 'bearbeitet'
	| 'fertig'
	| 'nachdruck'
	| 'druckauftraege_geloescht'
	| 'bezahlt';

export interface ActionLogFields {
	staff?: string | null;
	table?: string;
	product?: string;
	qty?: number;
	amount?: number;
	detail?: string;
}

/**
 * Aufrufstellen sind ausnahmslos die Routen-Handler NACH einem erfolgreichen
 * Commit (`commitAndPublish`/`await client.query('commit')`) -- nicht die
 * reinen DB-Funktionen selbst (bookOrder.ts & Co). Würde man dort loggen,
 * stünde eine Aktion im Protokoll, auch wenn die Transaktion hinterher vom
 * Aufrufer zurückgerollt wird (z. B. bei einem gleichzeitigen Konflikt) --
 * das Protokoll muss der tatsächlichen, dauerhaften Wahrheit entsprechen.
 */
export function logAction(type: ActionType, fields: ActionLogFields = {}): void {
	const parts: string[] = [type];
	if (fields.staff) parts.push(fields.staff);
	if (fields.table) parts.push(fields.table);
	if (fields.qty != null && fields.product) parts.push(`${fields.qty}× ${fields.product}`);
	else if (fields.product) parts.push(fields.product);
	if (fields.amount != null) parts.push(`${fields.amount.toFixed(2)} €`);
	if (fields.detail) parts.push(fields.detail);

	const line = `${ortsZeit()} ${parts.join(' · ')}\n`;
	actionLog.append(line);
}

/** Beide Generationen zusammen, ältere zuerst -- für den Download in der Verwaltung (siehe routes/backup.ts). */
export function readCombinedActionLog(): string {
	return actionLog.readCombined();
}
