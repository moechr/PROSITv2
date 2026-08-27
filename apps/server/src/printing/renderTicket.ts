import type { PoolClient } from 'pg';
import { zeichenProZeile, type EscPosOp, type Groesse, type Schriftart } from './escpos.js';
import { bloeckeLesen, bloeckeZuOps, standardBloecke, type BlockDaten, type BonBlock } from './bonBlocks.js';

/**
 * Reine Lesezugriffe hier brauchen keine Transaktion -- `Pool` selbst (jede
 * Abfrage holt/gibt automatisch eine eigene Verbindung zurück) reicht,
 * genauso wie ein expliziter `PoolClient` innerhalb einer laufenden
 * Transaktion (siehe printLine.ts). Beide erfüllen dieses schmale Interface.
 */
export type Queryable = Pick<PoolClient, 'query'>;

export interface TicketData {
	productName: string;
	/**
	 * Zusammenstellung eines gemischten Getränks (Migration 0037) -- leer bei
	 * jedem normalen Produkt. Erscheint unter dem Artikelnamen, siehe
	 * `artikelMitZutaten()` unten.
	 */
	components?: { name: string; qty: number }[];
	note: string | null;
	unitPrice: number;
	tableLabel: string;
	waiterName: string | null;
	shortLineId: string;
	/** Wann die Bestellung aufgegeben wurde (o.created_at) -- auf dem Bon von "gedruckt" unterschieden (hands-on gemeldet, 2026-08-05). */
	orderedAt: Date;
	/** Wann diese Position abgeschlossen/gedruckt wurde (ol.finished_at). Bei der Bon-Layout-Vorschau ohne echte Position: die aktuelle Zeit. */
	printedAt: Date | null;
}

export interface BonSettings {
	headerText: string;
	footerText: string;
	showPrices: boolean;
	showWaiter: boolean;
	/** Umlaute umschreiben statt auf die Zeichentabelle des Geräts zu vertrauen -- siehe escposText.ts. */
	asciiOnly: boolean;
	/** Papierbreite des Geräts -- bestimmt, wie lang eine Trennlinie sein darf (Migration 0028). */
	paperWidthMm: 58 | 80;
	/** Schrift A (Standard) oder B (schmal, ~ein Drittel mehr Zeichen je Zeile). */
	font: Schriftart;
	/** Zeichengröße der Kopfzeile (Tisch/Bon-Nummer), Vielfaches 1-3. */
	titleSize: Groesse;
	/** Zeichengröße des Artikelnamens, Vielfaches 1-3. */
	productSize: Groesse;
	showOrderedAt: boolean;
	showPrintedAt: boolean;
	/**
	 * Die Bausteinliste des Bons (Migration 0029) -- Reihenfolge und
	 * Darstellung jedes Elements. Leer heißt "noch nie bearbeitet"; dann
	 * baut `bonBloecke()` die Liste aus den alten Feldern, und der Zettel
	 * sieht aus wie vor dem Editor.
	 */
	blocks: BonBlock[];
}

export const DEFAULT_BON_SETTINGS: BonSettings = {
	headerText: '',
	footerText: 'Danke für den Besuch!',
	showPrices: true,
	showWaiter: true,
	// Sicher als Standard: lieber "Gruesse" als Buchstabensalat auf einem
	// Gerät, das die Zeichentabelle ignoriert.
	asciiOnly: true,
	paperWidthMm: 58,
	font: 'a',
	// Der Tisch groß, der Artikel in Grundgröße -- das entspricht dem Bon, wie
	// er vor dem Editor fest verdrahtet war.
	titleSize: 2,
	productSize: 1,
	showOrderedAt: true,
	showPrintedAt: true,
	blocks: []
};

/**
 * Die tatsächlich zu druckende Bausteinliste: entweder die im Editor
 * zusammengeklickte, oder -- solange niemand etwas umgestellt hat -- die aus
 * den früheren Einstellungen abgeleitete.
 */
export function bonBloecke(settings: BonSettings): BonBlock[] {
	if (settings.blocks.length > 0) return settings.blocks;

	const bloecke = standardBloecke(settings.headerText, settings.footerText);
	// Die alten Schalter wirken weiter, solange die Liste nicht bearbeitet
	// wurde -- sonst würde ein Update Zeilen zurückholen, die jemand bewusst
	// abgeschaltet hatte.
	return bloecke
		.filter((b) => (b.typ === 'preis' ? settings.showPrices : true))
		.filter((b) => (b.typ === 'bestellzeit' ? settings.showOrderedAt : true))
		.filter((b) => (b.typ === 'druckzeit' ? settings.showPrintedAt : true))
		.map((b) =>
			b.typ === 'tisch'
				? { ...b, groesse: settings.titleSize }
				: b.typ === 'artikel'
					? { ...b, groesse: settings.productSize }
					: b
		);
}

/**
 * Letzte 4 Zeichen der UUID, groß geschrieben -- identisch zur Client-Logik
 * in orderstate/orderStatus.ts (`shortLineId`). Serverseitig noch mal separat
 * gebaut statt geteilt importiert, weil Client/Server bewusst getrennte
 * Build-Ziele sind (kein gemeinsames Paket in diesem Projekt).
 */
function shortLineId(lineId: string): string {
	return lineId.replace(/-/g, '').slice(-4).toUpperCase();
}

/** Holt alles, was für einen Bon zu einer order_line-ID gebraucht wird, in einer Abfrage. */
export async function loadTicketData(client: Queryable, orderLineId: string): Promise<TicketData | null> {
	const { rows } = await client.query<{
		product_name: string;
		note: string | null;
		unit_price: string;
		table_label: string;
		waiter_name: string | null;
		id: string;
		ordered_at: Date;
		finished_at: Date | null;
	}>(
		`select ol.id, ol.product_name, ol.note, ol.unit_price, ol.finished_at,
			t.display_name as table_label, o.waiter_name, o.created_at as ordered_at
		from order_lines ol
		join orders o on o.id = ol.order_id
		join tables t on t.id = o.table_id
		where ol.id = $1`,
		[orderLineId]
	);
	const row = rows[0];
	if (!row) return null;

	// Zutaten getrennt nachladen statt per Join: Der Join oben liefert genau
	// eine Zeile, ein zusätzlicher 1:n-Join würde ihn vervielfachen und alle
	// übrigen Felder mit. Die Abfrage trifft nur die wenigen Zeilen, die
	// überhaupt Zutaten haben.
	const { rows: zutaten } = await client.query<{ name: string; qty: number }>(
		`select zutat.name, olc.qty from order_line_components olc
		 join products zutat on zutat.id = olc.ingredient_id
		 where olc.order_line_id = $1 order by zutat.name`,
		[orderLineId]
	);

	return {
		productName: row.product_name,
		components: zutaten,
		note: row.note,
		unitPrice: Number(row.unit_price),
		tableLabel: row.table_label,
		waiterName: row.waiter_name,
		shortLineId: shortLineId(row.id),
		orderedAt: row.ordered_at,
		printedAt: row.finished_at
	};
}

/** Nur 1-3 sind erlaubt (siehe Migration 0028) -- alles andere waere ein unbrauchbarer Bon. */
function klemmeGroesse(wert: number): Groesse {
	return wert === 3 ? 3 : wert === 2 ? 2 : 1;
}

export async function loadBonSettings(client: Queryable, eventId: string): Promise<BonSettings> {
	const { rows } = await client.query<{
		header_text: string;
		footer_text: string;
		show_prices: boolean;
		show_waiter: boolean;
		ascii_only: boolean;
		paper_width_mm: number;
		font: string;
		title_size: number;
		product_size: number;
		show_ordered_at: boolean;
		show_printed_at: boolean;
		blocks: unknown;
	}>(
		`select header_text, footer_text, show_prices, show_waiter, ascii_only,
		        paper_width_mm, font, title_size, product_size, show_ordered_at, show_printed_at, blocks
		 from bon_settings where event_id = $1`,
		[eventId]
	);
	const row = rows[0];
	if (!row) return DEFAULT_BON_SETTINGS;
	return {
		headerText: row.header_text,
		footerText: row.footer_text,
		showPrices: row.show_prices,
		showWaiter: row.show_waiter,
		asciiOnly: row.ascii_only,
		paperWidthMm: row.paper_width_mm === 80 ? 80 : 58,
		font: row.font === 'b' ? 'b' : 'a',
		titleSize: klemmeGroesse(row.title_size),
		productSize: klemmeGroesse(row.product_size)
		,
		showOrderedAt: row.show_ordered_at,
		showPrintedAt: row.show_printed_at,
		// NULL = noch nie im Editor bearbeitet; dann leitet bonBloecke() die
		// Liste aus den Feldern darüber ab.
		blocks: bloeckeLesen(row.blocks)
	};
}

/**
 * Datum + Uhrzeit statt nur Uhrzeit (hands-on gemeldet, 2026-08-05: "auf die
 * Bons soll noch das Bestell- und Druckdatum als Zeitstempel mit drauf") --
 * ein Vereinsfest kann sich über mehrere Tage erstrecken, eine reine Uhrzeit
 * wäre dann mehrdeutig.
 */
export function formatDateTime(ts: Date | null): string {
	if (!ts) return '';
	return ts.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/**
 * Baut die Befehlsliste für einen einzelnen Arbeitsbon (Ebene 7/8: eine
 * Position = ein Bon, kein Sammel-Kassenbon). Reine, testbare Funktion --
 * kein DB-/Netzwerkzugriff hier, das erledigen die Aufrufer oben.
 */
export function renderTicket(data: TicketData, settings: BonSettings, storno = false): EscPosOp[] {
	// Zeilenbreite aus Papier und Schrift -- daran hängen alle Trennlinien.
	const breite = zeichenProZeile(settings.paperWidthMm, settings.font);
	const linie: EscPosOp = { type: 'rule', breite };

	const ops: EscPosOp[] = [
		{ type: 'init' },
		{ type: 'font', value: settings.font },
		{ type: 'align', value: 'left' }
	];

	// Der Widerruf eines schon gedruckten Arbeitsbons (Migration 0025).
	// Ganz oben, doppelt groß und fett -- und ausdrücklich KEIN Baustein: er
	// landet auf demselben Stapel wie die echten Arbeitsbons und muss sich
	// beim Durchblättern auf einen Blick unterscheiden. Ein versehentlich
	// aus der Liste entfernter Storno-Hinweis wäre ein Zettel, der wie ein
	// Arbeitsauftrag aussieht.
	if (storno) {
		ops.push(
			{ type: 'align', value: 'center' },
			{ type: 'doubleSize', on: true },
			{ type: 'bold', on: true },
			{ type: 'text', value: '*** STORNO ***' },
			{ type: 'bold', on: false },
			{ type: 'doubleSize', on: false },
			{ type: 'text', value: 'Diese Position NICHT zubereiten' },
			{ type: 'align', value: 'left' },
			linie
		);
	}

	const daten: BlockDaten = {
		tisch: data.tableLabel,
		artikel: artikelMitZutaten(data),
		anmerkung: data.note ? `Anmerkung: ${data.note}` : null,
		preis: `${data.unitPrice.toFixed(2)} EUR`,
		// Kennung und Bedienung stehen zusammen auf einer Zeile -- so sah der
		// Bon vor dem Baukasten aus, und die Vorgabeliste soll ihn exakt
		// nachbilden. Wer den Namen allein und woanders haben will, nimmt
		// zusätzlich den Baustein "Bedienung allein" (dann steht er zweimal --
		// sichtbar in der Vorschau, also eine bewusste Entscheidung).
		kennung: [`#${data.shortLineId}`, settings.showWaiter && data.waiterName ? data.waiterName : null]
			.filter(Boolean)
			.join(' · '),
		bedienung: data.waiterName,
		bestellzeit: `bestellt ${formatDateTime(data.orderedAt)}`,
		druckzeit: `gedruckt ${formatDateTime(data.printedAt)}`,
		code: data.shortLineId
	};

	ops.push(...bloeckeZuOps(bonBloecke(settings), daten, breite, settings.font));

	if (storno) {
		// Noch einmal am Ende: wer den Zettel von unten aus dem Drucker zieht,
		// sieht zuerst diese Zeile.
		ops.push(linie, { type: 'bold', on: true }, { type: 'text', value: '*** STORNIERT ***' }, { type: 'bold', on: false });
	}

	ops.push({ type: 'feed', lines: 3 }, { type: 'cut' });
	return ops;
}


/**
 * Artikelname, bei einem zusammengestellten Getränk um seine Zutaten ergänzt
 * (Migration 0037).
 *
 * Bewusst IM Artikel-Baustein statt als eigener Baustein: Jedes gespeicherte
 * Bon-Layout enthält "Artikel", aber kein bestehendes Layout kennt einen neuen
 * Baustein -- die Zutaten wären auf allen schon eingerichteten Druckern still
 * verschwunden, und ausgerechnet der Ausschank braucht sie. Ein Zeilenumbruch im Text
 * ist für den Drucker ein normaler Zeilenvorschub (siehe escpos.ts), die
 * Auszeichnung des Bausteins (Größe/fett) gilt damit für alle Zeilen.
 */
export function artikelMitZutaten(data: Pick<TicketData, 'productName' | 'components'>): string {
	const zutaten = data.components ?? [];
	if (zutaten.length === 0) return data.productName;
	return [data.productName, ...zutaten.map((z) => `  + ${z.qty > 1 ? `${z.qty}x ` : ''}${z.name}`)].join('\n');
}
