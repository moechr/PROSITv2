import type { Product } from './catalog.svelte';
import { newId } from './id';
import { appendOrderLines } from './orderstate/api';
import { outbox } from './outbox/outbox.svelte';
import type { OrderLine } from './outbox/types';

/**
 * Ersatz für eine ausverkaufte Position buchen -- an derselben Bestellung
 * (hands-on gewünscht, 2026-08-13).
 *
 * Liegt bewusst hier und nicht in einer der beiden Ansichten: der Ausweg
 * wird an zwei Stellen angeboten (Popup im Moment der Ablehnung und später
 * in "Meine Bestellungen"), und beide müssen sich exakt gleich verhalten --
 * vor allem darin, wann die ausverkaufte Position als erledigt gilt.
 *
 * Der Ersatz kann seinerseits ausverkauft sein. Dann bleibt die ursprüngliche
 * Position ausdrücklich offen: die Aufgabe ist nicht erledigt, nur weil
 * jemand etwas angetippt hat.
 */
export type ErsatzErgebnis =
	| { ok: true; produktName: string }
	| { ok: false; grund: 'ausverkauft'; produktName: string }
	| { ok: false; grund: 'fehler'; fehler: unknown };

export async function bucheErsatz(
	orderId: string,
	ersetzt: Pick<OrderLine, 'lineId' | 'qty' | 'note'>,
	product: Product
): Promise<ErsatzErgebnis> {
	try {
		const [ergebnis] = await appendOrderLines(orderId, [
			{
				lineId: newId(),
				productId: product.id,
				name: product.name,
				price: product.price,
				qty: ersetzt.qty,
				// Der Sonderwunsch gehört zum Gast, nicht zum Artikel -- "ohne
				// Zwiebeln" gilt auch für das, was er stattdessen bekommt.
				note: ersetzt.note ?? null
			}
		]);
		if (ergebnis?.result === 'ausverkauft') {
			return { ok: false, grund: 'ausverkauft', produktName: product.name };
		}
		// Erst jetzt ist die ausverkaufte Position erledigt.
		await outbox.dismissLine(orderId, ersetzt.lineId);
		return { ok: true, produktName: product.name };
	} catch (fehler) {
		return { ok: false, grund: 'fehler', fehler };
	}
}
