import type { PoolClient } from 'pg';
import { publishAfterCommit } from '../events/bus.js';
import { updateAvgPrepTime } from '../menu/avgPrepTime.js';
import { enqueuePrintJob } from '../printing/enqueuePrintJob.js';
import { LineNotFoundError } from './cancelLine.js';
import { m, UebersetzbarerFehler } from '../i18n/meldungen.js';

export class NotPrintableError extends UebersetzbarerFehler {
	/** Welche Zeile das Problem hat -- v. a. für printLines() (Batch) wichtig: nur so lässt sich die eine Position, die den ganzen Batch scheitern lässt, in der UI konkret benennen statt nur "irgendwas ging schief". */
	readonly lineId: string;

	constructor(lineId: string) {
		super(m('position.schonAbgeschlossen'));
		this.lineId = lineId;
	}
}

export type PrintScope = 'one' | 'all';

/**
 * "Bon drucken" an der Station (Ebene 7/8) schließt die Position direkt ab —
 * ein eigener "gestartet"-Zwischenschritt bringt keinen Mehrwert, wenn der
 * Druck ohnehin der Abschluss ist (siehe die entsprechende Backlog-Notiz).
 * Nur der Workflow-Effekt ist umgesetzt (Status/Zähler), kein echter
 * ESC/POS-Druckaufruf — die lokale Druckanbindung ist ein separater,
 * bewusst zurückgestellter Schritt (Ebene 8).
 *
 * `scope: 'one'` druckt/schließt nur eine Einheit einer mengenbasierten
 * Position ab (z. B. "3× Pommes" → 2× bleibt offen, 1× wird als eigene,
 * fertige Zeile abgespalten) statt zwingend die ganze Zeile — Auflösung der
 * lange offenen Backlog-Frage "mehrere gleiche Positionen einzeln
 * abarbeitbar". Bei `qty <= 1` verhält sich `scope: 'one'` wie `'all'`,
 * es gibt nichts abzuspalten.
 *
 * `for update` sperrt die Zeile, bevor über Menge/Status entschieden wird —
 * dasselbe Muster wie beim Buchen/Stornieren/Bearbeiten.
 */
async function applyPrint(client: PoolClient, lineId: string, scope: PrintScope): Promise<void> {
	const { rows } = await client.query<{
		qty: number;
		status: string;
		order_id: string;
		product_id: string;
		product_name: string;
		unit_price: string;
		note: string | null;
		price_override: string | null;
		result: string;
	}>(
		`select qty, status, order_id, product_id, product_name, unit_price, note, price_override, result
		from order_lines where id = $1 for update`,
		[lineId]
	);
	const line = rows[0];
	if (!line) throw new LineNotFoundError(lineId);
	if (line.status === 'fertig' || line.status === 'serviert' || line.status === 'storniert') {
		throw new NotPrintableError(lineId);
	}

	let finishedLineId: string;
	if (scope === 'all' || line.qty <= 1) {
		await client.query(
			`update order_lines
			set status = 'fertig', finished_at = now(), printed_at = now(), printed_count = printed_count + 1
			where id = $1`,
			[lineId]
		);
		finishedLineId = lineId;
	} else {
		await client.query('update order_lines set qty = qty - 1 where id = $1', [lineId]);
		const { rows: inserted } = await client.query<{ id: string }>(
			`insert into order_lines
				(id, order_id, product_id, product_name, unit_price, qty, note, price_override, result,
				 status, finished_at, printed_at, printed_count)
			values
				(gen_random_uuid(), $1, $2, $3, $4, 1, $5, $6, $7, 'fertig', now(), now(), 1)
			returning id`,
			[line.order_id, line.product_id, line.product_name, line.unit_price, line.note, line.price_override, line.result]
		);
		finishedLineId = inserted[0].id;
	}

	// Ebene 7 ("geschätzte Wartezeit pro Gericht") + Ebene 8 (Druck-Warteschlange)
	// -- beides additiv zum eigentlichen Workflow-Abschluss oben, kein Effekt
	// auf dessen Erfolg/Misserfolg. Dieselbe Transaktion, damit ein Rollback
	// (z. B. bei einem gleichzeitigen Konflikt) auch diese beiden mitnimmt.
	await updateAvgPrepTime(client, line.product_id, line.order_id);
	await enqueuePrintJob(client, finishedLineId, line.product_id);
}

export async function printLine(client: PoolClient, lineId: string, scope: PrintScope): Promise<void> {
	await applyPrint(client, lineId, scope);
	publishAfterCommit(client, { type: 'orders' });
}

/**
 * Mehrere Positionen als eine Aktion abschließen ("Alle Bons drucken" für
 * einen Tisch, oder "alle" für eine Produktgruppe in "Insgesamt
 * herzustellen") — bewusst EINE Transaktion für alle Zeilen, nicht ein
 * Request pro Zeile: Postgres' `now()` liefert innerhalb einer Transaktion
 * für jeden Aufruf denselben Wert, alle so abgeschlossenen Zeilen bekommen
 * also exakt denselben `finished_at`-Zeitstempel. Das ist die Grundlage für
 * das gruppierte Zurückholen in "Zuletzt fertig" (Ebene 7) — der Client
 * gruppiert dort per exakt gleichem `finishedAt`, ohne dass es dafür eine
 * eigene Batch-ID/Spalte braucht.
 */
export async function printLines(client: PoolClient, lineIds: string[], scope: PrintScope): Promise<void> {
	// Die Positionen selbst sperrt applyPrint einzeln in Abschlussreihenfolge,
	// das Kassieren dieselben Zeilen nach ID sortiert (payTable.ts). Also auch
	// hier erst alle in fester Reihenfolge -- und vor den Produkten, wie überall.
	await client.query('select id from order_lines where id = any($1::uuid[]) order by id for update', [lineIds]);

	// Jede Position schreibt die Zubereitungszeit an ihrem Produkt fort
	// (updateAvgPrepTime) und sperrt dabei die Produktzeile -- in der
	// Reihenfolge, in der die Station abschließt. Eine gleichzeitige Bestellung
	// sperrt dieselben Zeilen nach ID sortiert (bookOrder.ts); unterschiedliche
	// Reihenfolgen führten im Langlauf (2026-10-29) zu Deadlocks. Deshalb alle
	// betroffenen Produkte vorab in derselben Reihenfolge sperren.
	//
	// `for no key update`, nicht `for update`: Jede neue Bestellzeile hält über
	// ihren Fremdschlüssel eine `key share`-Sperre auf ihr Produkt, und zwar in
	// der Reihenfolge, in der getippt wurde. `for update` wartet darauf, und im
	// zweiten Langlauf (2026-10-29) liefen so Abschluss und Bestellung erneut
	// über Kreuz. `for no key update` verträgt sich mit `key share` -- und ist
	// genau die Sperre, die das UPDATE der Zubereitungszeit ohnehin nimmt.
	await client.query(
		`select id from products where id in (select product_id from order_lines where id = any($1::uuid[])) order by id for no key update`,
		[lineIds]
	);
	for (const lineId of lineIds) await applyPrint(client, lineId, scope);
	publishAfterCommit(client, { type: 'orders' });
}
