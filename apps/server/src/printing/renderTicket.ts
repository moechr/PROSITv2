import type { PoolClient } from 'pg';
import { zeichenProZeile, type EscPosOp, type Groesse, type Schriftart } from './escpos.js';
import {
	bloeckeLesen,
	bloeckeZuOps,
	kompaktBloecke,
	standardAbholscheinBloecke,
	standardBloecke,
	standardDvBloecke,
	type BlockDaten,
	type BonBlock,
	type BonPosten,
	type BonVorgabe
} from './bonBlocks.js';
import type { Sprache } from '../i18n/meldungen.js';
import { bonDatum, bonText, bonTisch, bonUhrzeit } from './bonTexte.js';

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
	/** Direktverkauf (`rooms.is_direktverkauf`) -- dann gilt das eigene DV-Layout statt des Tischbons (Migration 0048). */
	isDirektverkauf?: boolean;
	/** Station, für die der Auftrag gedacht ist -- für den Baustein "Abholstelle". Fehlt bei Aufträgen von vor Migration 0048. */
	stationName?: string | null;
}

/** Wie der DV-Arbeitsbon aufgeteilt wird (Migration 0048): wie bei Tischen je Teil, oder ein Zettel je Bestellung und Station. */
export type DvTicketMode = 'je_position' | 'sammel';
/** Dasselbe für Tischbestellungen (Migration 0053) -- "6x Bier" auf einem Zettel statt sechs. */
export type TableTicketMode = DvTicketMode;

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
	/**
	 * Eigenes Layout für den Arbeitsbon eines Direktverkaufs (Migration 0048,
	 * hands-on: "ist auch ein ganz anderer bon typ"). Leer = Standard aus
	 * `standardDvBloecke()`.
	 */
	dvBlocks: BonBlock[];
	/** Layout des Abholscheins für den Gast (Migration 0048). Leer = Standard aus den alten Kopf/Fuß/Preis-Feldern. */
	receiptBlocks: BonBlock[];
	dvTicketMode: DvTicketMode;
	/** Sprache der festen Bon-Texte (Migration 0050) -- unabhängig von der Sprache der App. */
	language: Sprache;
	/**
	 * Aufteilung der Tischbons (Migration 0053, hands-on 2026-12-04:
	 * konfigurierbar). 'je_position' ist die bisherige Arbeitsweise: ein
	 * Zettel je Teller/Glas, den der Helfer mit an den Tisch nimmt.
	 */
	tableTicketMode: TableTicketMode;
	/** `GS V 66 0` statt drei Zeilen Vorschub + Schnitt (Migration 0053). */
	knapperAbriss: boolean;
	/**
	 * Welche Vorlage gilt, solange ein Layout nie bearbeitet wurde (Migration
	 * 0053, `events.bon_vorgabe`) -- bestehende Feste 'klassisch', neue 'kompakt'.
	 */
	vorgabe: BonVorgabe;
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
	blocks: [],
	dvBlocks: [],
	receiptBlocks: [],
	dvTicketMode: 'je_position',
	language: 'de',
	tableTicketMode: 'je_position',
	// Ein Fest, das es noch gar nicht gibt, ist ein neues Fest: Kompakt-Vorlage.
	knapperAbriss: true,
	vorgabe: 'kompakt'
};

/** Die Einstellungen von vor Migration 0053 -- für Tests und alles, was den alten Bon nachbilden soll. */
export const KLASSISCHE_BON_SETTINGS: BonSettings = {
	...DEFAULT_BON_SETTINGS,
	knapperAbriss: false,
	vorgabe: 'klassisch'
};

/**
 * Die tatsächlich zu druckende Bausteinliste: entweder die im Editor
 * zusammengeklickte, oder -- solange niemand etwas umgestellt hat -- die aus
 * den früheren Einstellungen abgeleitete.
 */
export function bonBloecke(settings: BonSettings): BonBlock[] {
	if (settings.blocks.length > 0) return settings.blocks;
	if (settings.vorgabe === 'kompakt') return kompaktBloecke(settings.headerText);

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

/** Wirksame Bausteinliste des DV-Arbeitsbons -- die bearbeitete oder der Standard. */
export function dvBonBloecke(settings: BonSettings): BonBlock[] {
	return settings.dvBlocks.length > 0 ? settings.dvBlocks : standardDvBloecke(settings.language, settings.vorgabe);
}

/**
 * Wirksame Bausteinliste des Abholscheins. Der Standard liest die alten
 * Schalter, die renderReceipt.ts bis Migration 0048 direkt ausgewertet hat --
 * ein Fest, das Preise auf dem Abholschein abgeschaltet hatte, bekommt sie
 * nach dem Update nicht plötzlich zurück.
 */
export function abholscheinBloecke(settings: BonSettings): BonBlock[] {
	if (settings.receiptBlocks.length > 0) return settings.receiptBlocks;
	return standardAbholscheinBloecke({
		kopfText: settings.headerText,
		fussText: settings.footerText,
		preise: settings.showPrices,
		bedienung: settings.showWaiter,
		sprache: settings.language
	});
}

/**
 * Letzte 4 Zeichen der UUID, groß geschrieben -- identisch zur Client-Logik
 * in orderstate/orderStatus.ts (`shortLineId`). Serverseitig noch mal separat
 * gebaut statt geteilt importiert, weil Client/Server bewusst getrennte
 * Build-Ziele sind (kein gemeinsames Paket in diesem Projekt).
 */
export function shortLineId(lineId: string): string {
	return lineId.replace(/-/g, '').slice(-4).toUpperCase();
}

/**
 * Holt alles, was für einen Bon zu einer order_line-ID gebraucht wird, in einer Abfrage.
 * `stationId` aus dem Druckauftrag (seit Migration 0048 auch bei Arbeitsbons
 * gesetzt) -- nur für den Baustein "Abholstelle"; ohne sie entfällt er.
 */
export async function loadTicketData(
	client: Queryable,
	orderLineId: string,
	stationId: string | null = null
): Promise<TicketData | null> {
	const { rows } = await client.query<{
		product_name: string;
		note: string | null;
		unit_price: string;
		table_label: string;
		waiter_name: string | null;
		id: string;
		ordered_at: Date;
		finished_at: Date | null;
		is_direktverkauf: boolean;
		station_name: string | null;
	}>(
		`select ol.id, ol.product_name, ol.note, ol.unit_price, ol.finished_at,
			t.display_name as table_label, o.waiter_name, o.created_at as ordered_at,
			r.is_direktverkauf,
			(select s.name from stations s where s.id = $2) as station_name
		from order_lines ol
		join orders o on o.id = ol.order_id
		join tables t on t.id = o.table_id
		join rooms r on r.id = t.room_id
		where ol.id = $1`,
		[orderLineId, stationId]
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
		printedAt: row.finished_at,
		isDirektverkauf: row.is_direktverkauf,
		stationName: row.station_name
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
		dv_blocks: unknown;
		receipt_blocks: unknown;
		dv_ticket_mode: string;
		language: string;
		table_ticket_mode: string;
		knapper_abriss: boolean | null;
		bon_vorgabe: string;
		hat_zeile: boolean;
	}>(
		// Vom Event aus, nicht von bon_settings: Ein Fest, an dessen Bon nie
		// jemand etwas gespeichert hat, hat dort keine Zeile -- seine Vorgabe
		// (klassisch/kompakt, Migration 0053) steht trotzdem fest.
		`select bs.header_text, bs.footer_text, bs.show_prices, bs.show_waiter, bs.ascii_only,
		        bs.paper_width_mm, bs.font, bs.title_size, bs.product_size, bs.show_ordered_at, bs.show_printed_at,
		        bs.blocks, bs.dv_blocks, bs.receipt_blocks, bs.dv_ticket_mode, bs.language,
		        bs.table_ticket_mode, bs.knapper_abriss, e.bon_vorgabe, bs.event_id is not null as hat_zeile
		 from events e left join bon_settings bs on bs.event_id = e.id
		 where e.id = $1`,
		[eventId]
	);
	const row = rows[0];
	if (!row) return DEFAULT_BON_SETTINGS;
	const vorgabe: BonVorgabe = row.bon_vorgabe === 'klassisch' ? 'klassisch' : 'kompakt';
	// Ohne gespeicherte Angabe folgt der Abriss der Vorlage: neue Feste knapp,
	// bestehende wie bisher.
	const knapperAbriss = row.knapper_abriss ?? vorgabe === 'kompakt';
	if (!row.hat_zeile) {
		// Der Fußtext bleibt auch bei 'kompakt' gesetzt: Die Kompakt-Vorlage des
		// Arbeitsbons nimmt ihn nicht auf, der Abholschein für den Gast schon.
		return { ...DEFAULT_BON_SETTINGS, vorgabe, knapperAbriss };
	}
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
		blocks: bloeckeLesen(row.blocks),
		dvBlocks: bloeckeLesen(row.dv_blocks),
		receiptBlocks: bloeckeLesen(row.receipt_blocks),
		dvTicketMode: row.dv_ticket_mode === 'sammel' ? 'sammel' : 'je_position',
		language: row.language === 'en' ? 'en' : 'de',
		tableTicketMode: row.table_ticket_mode === 'sammel' ? 'sammel' : 'je_position',
		knapperAbriss,
		vorgabe
	};
}

/**
 * Datum + Uhrzeit statt nur Uhrzeit (hands-on gemeldet, 2026-08-05: "auf die
 * Bons soll noch das Bestell- und Druckdatum als Zeitstempel mit drauf") --
 * ein Vereinsfest kann sich über mehrere Tage erstrecken, eine reine Uhrzeit
 * wäre dann mehrdeutig.
 */
export function formatDateTime(ts: Date | null, sprache: Sprache = 'de'): string {
	return bonDatum(sprache, ts);
}

/**
 * Was auf einem Zettel steht, unabhängig davon, welche Art Zettel es ist
 * (Migration 0048): Tischbon und DV-Zettel je Teil tragen genau EINE
 * Position, Sammelzettel und Abholschein mehrere. Die Bausteine lesen alle
 * aus dieser einen Form -- deshalb kann jedes Layout jeden Baustein, und die
 * Vorschau im Editor läuft über exakt denselben Weg wie der Druck.
 */
export interface BonInhalt {
	tischLabel: string;
	stationName: string | null;
	/**
	 * Was "Abholstelle" zeigt, wenn es keine Station gibt -- beim Abholschein
	 * im Modus "Einzelbon" steht dort, dass er für ALLE Positionen gilt, statt
	 * dass die Zeile wortlos fehlt.
	 */
	ohneStation?: string;
	posten: BonPosten[];
	/**
	 * Gesetzt, wenn genau ein Teil draufsteht: dann erscheinen Artikel,
	 * Anmerkung und Preis wie auf dem Tischbon, jeder in seinem eigenen
	 * Baustein. Bei mehreren Teilen wird "Artikel" zur Liste mit Mengen und
	 * eingerückten Anmerkungen, und "Anmerkung"/"Preis" entfallen -- ein
	 * einzelner Preis wäre dort ohne Bezug.
	 */
	einzel: { artikel: string; anmerkung: string | null; preis: number } | null;
	waiterName: string | null;
	/** Kurzkennung (#A3F2) -- auf einem Zettel je Teil die der Position, sonst die der Bestellung. */
	kennungId: string;
	orderedAt: Date;
	printedAt: Date | null;
}

/** "2x Bratwurst", darunter Zutaten und Anmerkung eingerückt -- der Inhalt von "Artikel" auf einem Zettel mit mehreren Teilen. */
export function postenListe(posten: BonPosten[], sprache: Sprache = 'de'): string {
	return posten
		.flatMap((p) => [
			`${p.menge}x ${p.name}`,
			...p.zutaten,
			...(p.anmerkung ? [`  ${bonText(sprache, 'anmerkung', { text: p.anmerkung })}`] : [])
		])
		.join('\n');
}

function blockDaten(inhalt: BonInhalt, settings: BonSettings): BlockDaten {
	const teile = inhalt.posten.reduce((n, p) => n + p.menge, 0);
	const summe = inhalt.posten.reduce((s, p) => s + p.betrag, 0);
	const einzel = inhalt.einzel;
	const sprache = settings.language;
	return {
		tisch: bonTisch(sprache, inhalt.tischLabel),
		artikel: einzel ? einzel.artikel : postenListe(inhalt.posten, sprache),
		anmerkung: einzel?.anmerkung ? bonText(sprache, 'anmerkung', { text: einzel.anmerkung }) : null,
		preis: einzel ? `${einzel.preis.toFixed(2)} EUR` : null,
		// Kennung und Bedienung stehen zusammen auf einer Zeile -- so sah der
		// Bon vor dem Baukasten aus, und die Vorgabeliste soll ihn exakt
		// nachbilden. Wer den Namen allein und woanders haben will, nimmt
		// zusätzlich den Baustein "Bedienung allein" (dann steht er zweimal --
		// sichtbar in der Vorschau, also eine bewusste Entscheidung).
		kennung: [`#${inhalt.kennungId}`, settings.showWaiter && inhalt.waiterName ? inhalt.waiterName : null]
			.filter(Boolean)
			.join(' · '),
		bedienung: inhalt.waiterName,
		bestellzeit: bonText(sprache, 'bestellt', { zeit: bonDatum(sprache, inhalt.orderedAt) }),
		druckzeit: bonText(sprache, 'gedruckt', { zeit: bonDatum(sprache, inhalt.printedAt) }),
		code: inhalt.kennungId,
		station: inhalt.stationName ? bonText(sprache, 'abholung', { station: inhalt.stationName }) : (inhalt.ohneStation ?? null),
		summe: bonText(sprache, 'summe', { betrag: summe.toFixed(2) }),
		// Erst ab zwei Teilen: "1 Teil" auf einem Einzelzettel ist nur Papier.
		anzahl: teile > 1 ? bonText(sprache, 'teile', { anzahl: teile }) : null,
		kurzinfo: [
			`#${inhalt.kennungId}`,
			settings.showWaiter && inhalt.waiterName ? inhalt.waiterName : null,
			// Bezug ist der Druck: ein Nachdruck am nächsten Festtag nennt das Datum.
			bonUhrzeit(sprache, inhalt.orderedAt, inhalt.printedAt ?? new Date())
		]
			.filter(Boolean)
			.join(' · '),
		posten: inhalt.posten
	};
}

/**
 * Gleiche Varianten zu einem Posten zusammenfassen -- `order_lines` hat pro
 * Einheit eine eigene Zeile (siehe bookOrder.ts), auf dem Zettel soll aber
 * "2x Bratwurst" stehen statt zweimal "Bratwurst". Gleich heißt: Name,
 * Anmerkung, Preis UND Zutaten -- zwei unterschiedlich gemischte Cuba Libre
 * sind zwei Posten.
 */
export function postenZusammenfassen(
	zeilen: { name: string; note: string | null; preis: number; menge: number; zutaten: { name: string; qty: number }[] }[]
): BonPosten[] {
	const nachSchluessel = new Map<string, BonPosten>();
	for (const z of zeilen) {
		const zutaten = z.zutaten.map((zu) => `  + ${zu.qty > 1 ? `${zu.qty}x ` : ''}${zu.name}`);
		const schluessel = JSON.stringify([z.name, z.note ?? '', z.preis, zutaten]);
		const vorhanden = nachSchluessel.get(schluessel);
		if (vorhanden) {
			vorhanden.menge += z.menge;
			vorhanden.betrag = Math.round((vorhanden.betrag + z.menge * z.preis) * 100) / 100;
		} else {
			nachSchluessel.set(schluessel, {
				name: z.name,
				zutaten,
				anmerkung: z.note,
				menge: z.menge,
				betrag: Math.round(z.menge * z.preis * 100) / 100
			});
		}
	}
	return [...nachSchluessel.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/**
 * Genau ein Teil auf dem Zettel? Dann soll er aussehen wie ein Zettel je Teil
 * -- ein Sammelzettel mit nur einer Bratwurst braucht keine "1x"-Liste.
 */
export function einzelAusPosten(posten: BonPosten[]): BonInhalt['einzel'] {
	if (posten.length !== 1 || posten[0].menge !== 1) return null;
	const p = posten[0];
	return { artikel: [p.name, ...p.zutaten].join('\n'), anmerkung: p.anmerkung, preis: p.betrag };
}

/**
 * Lädt die Positionen eines Zettels mit mehreren Teilen (Sammelzettel,
 * Abholschein) samt Zutaten, bereits zusammengefasst. Stornierte und
 * ausverkauft abgelehnte Positionen fallen heraus -- ein Nachdruck nach einem
 * Storno soll das stornierte Teil nicht wieder zeigen.
 *
 * Preis mit Preis-Override (Migration 0043): der Gast hat bezahlt, was an der
 * Kasse eingetragen war, und genau das muss auf seinem Abholschein stehen.
 */
export async function ladePosten(
	client: Queryable,
	bedingung: { lineIds: string[] } | { orderId: string; stationId: string | null }
): Promise<BonPosten[]> {
	const nachIds = 'lineIds' in bedingung;
	const { rows } = await client.query<{
		product_name: string;
		note: string | null;
		preis: string;
		qty: number;
		zutaten: { name: string; qty: number }[];
	}>(
		`select ol.product_name, ol.note, coalesce(ol.price_override, ol.unit_price) as preis, ol.qty,
			coalesce((
				select json_agg(json_build_object('name', zutat.name, 'qty', olc.qty) order by zutat.name)
				from order_line_components olc
				join products zutat on zutat.id = olc.ingredient_id
				where olc.order_line_id = ol.id
			), '[]'::json) as zutaten
		from order_lines ol
		where ol.result = 'gebucht' and ol.status <> 'storniert'
		  and ${
				nachIds
					? 'ol.id = any($1::uuid[])'
					: // Modus "pro Ausgabestelle": nur Positionen, deren Produkt dieser
						// Station zugeordnet ist -- dieselbe m:n-Zuordnung wie beim Einreihen.
						`ol.order_id = $1 and ($2::uuid is null or exists (
							select 1 from product_stations ps where ps.product_id = ol.product_id and ps.station_id = $2
						))`
			}`,
		nachIds ? [bedingung.lineIds] : [bedingung.orderId, bedingung.stationId]
	);
	return postenZusammenfassen(
		rows.map((r) => ({ name: r.product_name, note: r.note, preis: Number(r.preis), menge: r.qty, zutaten: r.zutaten }))
	);
}

/**
 * Ein Sammelzettel: mehrere Positionen einer Bestellung für eine Station
 * (Migration 0048 für den Direktverkauf, seit 0053 wahlweise auch für Tische).
 */
export interface SammelData {
	tableLabel: string;
	/** Bestimmt das Layout: DV-Arbeitsbon oder Tischbon. Ohne Angabe DV (so war es vor 0053). */
	isDirektverkauf?: boolean;
	stationName: string | null;
	posten: BonPosten[];
	waiterName: string | null;
	shortOrderId: string;
	orderedAt: Date;
	/** Spätester Abschluss der Positionen -- null, solange noch welche offen sind (Arbeitsbon beim Eingang). */
	printedAt: Date | null;
}

export async function loadSammelData(
	client: Queryable,
	orderId: string,
	stationId: string | null,
	lineIds: string[]
): Promise<SammelData | null> {
	const { rows } = await client.query<{
		table_label: string;
		waiter_name: string | null;
		created_at: Date;
		station_name: string | null;
		zuletzt_fertig: Date | null;
		alle_fertig: boolean;
		is_direktverkauf: boolean;
	}>(
		`select t.display_name as table_label, o.waiter_name, o.created_at, r.is_direktverkauf,
			(select s.name from stations s where s.id = $2) as station_name,
			(select max(ol.finished_at) from order_lines ol where ol.id = any($3::uuid[])) as zuletzt_fertig,
			(select bool_and(ol.finished_at is not null) from order_lines ol
			 where ol.id = any($3::uuid[]) and ol.status <> 'storniert') as alle_fertig
		from orders o
		join tables t on t.id = o.table_id
		join rooms r on r.id = t.room_id
		where o.id = $1`,
		[orderId, stationId, lineIds]
	);
	const row = rows[0];
	if (!row) return null;
	const posten = await ladePosten(client, { lineIds });
	// Alle Teile inzwischen storniert: nichts mehr zu drucken. Der Aufrufer
	// überspringt den Auftrag dann, wie bei einer gelöschten Position.
	if (posten.length === 0) return null;
	return {
		tableLabel: row.table_label,
		isDirektverkauf: row.is_direktverkauf,
		stationName: row.station_name,
		posten,
		waiterName: row.waiter_name,
		shortOrderId: shortLineId(orderId),
		orderedAt: row.created_at,
		printedAt: row.alle_fertig ? row.zuletzt_fertig : null
	};
}

/** Tischbon oder DV-Zettel je Teil -- genau eine Position. */
function ticketInhalt(data: TicketData): BonInhalt {
	const zutaten = (data.components ?? []).map((z) => `  + ${z.qty > 1 ? `${z.qty}x ` : ''}${z.name}`);
	return {
		tischLabel: data.tableLabel,
		stationName: data.stationName ?? null,
		posten: [{ name: data.productName, zutaten, anmerkung: data.note, menge: 1, betrag: data.unitPrice }],
		einzel: { artikel: artikelMitZutaten(data), anmerkung: data.note, preis: data.unitPrice },
		waiterName: data.waiterName,
		kennungId: data.shortLineId,
		orderedAt: data.orderedAt,
		printedAt: data.printedAt
	};
}

/**
 * Baut die Befehlsliste für einen einzelnen Arbeitsbon (Ebene 7/8: eine
 * Position = ein Bon, kein Sammel-Kassenbon). Reine, testbare Funktion --
 * kein DB-/Netzwerkzugriff hier, das erledigen die Aufrufer oben.
 *
 * Ein Direktverkauf bekommt sein eigenes Layout (Migration 0048) -- auch als
 * Storno-Bon: der widerruft einen DV-Zettel und soll neben ihm am selben
 * Haken als zusammengehörig erkennbar sein.
 */
export function renderTicket(data: TicketData, settings: BonSettings, storno = false): EscPosOp[] {
	const bloecke = data.isDirektverkauf ? dvBonBloecke(settings) : bonBloecke(settings);
	return renderBon(ticketInhalt(data), bloecke, settings, storno);
}

/**
 * Sammelzettel: alle Teile einer Bestellung für eine Station auf einem Zettel
 * (Migration 0048). Ein Tisch-Sammelzettel (0053) nimmt das Tischbon-Layout
 * -- dort wird "Artikel" zur Liste "2x Bier", Preis und eigene
 * Anmerkungszeile entfallen (siehe `BonInhalt.einzel`).
 */
export function renderSammel(data: SammelData, settings: BonSettings): EscPosOp[] {
	return renderBon(
		{
			tischLabel: data.tableLabel,
			stationName: data.stationName,
			posten: data.posten,
			einzel: einzelAusPosten(data.posten),
			waiterName: data.waiterName,
			kennungId: data.shortOrderId,
			orderedAt: data.orderedAt,
			printedAt: data.printedAt
		},
		data.isDirektverkauf === false ? bonBloecke(settings) : dvBonBloecke(settings),
		settings,
		false
	);
}

/**
 * Der eine Weg vom Inhalt aufs Papier -- für Tischbon, DV-Zettel,
 * Sammelzettel und Abholschein. Gemeinsam heißt: dieselbe Grundschrift,
 * dieselbe Storno-Kennzeichnung, derselbe Abriss.
 */
export function renderBon(inhalt: BonInhalt, bloecke: BonBlock[], settings: BonSettings, storno: boolean): EscPosOp[] {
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
			{ type: 'text', value: bonText(settings.language, 'storno') },
			{ type: 'bold', on: false },
			{ type: 'doubleSize', on: false },
			{ type: 'text', value: bonText(settings.language, 'nichtZubereiten') },
			{ type: 'align', value: 'left' },
			linie
		);
	}

	ops.push(...bloeckeZuOps(bloecke, blockDaten(inhalt, settings), breite, settings.font));

	if (storno) {
		// Noch einmal am Ende: wer den Zettel von unten aus dem Drucker zieht,
		// sieht zuerst diese Zeile.
		ops.push(
			linie,
			{ type: 'bold', on: true },
			{ type: 'text', value: bonText(settings.language, 'storniert') },
			{ type: 'bold', on: false }
		);
	}

	// Knapp: der Drucker schiebt selbst bis zum Messer vor (GS V 66 0). Sonst
	// drei Zeilen Vorschub, damit die letzte Zeile sicher hinter der
	// Schnittkante liegt -- der Abstand Druckkopf/Messer ist je Gerät anders.
	if (settings.knapperAbriss) ops.push({ type: 'cut', knapp: true });
	else ops.push({ type: 'feed', lines: 3 }, { type: 'cut' });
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
