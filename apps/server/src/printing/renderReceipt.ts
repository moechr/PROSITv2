import type { BonPosten } from './bonBlocks.js';
import type { EscPosOp } from './escpos.js';
import {
	abholscheinBloecke,
	ladePosten,
	renderBon,
	shortLineId,
	type BonSettings,
	type Queryable
} from './renderTicket.js';
import { bonText } from './bonTexte.js';

/**
 * Abholschein bei Zahlung an der POS-Kasse (Ebene 11, hands-on gemeldet,
 * 2026-08-10: "Per option in der verwaltung soll es auf jedenfall möglich
 * sein, dass an der POS-Kasse direkt die Abholscheine gedruckt werden
 * können. pro Abholstation dann ein bon - oder auch nur einer
 * (konfigurierbar)"). Anders als `renderTicket.ts`s Ein-Positionen-Bon
 * (eine Zeile = ein Arbeitsbon an der Station bei Fertigstellung) gehört
 * ein Abholschein zu einer GANZEN Bestellung -- mehrere Positionen auf
 * einem Bon, ausgelöst beim Kassieren, nicht beim Fertigstellen.
 *
 * `print_jobs.kind = 'receipt'` war seit Migration 0007 vorbereitet, aber
 * nie verdrahtet ("der Zahldialog löst noch keinen Druck aus") -- das hier
 * ist das Fertigbauen, kein neues Konzept. Siehe `enqueuePrintJob.ts`s
 * `enqueueReceiptJobs()` für den Auslöser (payTable.ts, nur für
 * Direktverkauf-Tische) und `routes/printing.ts` für die
 * Kind-Verzweigung beim Abrufen der Warteschlange.
 *
 * Seit Migration 0048 kein fest verdrahtetes Layout mehr, sondern ein
 * eigenes im Bon-Baukasten (hands-on: "der dv bon soll ein eigenes layout
 * bekommen" -- auf Rückfrage ausdrücklich auch dieser Zettel). Der Standard
 * übernimmt, was die alten Schalter hier regelten, siehe
 * `abholscheinBloecke()`.
 */

export interface ReceiptLine {
	productName: string;
	note: string | null;
	unitPrice: number;
	/** Wie oft dieselbe Variante (Produkt + Sonderwunsch + Preis) im Bon vorkommt -- order_lines hat pro Einheit eine eigene Zeile (qty immer 1, siehe bookOrder.ts), hier zur Anzeige wieder zusammengefasst. */
	qty: number;
	/** Zutaten eines zusammengestellten Getränks, bereits als "  + 2x Rum" formatiert (Migration 0037). */
	zutaten?: string[];
}

export interface ReceiptData {
	/** Bon-/Ticketnummer (z. B. "DV-9013") -- dieselbe Anzeige wie am POS-Kasse-Bildschirm und an den Ausgabestellen. */
	ticketLabel: string;
	/** Name der Ausgabestelle im Modus "pro Ausgabestelle" -- null im Modus "Einzelbon" (dann stehen alle Positionen der Bestellung drauf, unabhängig von der Station). */
	stationName: string | null;
	lines: ReceiptLine[];
	total: number;
	waiterName: string | null;
	createdAt: Date;
	/** Kurzkennung der Bestellung (#A3F2) -- für die Bausteine "Kennung", QR- und Strichcode. */
	shortOrderId?: string;
}

/**
 * Lädt alles für einen Abholschein zu einer Bestellung -- optional auf eine
 * Station gefiltert (Modus "pro Ausgabestelle": nur Positionen, deren
 * Produkt dieser Station zugeordnet ist, über `product_stations`, exakt
 * dieselbe m:n-Zuordnung wie `enqueuePrintJob.ts`). `stationId = null`
 * liefert alle Positionen (Modus "Einzelbon").
 */
export async function loadReceiptData(client: Queryable, orderId: string, stationId: string | null): Promise<ReceiptData | null> {
	const { rows: orderRows } = await client.query<{ table_label: string; waiter_name: string | null; created_at: Date }>(
		`select t.display_name as table_label, o.waiter_name, o.created_at
		from orders o
		join tables t on t.id = o.table_id
		where o.id = $1`,
		[orderId]
	);
	const order = orderRows[0];
	if (!order) return null;

	let stationName: string | null = null;
	if (stationId) {
		const { rows: stationRows } = await client.query<{ name: string }>('select name from stations where id = $1', [stationId]);
		stationName = stationRows[0]?.name ?? null;
	}

	const posten = await ladePosten(client, { orderId, stationId });
	const lines = posten.map((p) => ({
		productName: p.name,
		note: p.anmerkung,
		// Einzelpreis zurückgerechnet -- zusammengefasst wird nur, was denselben Preis hat.
		unitPrice: p.menge > 0 ? Math.round((p.betrag / p.menge) * 100) / 100 : 0,
		qty: p.menge,
		zutaten: p.zutaten
	}));

	return {
		ticketLabel: order.table_label,
		stationName,
		lines,
		total: posten.reduce((sum, p) => sum + p.betrag, 0),
		waiterName: order.waiter_name,
		createdAt: order.created_at,
		shortOrderId: shortLineId(orderId)
	};
}

/**
 * Baut die Befehlsliste für einen Abholschein (mehrere Positionen auf einem
 * Bon, im Unterschied zu `renderTicket()`s Ein-Positionen-Arbeitsbon).
 * Reine, testbare Funktion -- kein DB-/Netzwerkzugriff hier.
 */
export function renderReceipt(data: ReceiptData, settings: BonSettings): EscPosOp[] {
	const posten: BonPosten[] = data.lines.map((l) => ({
		name: l.productName,
		zutaten: l.zutaten ?? [],
		anmerkung: l.note,
		menge: l.qty,
		betrag: Math.round(l.qty * l.unitPrice * 100) / 100
	}));
	return renderBon(
		{
			tischLabel: data.ticketLabel,
			stationName: data.stationName,
			ohneStation: bonText(settings.language, 'alleAbholschein'),
			posten,
			// Auch ein Abholschein über genau ein Teil bleibt eine Liste mit
			// Menge: für den Gast ist "1x Bratwurst" ein Beleg, ein nackter
			// Artikelname sähe aus wie ein halber Zettel.
			einzel: null,
			waiterName: data.waiterName,
			kennungId: data.shortOrderId ?? '',
			orderedAt: data.createdAt,
			// Gedruckt wird er beim Kassieren -- also jetzt.
			printedAt: new Date()
		},
		abholscheinBloecke(settings),
		settings,
		false
	);
}
