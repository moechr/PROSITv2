import type { PoolClient } from 'pg';
import { publishAfterCommit } from '../events/bus.js';
import { resolveLeafIngredientIds } from './bookOrder.js';
import { enqueueStornoTickets } from '../printing/enqueuePrintJob.js';
import { m, UebersetzbarerFehler } from '../i18n/meldungen.js';

export class LineNotFoundError extends UebersetzbarerFehler {
	readonly lineId: string;

	constructor(lineId: string) {
		super(m('position.unbekannt', { position: lineId }));
		this.lineId = lineId;
	}
}

export class AlreadyServedError extends UebersetzbarerFehler {
	constructor() {
		super(m('position.schonServiert'));
	}
}

/**
 * Stornieren bleibt immer möglich (Ebene 1/OrderSprinter-Vorbild: nach
 * Freigabe an die Station ist "ändern" nicht mehr möglich, "stornieren"
 * schon) — der einzige Unterschied vor/nach Freigabe ist, ob die Station
 * die Position je gesehen hat (siehe orderStatus.ts open-lines-Query), nicht
 * ob der Storno hier erlaubt ist.
 *
 * `for update` sperrt die Zeile, bevor über den Bestand entschieden wird —
 * derselbe Grund wie beim Buchen in bookOrder.ts: ein Storno und ein
 * gleichzeitiges Stornieren derselben Position dürfen den Bestand nicht
 * doppelt zurückbuchen.
 */
export async function cancelLine(client: PoolClient, lineId: string): Promise<void> {
	const { rows } = await client.query<{ product_id: string; qty: number; result: string; status: string }>(
		'select product_id, qty, result, status from order_lines where id = $1 for update',
		[lineId]
	);
	const line = rows[0];
	if (!line) throw new LineNotFoundError(lineId);
	if (line.status === 'storniert') return; // idempotent
	if (line.status === 'serviert') throw new AlreadyServedError();

	// Nur zurückbuchen, was beim Bestellen tatsächlich abgebucht wurde —
	// eine 'ausverkauft'-Zeile hat nie etwas dekrementiert.
	if (line.result === 'gebucht') {
		const leafIds = await resolveLeafIngredientIds(client, line.product_id);
		// Erst in fester Reihenfolge sperren, wie bookOrder.ts -- ein UPDATE über
		// mehrere Zeilen sperrt sonst in Zufallsreihenfolge.
		await client.query('select id from products where id = any($1::uuid[]) and stock is not null order by id for no key update', [leafIds]);
		await client.query('update products set stock = stock + $2 where id = any($1::uuid[]) and stock is not null', [
			leafIds,
			line.qty
		]);
	}

	await client.query("update order_lines set status = 'storniert', cancelled_at = now() where id = $1", [lineId]);

	// Arbeitsbon zurückziehen oder widerrufen (Migration 0025): liegt er noch
	// in der Warteschlange, wird er entfernt -- es kam nie Papier heraus. War
	// er schon gedruckt, hängt der Zettel in der Küche und verschwindet nicht
	// dadurch, dass jemand am Handy storniert; dann geht ein Storno-Bon
	// hinterher (hands-on, 2026-08-12).
	await enqueueStornoTickets(client, lineId);

	publishAfterCommit(client, { type: 'orders' });
	if (line.result === 'gebucht') publishAfterCommit(client, { type: 'menu' });
}
