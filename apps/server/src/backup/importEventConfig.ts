import type { PoolClient } from 'pg';
import { z } from 'zod';
import { BACKUP_FORMAT, BACKUP_VERSION } from './exportEventConfig.js';
import { m, UebersetzbarerFehler } from '../i18n/meldungen.js';

/**
 * Ein Baustein aus einer Profildatei. Locker getypt (Zahl/Text statt der
 * genauen Werte): Die Bausteine werden beim Drucken ohnehin noch einmal
 * geprüft (`bloeckeLesen()` in bonBlocks.ts, das Unbekanntes verwirft).
 *
 * Vorher standen hier nur Typ/Text/Größe/fett/Ausrichtung -- und Zod warf
 * alles andere still weg: Unterstrichen, invers, Doppeldruck und Schriftart
 * gingen bei jedem Export→Import verloren (gefunden 2026-09-11 beim
 * DV-Layout, dessen Standard-Banner invers gedruckt wird).
 */
const bonBlockImport = z.object({
	typ: z.string(),
	text: z.string().optional(),
	groesse: z.number(),
	fett: z.boolean(),
	ausrichtung: z.string(),
	unterstrichen: z.number().optional(),
	invers: z.boolean().optional(),
	doppelt: z.boolean().optional(),
	schrift: z.string().optional(),
	/** Migration 0053 -- ohne diese Zeile würfe zod die Option beim Einlesen still weg. */
	hoch: z.boolean().optional()
});

export const importEventConfigSchema = z.object({
	format: z.literal(BACKUP_FORMAT),
	version: z.literal(BACKUP_VERSION),
	event: z.object({
		name: z.string().min(1),
		/**
		 * Nur noch geduldet, nicht mehr verwendet: Der Hybrid-Modus ist
		 * entfallen (Migration 0030). Ältere Sicherungen tragen das Feld noch --
		 * sie sollen sich weiterhin einlesen lassen, statt an einem Schalter zu
		 * scheitern, den es nicht mehr gibt.
		 */
		hybridModeEnabled: z.boolean().optional(),
		/**
		 * Nur noch geduldet, nicht mehr verwendet: "Zahlung rückgängig machen"
		 * ist wieder entfallen (Migration 0033, 2026-08-17, hands-on
		 * entschieden -- ersetzt durch Filter in der Statusansicht). Ältere
		 * Sicherungen tragen das Feld noch, gleiches Muster wie bei
		 * hybridModeEnabled oben.
		 */
		paymentUndoEnabled: z.boolean().optional(),
		sofortabrechnungEnabled: z.boolean(),
		tipAsChangeEnabled: z.boolean(),
		graceHoldEnabled: z.boolean(),
		keepUnprintedVisible: z.boolean(),
		confirmBeforePayment: z.boolean(),
		direktverkaufEnabled: z.boolean(),
		/**
		 * Optional mit Default: Sicherungsdateien von vor Migration 0022
		 * kennen das Feld nicht und müssen weiter einlesbar bleiben --
		 * dieselbe Regel wie bei `asciiOnly` in den Bon-Einstellungen.
		 */
		allowOversell: z.boolean().default(false),
		/** Optional mit Default, wie allowOversell -- ältere Sicherungen kennen das Feld nicht. */
		prioritizeDirektverkauf: z.boolean().default(false),
		/** Optional mit Default, wie die beiden darueber -- aeltere Sicherungen kennen das Feld nicht (Migration 0026). */
		tableEntryMode: z.enum(['liste', 'nummer']).default('liste'),
		/** Optional mit Default AUS, wie die anderen -- aeltere Sicherungen kennen das Feld nicht (Migration 0034). */
		showPrepTimeOnMenu: z.boolean().default(false),
		/** Optional mit Default AUS, wie die anderen -- aeltere Sicherungen kennen das Feld nicht (Migration 0043). */
		priceOverrideEnabled: z.boolean().default(false),
		/** Optional mit Default 'kacheln' (= bisheriges Verhalten), wie die anderen -- aeltere Sicherungen kennen das Feld nicht (Migration 0045). */
		productPickerMode: z.enum(['kacheln', 'suche']).default('kacheln'),
		/** Optional mit Default AN (= Verhalten der Migration 0051), wie die anderen -- aeltere Sicherungen kennen das Feld nicht. */
		rundgangEnabled: z.boolean().default(true),
		/** Optional mit Default AN (= Verhalten der Migration 0057), wie die anderen -- aeltere Sicherungen kennen das Feld nicht. */
		returnToTablesAfterOrder: z.boolean().default(true),
		/** Messung im Betrieb (Migration 0059). */
		telemetrieEnabled: z.boolean().default(false)
	}),
	categories: z.array(z.object({ name: z.string().min(1), sortOrder: z.number().int() })),
	products: z.array(
		z.object({
			name: z.string().min(1),
			categoryName: z.string().nullable(),
			price: z.number().min(0),
			stock: z.number().int().nullable(),
			isPseudo: z.boolean(),
			/**
			 * Migration 0037. `.default(false)` statt Pflichtfeld: Eine Datei aus
			 * einer älteren Fassung kennt das Feld nicht und soll trotzdem
			 * importierbar bleiben -- ohne Mixgetränke ist `false` dort ohnehin
			 * die richtige Antwort.
			 */
			isMixable: z.boolean().default(false),
			mixSingle: z.boolean().default(false),
			stationName: z.string().nullable(),
			ingredientNames: z.array(z.string())
		})
	),
	rooms: z.array(
		z.object({
			label: z.string().min(1),
			sortOrder: z.number().int(),
			tables: z.array(z.object({ tableNumber: z.number().int().min(1), alias: z.string().nullable() }))
		})
	),
	stations: z.array(
		z.object({
			name: z.string().min(1),
			/**
			 * Optional mit Default: aeltere Sicherungsdateien tragen stattdessen
			 * `printsBon` (0023) oder `printTiming` (davor). Beide bedeuteten in
			 * der Praxis "Bon beim Abschliessen".
			 */
			bonMode: z.enum(['kein', 'fertigstellung', 'eingang']).default('fertigstellung'),
			releaseDelaySeconds: z.number().int().min(0),
			/** Ab Profil v2 -- ohne den Wert landeten die Ausgabestellen nach dem Import alphabetisch. */
			sortOrder: z.number().int().optional(),
			/** Ab Migration 0055. Ältere Dateien: aus, wie es damals war. */
			arbeitsbonSchliesstAb: z.boolean().default(false)
		})
	),
	staff: z.array(
		z.object({
			name: z.string().min(1),
			role: z.enum(['kellner', 'station', 'admin']),
			allowedViews: z.array(z.enum(['bedienung', 'kasse', 'station', 'verwaltung'])).optional(),
			/** Ältere Profile trugen hier einen Klartext-PIN. Wird gelesen und verworfen (Migration 0031). */
			pin: z.string().nullable().optional()
		})
	),
	bonSettings: z.object({
		headerText: z.string(),
		footerText: z.string(),
		showPrices: z.boolean(),
		showWaiter: z.boolean(),
		// Optional mit Vorgabewert: Sicherungen, die vor dieser Einstellung
		// erzeugt wurden, sollen weiterhin einlesbar sein.
		asciiOnly: z.boolean().default(true),
		// Layout aus Migration 0028, ebenfalls optional mit den bisherigen
		// Werten als Vorgabe -- eine aeltere Sicherung stellt damit genau das
		// wieder her, was sie beschreibt.
		paperWidthMm: z.union([z.literal(58), z.literal(80)]).default(58),
		font: z.enum(['a', 'b']).default('a'),
		titleSize: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(2),
		productSize: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
		showOrderedAt: z.boolean().default(true),
		showPrintedAt: z.boolean().default(true),
		/** Bausteinliste (Migration 0029) -- leer heisst "Standard ableiten". */
		blocks: z.array(bonBlockImport).default([]),
		/**
		 * Direktverkaufs-Layouts und Aufteilung (Migration 0048). Optional mit
		 * Vorgabe: ein Profil von vorher kennt sie nicht und bekommt beim
		 * Einspielen die Standardlayouts, wie ein frisch angelegtes Fest.
		 */
		dvBlocks: z.array(bonBlockImport).default([]),
		receiptBlocks: z.array(bonBlockImport).default([]),
		dvTicketMode: z.enum(['je_position', 'sammel']).default('je_position'),
		/** Bon-Sprache (Migration 0050) -- ein älteres Profil kennt sie nicht und bleibt Deutsch. */
		language: z.enum(['de', 'en']).default('de'),
		/**
		 * Migration 0053. Ein Profil von vorher beschreibt einen klassischen
		 * Bon -- leere Bausteinlisten darin hießen damals "klassischer
		 * Standard" und sollen das beim Einspielen auch bleiben.
		 */
		tableTicketMode: z.enum(['je_position', 'sammel']).default('je_position'),
		knapperAbriss: z.boolean().optional(),
		vorgabe: z.enum(['klassisch', 'kompakt']).default('klassisch')
	}),

	/**
	 * Alles ab hier ist Profil v2 (Migration 0039) und durchgehend OPTIONAL:
	 * Eine Datei aus einer älteren Fassung kennt diese Abschnitte nicht und
	 * muss trotzdem importierbar bleiben -- wer ein Profil vom letzten Fest
	 * herumliegen hat, soll es einspielen können, ohne es neu zu bauen.
	 */
	printers: z
		.array(
			z.object({
				// UUID, nicht Name -- siehe importEventConfig() für den Grund
				// (die config.json des Druck-Agenten hängt daran).
				id: z.string().uuid(),
				name: z.string().min(1),
				transport: z.enum(['manual', 'network', 'agent']),
				host: z.string().nullable(),
				port: z.number().int().min(1).max(65535).nullable()
			})
		)
		.optional(),
	stationPrinters: z.array(z.object({ stationName: z.string(), printerName: z.string() })).optional(),
	posKassePrinterName: z.string().nullable().optional(),
	agents: z
		.array(z.object({ id: z.string().uuid(), name: z.string().min(1), tokenHash: z.string().min(1) }))
		.optional(),
	deviceRoles: z
		.array(
			z.object({
				deviceId: z.string().min(1),
				role: z.enum(['bedienung', 'station', 'kasse', 'verwaltung']),
				stationName: z.string().nullable(),
				name: z.string().nullable(),
				// Migration 0054; fehlt in Exporten von vorher.
				stationAnsicht: z.enum(['beide', 'gesamt']).nullable().optional()
			})
		)
		.optional()
});

export type EventConfigImport = z.infer<typeof importEventConfigSchema>;

export interface ImportSummary {
	categories: number;
	products: number;
	rooms: number;
	tables: number;
	stations: number;
	staff: number;
	/** Ab Profil v2 -- bei einer v1-Datei jeweils 0. */
	printers: number;
	deviceRoles: number;
}

/** Für unbekannte Namensreferenzen (z. B. Produkt zeigt auf eine Kategorie, die im Import nicht existiert) -- kein Systemfehler, eine Datenfrage, deshalb eigene Klasse statt generischem `Error`. */
export class UnknownReferenceError extends UebersetzbarerFehler {}

/**
 * Ersetzt den kompletten aktuellen Stand jeder abgedeckten Domäne für
 * `eventId` (siehe routes/backup.ts für die ausführliche Begründung). Der
 * Aufrufer trägt die Transaktion (`begin`/`commit`/`rollback`) UND den
 * vorgelagerten "hat das Event schon Bestellungen?"-Schutz -- diese
 * Funktion selbst geht bewusst blind davon aus, dass beides schon geprüft
 * wurde, genau wie `bookOrder`/`payTableLines` in orders/ ihre Transaktion
 * ebenfalls vom Aufrufer bekommen statt selbst zu öffnen.
 */
export async function importEventConfig(client: PoolClient, eventId: string, data: EventConfigImport): Promise<ImportSummary> {
	await client.query(
		`update events set name = $2, sofortabrechnung_enabled = $3,
		        tip_as_change_enabled = $4, grace_hold_enabled = $5, keep_unprinted_visible = $6,
		        confirm_before_payment = $7, direktverkauf_enabled = $8, allow_oversell = $9,
		        prioritize_direktverkauf = $10, table_entry_mode = $11, show_prep_time_on_menu = $12,
		        price_override_enabled = $13, product_picker_mode = $14, rundgang_enabled = $15,
		        return_to_tables_after_order = $16, telemetrie_enabled = $17
		 where id = $1`,
		[
			eventId,
			data.event.name,
			data.event.sofortabrechnungEnabled,
			data.event.tipAsChangeEnabled,
			data.event.graceHoldEnabled,
			data.event.keepUnprintedVisible,
			data.event.confirmBeforePayment,
			data.event.direktverkaufEnabled,
			data.event.allowOversell,
			data.event.prioritizeDirektverkauf,
			data.event.tableEntryMode,
			data.event.showPrepTimeOnMenu,
			data.event.priceOverrideEnabled,
			data.event.productPickerMode,
			data.event.rundgangEnabled,
			data.event.returnToTablesAfterOrder,
			data.event.telemetrieEnabled
		]
	);

	// Reihenfolge wichtig: erst alles Bestehende weg (Produkte zuerst --
	// cascadet automatisch product_ingredients/product_stations, siehe
	// 0003_ingredient_cascade.sql/0001_init.sql), dann in
	// Abhängigkeitsreihenfolge neu aufbauen (Kategorien/Stationen vor
	// Produkten, die per Name darauf verweisen).
	/**
	 * Vorhandene Drucker-Zuordnung sichern, bevor `delete from stations` sie
	 * mitnimmt.
	 *
	 * Das behebt einen Fehler, der schon vor dem Festprofil wirkte: Die
	 * Drucker selbst überleben einen Import (ihre FK hängt an `events`, nicht
	 * an `stations`), aber `stations.print_instance_id` ging bei JEDEM Import
	 * verloren -- auch wenn an der Hardware nichts geändert wurde. Wer nur
	 * seine Speisekarte einspielte, musste danach jede Ausgabestelle neu
	 * einem Drucker zuweisen, ohne dass irgendwo stand, warum.
	 *
	 * Bringt die Datei eigene Zuordnungen mit (Profil ab v2), gewinnen die;
	 * sonst wird der vorgefundene Stand wiederhergestellt.
	 */
	const { rows: bisherigeZuordnung } = await client.query<{ name: string; print_instance_id: string | null }>(
		'select name, print_instance_id from stations where event_id = $1 and print_instance_id is not null',
		[eventId]
	);

	await client.query('delete from products where event_id = $1', [eventId]);
	await client.query('delete from stations where event_id = $1', [eventId]);
	await client.query('delete from rooms where event_id = $1', [eventId]); // cascadet tables
	await client.query('delete from categories where event_id = $1', [eventId]);
	await client.query('delete from staff where event_id = $1', [eventId]);

	const categoryIdByName = new Map<string, string>();
	for (const c of data.categories) {
		const {
			rows: [row]
		} = await client.query<{ id: string }>('insert into categories (event_id, name, sort_order) values ($1, $2, $3) returning id', [
			eventId,
			c.name,
			c.sortOrder
		]);
		categoryIdByName.set(c.name, row.id);
	}

	const stationIdByName = new Map<string, string>();
	for (const s of data.stations) {
		const {
			rows: [row]
		} = await client.query<{ id: string }>(
			'insert into stations (event_id, name, bon_mode, release_delay_seconds, sort_order, arbeitsbon_schliesst_ab) values ($1, $2, $3, $4, $5, $6) returning id',
			// `sortOrder` fehlte bis v1 -- ohne ihn standen die Ausgabestellen
			// nach jedem Import alphabetisch statt wie gepflegt. Bei alten
			// Dateien fällt es auf die Reihenfolge in der Datei zurück.
			[eventId, s.name, s.bonMode, s.releaseDelaySeconds, s.sortOrder ?? data.stations.indexOf(s), s.arbeitsbonSchliesstAb]
		);
		stationIdByName.set(s.name, row.id);
	}

	for (const r of data.rooms) {
		const {
			rows: [roomRow]
		} = await client.query<{ id: string }>('insert into rooms (event_id, label, sort_order) values ($1, $2, $3) returning id', [
			eventId,
			r.label,
			r.sortOrder
		]);
		for (const t of r.tables) {
			await client.query('insert into tables (event_id, room_id, table_number, alias) values ($1, $2, $3, $4)', [
				eventId,
				roomRow.id,
				t.tableNumber,
				t.alias
			]);
		}
	}

	const productIdByName = new Map<string, string>();
	for (const [index, p] of data.products.entries()) {
		let categoryId: string | null = null;
		if (p.categoryName) {
			categoryId = categoryIdByName.get(p.categoryName) ?? null;
			if (!categoryId) throw new UnknownReferenceError(m('import.unbekannteKategorie', { kategorie: p.categoryName, produkt: p.name }));
		}
		const {
			rows: [row]
		} = await client.query<{ id: string }>(
			'insert into products (event_id, name, category_id, price, stock, is_pseudo, is_mixable, sort_order, mix_single) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id',
			[eventId, p.name, categoryId, p.price, p.stock, p.isPseudo, p.isMixable ?? false, index, p.mixSingle ?? false]
		);
		productIdByName.set(p.name, row.id);
	}

	for (const p of data.products) {
		const productId = productIdByName.get(p.name)!;
		if (p.stationName) {
			const stationId = stationIdByName.get(p.stationName);
			if (!stationId) throw new UnknownReferenceError(m('import.unbekannteStation', { station: p.stationName, produkt: p.name }));
			await client.query('insert into product_stations (product_id, station_id) values ($1, $2)', [productId, stationId]);
		}
		for (const ingredientName of p.ingredientNames) {
			const ingredientId = productIdByName.get(ingredientName);
			if (!ingredientId) throw new UnknownReferenceError(m('import.unbekannteZutat', { zutat: ingredientName, produkt: p.name }));
			await client.query('insert into product_ingredients (product_id, ingredient_id) values ($1, $2)', [productId, ingredientId]);
		}
	}

	for (const s of data.staff) {
		await client.query('insert into staff (event_id, name, role, allowed_views) values ($1, $2, $3, $4)', [
			eventId,
			s.name,
			s.role,
			// Profil ohne Rechteangabe (vor Migration 0031): aus der Rolle
			// ableiten statt alle auf 'bedienung' zu setzen -- sonst käme nach
			// dem Einspielen niemand mehr in Ausgabe oder Verwaltung.
			s.allowedViews ??
				(s.role === 'admin'
					? ['bedienung', 'kasse', 'station', 'verwaltung']
					: s.role === 'station'
						? ['station']
						: ['bedienung', 'kasse'])
		]);
	}

	await client.query(
		`insert into bon_settings (
			event_id, header_text, footer_text, show_prices, show_waiter, ascii_only,
			paper_width_mm, font, title_size, product_size, show_ordered_at, show_printed_at, blocks,
			dv_blocks, receipt_blocks, dv_ticket_mode, language, table_ticket_mode, knapper_abriss, updated_at)
		 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14::jsonb, $15::jsonb, $16, $17, $18, $19, now())
		 on conflict (event_id) do update set
			header_text = excluded.header_text,
			footer_text = excluded.footer_text,
			show_prices = excluded.show_prices,
			show_waiter = excluded.show_waiter,
			ascii_only = excluded.ascii_only,
			paper_width_mm = excluded.paper_width_mm,
			font = excluded.font,
			title_size = excluded.title_size,
			product_size = excluded.product_size,
			show_ordered_at = excluded.show_ordered_at,
			show_printed_at = excluded.show_printed_at,
			blocks = excluded.blocks,
			dv_blocks = excluded.dv_blocks,
			receipt_blocks = excluded.receipt_blocks,
			dv_ticket_mode = excluded.dv_ticket_mode,
			language = excluded.language,
			table_ticket_mode = excluded.table_ticket_mode,
			knapper_abriss = excluded.knapper_abriss,
			updated_at = now()`,
		[
			eventId,
			data.bonSettings.headerText,
			data.bonSettings.footerText,
			data.bonSettings.showPrices,
			data.bonSettings.showWaiter,
			data.bonSettings.asciiOnly,
			data.bonSettings.paperWidthMm,
			data.bonSettings.font,
			data.bonSettings.titleSize,
			data.bonSettings.productSize,
			data.bonSettings.showOrderedAt,
			data.bonSettings.showPrintedAt,
			JSON.stringify(data.bonSettings.blocks),
			// Leer = Standard (NULL), genau wie bei einem nie bearbeiteten Fest.
			data.bonSettings.dvBlocks.length ? JSON.stringify(data.bonSettings.dvBlocks) : null,
			data.bonSettings.receiptBlocks.length ? JSON.stringify(data.bonSettings.receiptBlocks) : null,
			data.bonSettings.dvTicketMode,
			data.bonSettings.language,
			data.bonSettings.tableTicketMode,
			// Fehlt die Angabe (Profil von vor 0053), folgt der Abriss der Vorlage.
			data.bonSettings.knapperAbriss ?? null
		]
	);
	await client.query('update events set bon_vorgabe = $2 where id = $1', [eventId, data.bonSettings.vorgabe]);

	/**
	 * Drucker (Profil ab v2, Migration 0039).
	 *
	 * **Mit fester UUID**, entgegen der sonstigen Namens-Referenzierung dieses
	 * Formats: `apps/print-agent/src/config.ts` speichert `printInstanceId`.
	 * Legten wir die Drucker neu an, zeigte jede config.json ins Leere und der
	 * Agent pollte eine tote UUID -- ohne erkennbaren Grund, denn am Agenten
	 * selbst hätte sich ja nichts geändert.
	 *
	 * `on conflict do update` statt vorherigem Löschen: `print_jobs` hängt per
	 * `on delete cascade` an den Druckern -- ein Löschen risse wartende
	 * Druckaufträge mit, und ein Profil-Restore soll nicht nebenbei die
	 * Warteschlange leeren.
	 *
	 * `address_confirmed_at` wird bewusst auf `null` gesetzt: Die Adresse
	 * stammt vom LETZTEN Ort. Sie ist als Ausgangspunkt wertvoll, als stille
	 * Wahrheit gefährlich -- die Verwaltung fordert danach einen Testdruck.
	 */
	const druckerIdByName = new Map<string, string>();
	for (const d of data.printers ?? []) {
		await client.query(
			`insert into print_instances (id, event_id, name, transport, host, port, address_confirmed_at)
			 values ($1, $2, $3, $4, $5, $6, null)
			 on conflict (id) do update
			 set name = excluded.name, transport = excluded.transport, host = excluded.host,
			     port = excluded.port, address_confirmed_at = null`,
			[d.id, eventId, d.name, d.transport, d.host, d.port]
		);
		druckerIdByName.set(d.name, d.id);
	}
	// Auch schon vorhandene Drucker müssen auffindbar sein -- eine v1-Datei
	// bringt keine mit, ihre Zuordnung soll aber trotzdem zurückkommen.
	const { rows: alleDrucker } = await client.query<{ id: string; name: string }>(
		'select id, name from print_instances where event_id = $1',
		[eventId]
	);
	for (const d of alleDrucker) if (!druckerIdByName.has(d.name)) druckerIdByName.set(d.name, d.id);

	/**
	 * Zuordnung NACH dem Stations-Neuaufbau -- die Stationen haben jetzt neue
	 * IDs. Bringt die Datei keine mit (v1), wird der oben gesicherte Stand
	 * wiederhergestellt, statt ihn wie bisher zu verlieren.
	 */
	const zuordnungen =
		data.stationPrinters ??
		bisherigeZuordnung.map((z) => ({
			stationName: z.name,
			printerName: alleDrucker.find((d) => d.id === z.print_instance_id)?.name ?? ''
		}));
	for (const z of zuordnungen) {
		if (!z.printerName) continue;
		const stationId = stationIdByName.get(z.stationName);
		const druckerId = druckerIdByName.get(z.printerName);
		// Still überspringen statt zu werfen: Eine Station oder ein Drucker
		// kann in der Zwischenzeit umbenannt/entfernt worden sein. Das ist kein
		// kaputtes Profil, nur eine Zuordnung weniger -- und die Verwaltung
		// zeigt ohnehin, welche Ausgabestelle keinen Drucker hat.
		if (stationId && druckerId) {
			await client.query('update stations set print_instance_id = $2 where id = $1', [stationId, druckerId]);
		}
	}

	// Zweite, leicht übersehene Drucker-Referenz: der Abholschein-Drucker der
	// POS-Kasse. Ohne diese Zeile wäre er nach jedem Restore weg.
	if (data.posKassePrinterName !== undefined) {
		const posDruckerId = data.posKassePrinterName ? (druckerIdByName.get(data.posKassePrinterName) ?? null) : null;
		await client.query('update events set pos_kasse_print_instance_id = $2 where id = $1', [eventId, posDruckerId]);
	}

	/**
	 * Gekoppelte Agenten. Nur `token_hash` -- einen Klartext gibt es
	 * serverseitig ohnehin nicht. Bleiben Hash UND Drucker-UUID erhalten,
	 * arbeitet ein schon gekoppelter Agent nach dem Restore ohne Neukopplung
	 * weiter; genau dafür ist der ganze Aufwand mit den festen UUIDs da.
	 */
	for (const a of data.agents ?? []) {
		await client.query(
			`insert into print_agents (id, event_id, name, token_hash) values ($1, $2, $3, $4)
			 on conflict (id) do update set name = excluded.name, token_hash = excluded.token_hash`,
			[a.id, eventId, a.name, a.tokenHash]
		);
	}

	// Geräte-Rollen (Migration 0039): welches Tablet ist welche Ausgabestelle.
	await client.query('delete from device_roles where event_id = $1', [eventId]);
	for (const g of data.deviceRoles ?? []) {
		const stationId = g.stationName ? (stationIdByName.get(g.stationName) ?? null) : null;
		await client.query(
			'insert into device_roles (device_id, event_id, role, station_id, name, station_ansicht) values ($1, $2, $3, $4, $5, $6)',
			[g.deviceId, eventId, g.role, stationId, g.name, g.stationAnsicht ?? null]
		);
	}

	return {
		categories: data.categories.length,
		products: data.products.length,
		rooms: data.rooms.length,
		tables: data.rooms.reduce((sum, r) => sum + r.tables.length, 0),
		stations: data.stations.length,
		staff: data.staff.length,
		printers: (data.printers ?? []).length,
		deviceRoles: (data.deviceRoles ?? []).length
	};
}
