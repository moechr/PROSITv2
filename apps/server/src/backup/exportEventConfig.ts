import type { Pool } from 'pg';
import { loadBonSettings, type BonSettings } from '../printing/renderTicket.js';

/** Die vier Ansichten, die eine Person sehen darf (Migration 0031). */
export type Ansicht = 'bedienung' | 'kasse' | 'station' | 'verwaltung';

export const BACKUP_FORMAT = 'prosit-event-config';
export const BACKUP_VERSION = 1;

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
		stationName: string | null;
		ingredientNames: string[];
	}[];
	rooms: { label: string; sortOrder: number; tables: { tableNumber: number; alias: string | null }[] }[];
	stations: { name: string; bonMode: 'kein' | 'fertigstellung' | 'eingang'; releaseDelaySeconds: number }[];
	staff: { name: string; role: 'kellner' | 'station' | 'admin'; allowedViews: Ansicht[] }[];
	bonSettings: BonSettings;
}

/**
 * Baut die portable Konfigurations-Momentaufnahme eines Events (siehe
 * routes/backup.ts für die ausführliche Begründung/Abgrenzung). Reine
 * Lesezugriffe, kein `PoolClient`/Transaktion nötig -- `Pool` selbst reicht.
 * `null`, wenn `eventId` nicht existiert.
 */
export async function exportEventConfig(pool: Pool, eventId: string): Promise<EventConfigPayload | null> {
	const [eventRow, categories, products, ingredientEdges, stationEdges, rooms, tables, stations, staff, bonSettings] =
		await Promise.all([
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
			}>(
				`select name, sofortabrechnung_enabled, tip_as_change_enabled,
				        grace_hold_enabled, keep_unprinted_visible, confirm_before_payment, direktverkauf_enabled, allow_oversell, prioritize_direktverkauf,
				        table_entry_mode, show_prep_time_on_menu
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
			}>('select id, name, category_id, price, stock, is_pseudo, is_mixable from products where event_id = $1 order by sort_order, name', [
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
			pool.query<{ id: string; name: string; bon_mode: 'kein' | 'fertigstellung' | 'eingang'; release_delay_seconds: number }>(
				'select id, name, bon_mode, release_delay_seconds from stations where event_id = $1 order by sort_order, name',
				[eventId]
			),
			pool.query<{ name: string; role: 'kellner' | 'station' | 'admin'; allowed_views: Ansicht[] }>(
				'select name, role, allowed_views from staff where event_id = $1 order by name',
				[eventId]
			),
			loadBonSettings(pool, eventId)
		]);

	if (!eventRow.rows[0]) return null;

	const categoryNameById = new Map(categories.rows.map((c) => [c.id, c.name]));
	const productNameById = new Map(products.rows.map((p) => [p.id, p.name]));
	const stationNameById = new Map(stations.rows.map((s) => [s.id, s.name]));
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
			showPrepTimeOnMenu: eventRow.rows[0].show_prep_time_on_menu
		},
		categories: categories.rows.map((c) => ({ name: c.name, sortOrder: c.sort_order })),
		products: products.rows.map((p) => ({
			name: p.name,
			categoryName: p.category_id ? (categoryNameById.get(p.category_id) ?? null) : null,
			price: Number(p.price),
			stock: p.stock,
			isPseudo: p.is_pseudo,
			isMixable: p.is_mixable,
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
			releaseDelaySeconds: s.release_delay_seconds
		})),
		// PIN bewusst NICHT im Profil: Ein Zugriffsgeheimnis gehört nicht in
		// eine Datei, die weitergereicht und geklont wird (Migration 0031).
		staff: staff.rows.map((s) => ({ name: s.name, role: s.role, allowedViews: s.allowed_views })),
		bonSettings
	};
}
