import type { Pool } from 'pg';
import { loadBonSettings, type BonSettings } from '../printing/renderTicket.js';

/** Die vier Ansichten, die eine Person sehen darf (Migration 0031). */
export type Ansicht = 'bedienung' | 'kasse' | 'station' | 'verwaltung';

export const BACKUP_FORMAT = 'prosit-event-config';
/**
 * 2 seit dem Festprofil (Migration 0039): Drucker, Zuordnungen, gekoppelte
 * Agenten und Geräte-Rollen kommen mit.
 *
 * Der Formatname bleibt derselbe, und alle neuen Abschnitte sind beim Import
 * optional -- eine v1-Datei bleibt damit lesbar. Das ist hier keine
 * Bequemlichkeit, sondern der Normalfall: Wer ein Profil vom letzten Fest
 * herumliegen hat, soll es einspielen können, ohne es neu zu bauen.
 */
export const BACKUP_VERSION = 2;

export interface EventConfigPayload {
	format: typeof BACKUP_FORMAT;
	version: typeof BACKUP_VERSION;
	exportedAt: string;
	event: {
		name: string;
		sofortabrechnungEnabled: boolean;
		tipAsChangeEnabled: boolean;
		graceHoldEnabled: boolean;
		keepUnprintedVisible: boolean;
		allowOversell: boolean;
		prioritizeDirektverkauf: boolean;
		confirmBeforePayment: boolean;
		direktverkaufEnabled: boolean;
		tableEntryMode: 'liste' | 'nummer';
		showPrepTimeOnMenu: boolean;
		priceOverrideEnabled: boolean;
		productPickerMode: 'kacheln' | 'suche';
		rundgangEnabled: boolean;
		returnToTablesAfterOrder: boolean;
		telemetrieEnabled: boolean;
	};
	categories: { name: string; sortOrder: number }[];
	products: {
		name: string;
		categoryName: string | null;
		price: number;
		stock: number | null;
		isPseudo: boolean;
		/**
		 * Zusammenstellbares Getränk (Migration 0037). MUSS mit exportiert
		 * werden: `ingredientNames` bedeutet je nach diesem Flag etwas anderes
		 * (festes Rezept vs. Auswahlliste) -- ohne das Flag käme ein Mixgetränk
		 * beim Import als normales Kombigericht zurück, mit den Zutaten als
		 * festem Rezept.
		 */
		isMixable: boolean;
		mixSingle: boolean;
		stationName: string | null;
		ingredientNames: string[];
	}[];
	rooms: { label: string; sortOrder: number; tables: { tableNumber: number; alias: string | null }[] }[];
	stations: {
		name: string;
		bonMode: 'kein' | 'fertigstellung' | 'eingang';
		releaseDelaySeconds: number;
		/** Fehlte bis v1 -- ohne die Reihenfolge standen die Ausgabestellen nach jedem Import alphabetisch statt wie gepflegt. */
		sortOrder: number;
		/** Ab Migration 0055: Arbeitsbon schließt die Position ab. */
		arbeitsbonSchliesstAb: boolean;
	}[];
	staff: { name: string; role: 'kellner' | 'station' | 'admin'; allowedViews: Ansicht[] }[];
	bonSettings: BonSettings;

	/**
	 * Drucker (Migration 0039). Bis v1 bewusst ausgeschlossen, begründet mit
	 * "venue-spezifische Hardware, ergibt an einem neuen Standort ohnehin
	 * keinen Sinn". Diese Begründung kippt, wenn derselbe Hardware-Satz
	 * mitwandert -- dann ist genau das der wertvollste Teil.
	 *
	 * **Die `id` geht bewusst mit**, obwohl dieses Format sonst konsequent
	 * über Namen referenziert: `apps/print-agent/src/config.ts` speichert
	 * `printInstanceId` als UUID. Legte ein Restore die Drucker neu an, zeigte
	 * jede config.json ins Leere und der Agent pollte eine tote UUID. Mit
	 * stabiler ID bleibt er ohne Neukopplung arbeitsfähig.
	 */
	printers?: {
		id: string;
		name: string;
		transport: 'manual' | 'network' | 'agent';
		/** Ortsabhängig -- nach einem Restore als ungeprüft markiert, siehe Migration 0039. */
		host: string | null;
		port: number | null;
	}[];
	/** Welche Ausgabestelle druckt auf welchem Drucker. Namens-referenziert wie der Rest. */
	stationPrinters?: { stationName: string; printerName: string }[];
	/** Abholschein-Drucker der POS-Kasse -- die zweite, leicht übersehene Drucker-Referenz (events.pos_kasse_print_instance_id). */
	posKassePrinterName?: string | null;
	/**
	 * Gekoppelte Druck-Agenten. Nur der `tokenHash` geht mit -- einen Klartext
	 * gibt es serverseitig ohnehin nicht (siehe printing/agents.ts). Bleiben
	 * Hash und Drucker-UUID erhalten, bleibt die vorhandene config.json des
	 * Agenten gültig; das ist der eigentliche Gewinn.
	 */
	agents?: { id: string; name: string; tokenHash: string }[];
	/** Welches Gerät ist welche Ausgabestelle (Migration 0039). */
	deviceRoles?: {
		deviceId: string;
		role: 'bedienung' | 'station' | 'kasse' | 'verwaltung';
		stationName: string | null;
		name: string | null;
		/** Ansicht der Ausgabestelle (Migration 0054). */
		stationAnsicht?: 'beide' | 'gesamt' | null;
	}[];
}

/**
 * Baut die portable Konfigurations-Momentaufnahme eines Events (siehe
 * routes/backup.ts für die ausführliche Begründung/Abgrenzung). Reine
 * Lesezugriffe, kein `PoolClient`/Transaktion nötig -- `Pool` selbst reicht.
 * `null`, wenn `eventId` nicht existiert.
 */
export async function exportEventConfig(pool: Pool, eventId: string): Promise<EventConfigPayload | null> {
	const [
		eventRow,
		categories,
		products,
		ingredientEdges,
		stationEdges,
		rooms,
		tables,
		stations,
		staff,
		bonSettings,
		printers,
		agents,
		deviceRoles
	] = await Promise.all([
			pool.query<{
				name: string;
				sofortabrechnung_enabled: boolean;
				tip_as_change_enabled: boolean;
				grace_hold_enabled: boolean;
				keep_unprinted_visible: boolean;
				allow_oversell: boolean;
				prioritize_direktverkauf: boolean;
				confirm_before_payment: boolean;
				direktverkauf_enabled: boolean;
				table_entry_mode: 'liste' | 'nummer';
				show_prep_time_on_menu: boolean;
				price_override_enabled: boolean;
				pos_kasse_print_instance_id: string | null;
				product_picker_mode: 'kacheln' | 'suche';
				rundgang_enabled: boolean;
				return_to_tables_after_order: boolean;
				telemetrie_enabled: boolean;
			}>(
				`select name, sofortabrechnung_enabled, tip_as_change_enabled,
				        grace_hold_enabled, keep_unprinted_visible, confirm_before_payment, direktverkauf_enabled, allow_oversell, prioritize_direktverkauf,
				        table_entry_mode, show_prep_time_on_menu, price_override_enabled, pos_kasse_print_instance_id,
				        product_picker_mode, rundgang_enabled, return_to_tables_after_order,
				        telemetrie_enabled
				 from events where id = $1`,
				[eventId]
			),
			pool.query<{ id: string; name: string; sort_order: number }>(
				'select id, name, sort_order from categories where event_id = $1 order by sort_order, name',
				[eventId]
			),
			pool.query<{
				id: string;
				name: string;
				category_id: string | null;
				price: string;
				stock: number | null;
				is_pseudo: boolean;
				is_mixable: boolean;
				mix_single: boolean;
			}>('select id, name, category_id, price, stock, is_pseudo, is_mixable, mix_single from products where event_id = $1 order by sort_order, name', [
				eventId
			]),
			pool.query<{ product_id: string; ingredient_id: string }>(
				`select pi.product_id, pi.ingredient_id from product_ingredients pi
				 join products p on p.id = pi.product_id where p.event_id = $1`,
				[eventId]
			),
			// Ein Produkt hat in der bestehenden Admin-UI praktisch nie mehr als
			// eine Station (dieselbe Vereinfachung wie an anderen Stellen, siehe
			// menu.ts) -- `distinct on` nimmt bei einer theoretischen
			// Mehrfachzuordnung einfach die erste.
			pool.query<{ product_id: string; station_id: string }>(
				`select distinct on (ps.product_id) ps.product_id, ps.station_id from product_stations ps
				 join products p on p.id = ps.product_id where p.event_id = $1`,
				[eventId]
			),
			pool.query<{ id: string; label: string; sort_order: number }>(
				'select id, label, sort_order from rooms where event_id = $1 order by sort_order, label',
				[eventId]
			),
			pool.query<{ room_id: string; table_number: number; alias: string | null }>(
				'select room_id, table_number, alias from tables where event_id = $1 order by table_number',
				[eventId]
			),
			pool.query<{
				id: string;
				name: string;
				bon_mode: 'kein' | 'fertigstellung' | 'eingang';
				release_delay_seconds: number;
				sort_order: number;
				print_instance_id: string | null;
				arbeitsbon_schliesst_ab: boolean;
			}>(
				'select id, name, bon_mode, release_delay_seconds, sort_order, print_instance_id, arbeitsbon_schliesst_ab from stations where event_id = $1 order by sort_order, name',
				[eventId]
			),
			pool.query<{ name: string; role: 'kellner' | 'station' | 'admin'; allowed_views: Ansicht[] }>(
				'select name, role, allowed_views from staff where event_id = $1 order by name',
				[eventId]
			),
			loadBonSettings(pool, eventId),
			// Drucker samt Adresse (Migration 0039). `address_confirmed_at`
			// bewusst NICHT im Profil: Ob eine Adresse hier stimmt, muss an
			// jedem Ort neu beantwortet werden -- ein mitgeschleppter
			// "bestätigt"-Zeitstempel wäre genau die falsche Zusicherung.
			pool.query<{
				id: string;
				name: string;
				transport: 'manual' | 'network' | 'agent';
				host: string | null;
				port: number | null;
			}>('select id, name, transport, host, port from print_instances where event_id = $1 order by name', [eventId]),
			pool.query<{ id: string; name: string; token_hash: string }>(
				'select id, name, token_hash from print_agents where event_id = $1 order by name',
				[eventId]
			),
			pool.query<{
				device_id: string;
				role: 'bedienung' | 'station' | 'kasse' | 'verwaltung';
				station_id: string | null;
				name: string | null;
				station_ansicht: 'beide' | 'gesamt' | null;
			}>(
				'select device_id, role, station_id, name, station_ansicht from device_roles where event_id = $1 order by device_id',
				[eventId]
			)
		]);

	if (!eventRow.rows[0]) return null;

	const categoryNameById = new Map(categories.rows.map((c) => [c.id, c.name]));
	const productNameById = new Map(products.rows.map((p) => [p.id, p.name]));
	const stationNameById = new Map(stations.rows.map((s) => [s.id, s.name]));
	const druckerNameById = new Map(printers.rows.map((d) => [d.id, d.name]));
	const stationIdByProductId = new Map(stationEdges.rows.map((s) => [s.product_id, s.station_id]));

	const ingredientNamesByProduct = new Map<string, string[]>();
	for (const edge of ingredientEdges.rows) {
		const name = productNameById.get(edge.ingredient_id);
		if (!name) continue;
		const list = ingredientNamesByProduct.get(edge.product_id);
		if (list) list.push(name);
		else ingredientNamesByProduct.set(edge.product_id, [name]);
	}

	const tablesByRoom = new Map<string, { tableNumber: number; alias: string | null }[]>();
	for (const t of tables.rows) {
		const entry = { tableNumber: t.table_number, alias: t.alias };
		const list = tablesByRoom.get(t.room_id);
		if (list) list.push(entry);
		else tablesByRoom.set(t.room_id, [entry]);
	}

	return {
		format: BACKUP_FORMAT,
		version: BACKUP_VERSION,
		exportedAt: new Date().toISOString(),
		event: {
			name: eventRow.rows[0].name,
			sofortabrechnungEnabled: eventRow.rows[0].sofortabrechnung_enabled,
			tipAsChangeEnabled: eventRow.rows[0].tip_as_change_enabled,
			graceHoldEnabled: eventRow.rows[0].grace_hold_enabled,
			keepUnprintedVisible: eventRow.rows[0].keep_unprinted_visible,
			allowOversell: eventRow.rows[0].allow_oversell,
			prioritizeDirektverkauf: eventRow.rows[0].prioritize_direktverkauf,
			confirmBeforePayment: eventRow.rows[0].confirm_before_payment,
			direktverkaufEnabled: eventRow.rows[0].direktverkauf_enabled,
			tableEntryMode: eventRow.rows[0].table_entry_mode,
			showPrepTimeOnMenu: eventRow.rows[0].show_prep_time_on_menu,
			priceOverrideEnabled: eventRow.rows[0].price_override_enabled,
			productPickerMode: eventRow.rows[0].product_picker_mode,
			rundgangEnabled: eventRow.rows[0].rundgang_enabled,
			returnToTablesAfterOrder: eventRow.rows[0].return_to_tables_after_order,
			telemetrieEnabled: eventRow.rows[0].telemetrie_enabled
		},
		categories: categories.rows.map((c) => ({ name: c.name, sortOrder: c.sort_order })),
		products: products.rows.map((p) => ({
			name: p.name,
			categoryName: p.category_id ? (categoryNameById.get(p.category_id) ?? null) : null,
			price: Number(p.price),
			stock: p.stock,
			isPseudo: p.is_pseudo,
			isMixable: p.is_mixable,
			mixSingle: p.mix_single,
			stationName: (() => {
				const stationId = stationIdByProductId.get(p.id);
				return stationId ? (stationNameById.get(stationId) ?? null) : null;
			})(),
			ingredientNames: ingredientNamesByProduct.get(p.id) ?? []
		})),
		rooms: rooms.rows.map((r) => ({ label: r.label, sortOrder: r.sort_order, tables: tablesByRoom.get(r.id) ?? [] })),
		stations: stations.rows.map((s) => ({
			name: s.name,
			bonMode: s.bon_mode,
			releaseDelaySeconds: s.release_delay_seconds,
			sortOrder: s.sort_order,
			arbeitsbonSchliesstAb: s.arbeitsbon_schliesst_ab
		})),
		// PIN bewusst NICHT im Profil: Ein Zugriffsgeheimnis gehört nicht in
		// eine Datei, die weitergereicht und geklont wird (Migration 0031).
		staff: staff.rows.map((s) => ({ name: s.name, role: s.role, allowedViews: s.allowed_views })),
		bonSettings,
		printers: printers.rows.map((d) => ({
			id: d.id,
			name: d.name,
			transport: d.transport,
			host: d.host,
			port: d.port
		})),
		// Namens-referenziert wie der Rest -- Stationen werden beim Import neu
		// angelegt und haben danach andere IDs.
		stationPrinters: stations.rows
			.filter((st) => st.print_instance_id)
			.map((st) => ({
				stationName: st.name,
				printerName: druckerNameById.get(st.print_instance_id!) ?? ''
			}))
			.filter((z) => z.printerName !== ''),
		posKassePrinterName: eventRow.rows[0].pos_kasse_print_instance_id
			? (druckerNameById.get(eventRow.rows[0].pos_kasse_print_instance_id) ?? null)
			: null,
		agents: agents.rows.map((a) => ({ id: a.id, name: a.name, tokenHash: a.token_hash })),
		deviceRoles: deviceRoles.rows.map((g) => ({
			deviceId: g.device_id,
			role: g.role,
			stationName: g.station_id ? (stationNameById.get(g.station_id) ?? null) : null,
			name: g.name,
			stationAnsicht: g.station_ansicht
		}))
	};
}
