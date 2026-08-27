import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportEventConfig, type EventConfigPayload } from './exportEventConfig.js';
import { importEventConfig, UnknownReferenceError } from './importEventConfig.js';

describe.skipIf(!process.env.DATABASE_URL)('Event-Konfiguration Export/Import', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;

	async function setUpSampleData() {
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label, sort_order) values ($1, $2, $3) returning id', [
				eventId,
				'Festzelt',
				0
			])
		).rows[0].id;
		await pool.query('insert into tables (event_id, room_id, table_number, alias) values ($1, $2, $3, $4)', [
			eventId,
			roomId,
			1,
			'Stammtisch'
		]);
		await pool.query('insert into tables (event_id, room_id, table_number, alias) values ($1, $2, $3, $4)', [
			eventId,
			roomId,
			2,
			null
		]);

		const stationId = (
			await pool.query<{ id: string }>(
				'insert into stations (event_id, name, bon_mode, release_delay_seconds) values ($1, $2, $3, $4) returning id',
				[eventId, 'Küche', 'fertigstellung', 30]
			)
		).rows[0].id;

		const categoryId = (
			await pool.query<{ id: string }>('insert into categories (event_id, name, sort_order) values ($1, $2, $3) returning id', [
				eventId,
				'Gerichte',
				0
			])
		).rows[0].id;

		const ingredientId = (
			await pool.query<{ id: string }>(
				'insert into products (event_id, name, category_id, price, stock, is_pseudo, sort_order) values ($1, $2, $3, $4, $5, $6, $7) returning id',
				[eventId, 'Currywurst', null, 0, 8, true, 0]
			)
		).rows[0].id;
		const dishId = (
			await pool.query<{ id: string }>(
				'insert into products (event_id, name, category_id, price, stock, is_pseudo, sort_order) values ($1, $2, $3, $4, $5, $6, $7) returning id',
				[eventId, 'Currywurst mit Pommes', categoryId, 7.5, null, false, 1]
			)
		).rows[0].id;
		await pool.query('insert into product_ingredients (product_id, ingredient_id) values ($1, $2)', [dishId, ingredientId]);
		await pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [dishId, stationId]);

		await pool.query('insert into staff (event_id, name, role, allowed_views) values ($1, $2, $3, $4)', [
			eventId,
			'Manuel',
			'kellner',
			['bedienung', 'verwaltung']
		]);

		await pool.query(
			`insert into bon_settings (event_id, header_text, footer_text, show_prices, show_waiter, updated_at)
			 values ($1, $2, $3, $4, $5, now())`,
			[eventId, 'Vereinsfest', 'Danke!', true, false]
		);
	}

	beforeAll(async () => {
		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('backup-test') returning id")).rows[0].id;
		await setUpSampleData();
	});

	afterAll(async () => {
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	it('exportiert Kategorien/Produkte/Räume/Tische/Stationen/Personal/Bon-Layout mit Namens-Referenzen statt IDs', async () => {
		const payload = await exportEventConfig(pool, eventId);
		expect(payload).not.toBeNull();
		const p = payload!;

		expect(p.format).toBe('prosit-event-config');
		expect(p.categories).toEqual([{ name: 'Gerichte', sortOrder: 0 }]);
		expect(p.rooms).toEqual([
			{
				label: 'Festzelt',
				sortOrder: 0,
				tables: [
					{ tableNumber: 1, alias: 'Stammtisch' },
					{ tableNumber: 2, alias: null }
				]
			}
		]);
		expect(p.stations).toEqual([{ name: 'Küche', bonMode: 'fertigstellung', releaseDelaySeconds: 30 }]);
		// Der PIN gehört bewusst NICHT ins Profil (Migration 0031): Ein
		// Zugriffsgeheimnis hat in einer Datei nichts verloren, die
		// weitergereicht und für Folgefeste geklont wird.
		expect(p.staff).toEqual([{ name: 'Manuel', role: 'kellner', allowedViews: ['bedienung', 'verwaltung'] }]);
		expect(p.bonSettings).toEqual({
			headerText: 'Vereinsfest',
			footerText: 'Danke!',
			showPrices: true,
			showWaiter: false,
			// Umlaute umschreiben statt der Zeichentabelle des Geräts zu
			// vertrauen -- gehört zur Sicherung, sonst ginge die Einstellung
			// beim Wiederherstellen verloren.
			asciiOnly: true,
			// Layout aus Migration 0028 -- gehört aus demselben Grund dazu:
			// Papierbreite und Schriftgrößen sind eingerichtete Werte, keine
			// Laufzeitdaten.
			paperWidthMm: 58,
			font: 'a',
			titleSize: 2,
			productSize: 1,
			showOrderedAt: true,
			showPrintedAt: true,
			// Bausteinliste (Migration 0029): leer heisst "noch nie im Editor
			// bearbeitet" -- der Server leitet die Liste dann aus den Feldern
			// darueber ab. Genau so gehoert sie in die Sicherung, sonst
			// fixierte ein Export einen Stand, den niemand eingestellt hat.
			blocks: []
		});

		const dish = p.products.find((x) => x.name === 'Currywurst mit Pommes');
		expect(dish).toEqual({
			name: 'Currywurst mit Pommes',
			categoryName: 'Gerichte',
			price: 7.5,
			stock: null,
			isPseudo: false,
			isMixable: false,
			stationName: 'Küche',
			ingredientNames: ['Currywurst']
		});
		const ingredient = p.products.find((x) => x.name === 'Currywurst');
		expect(ingredient).toEqual({
			name: 'Currywurst',
			categoryName: null,
			price: 0,
			stock: 8,
			isPseudo: true,
			isMixable: false,
			stationName: null,
			ingredientNames: []
		});
	});

	it('null bei unbekanntem Event', async () => {
		expect(await exportEventConfig(pool, '00000000-0000-0000-0000-000000000000')).toBeNull();
	});

	it('importEventConfig ersetzt den kompletten Stand und liefert ihn beim erneuten Export identisch zurück (Roundtrip)', async () => {
		const before = await exportEventConfig(pool, eventId);

		const client = await pool.connect();
		try {
			await client.query('begin');
			const summary = await importEventConfig(client, eventId, before!);
			await client.query('commit');
			expect(summary).toEqual({ categories: 1, products: 2, rooms: 1, tables: 2, stations: 1, staff: 1 });
		} finally {
			client.release();
		}

		const after = await exportEventConfig(pool, eventId);
		// exportedAt unterscheidet sich naturgemäß -- der Rest muss exakt gleich sein.
		expect({ ...after, exportedAt: null }).toEqual({ ...before, exportedAt: null });
	});

	it('bricht bei unbekannter Namensreferenz mit UnknownReferenceError ab, ohne etwas zu verändern (Rollback)', async () => {
		const before = await exportEventConfig(pool, eventId);
		const broken: EventConfigPayload = {
			...before!,
			products: [...before!.products, { ...before!.products[0], name: 'Kaputtes Produkt', categoryName: 'Nie angelegt' }]
		};

		const client = await pool.connect();
		try {
			await client.query('begin');
			await expect(importEventConfig(client, eventId, broken)).rejects.toThrow(UnknownReferenceError);
			await client.query('rollback');
		} finally {
			client.release();
		}

		const after = await exportEventConfig(pool, eventId);
		expect({ ...after, exportedAt: null }).toEqual({ ...before, exportedAt: null });
	});

	it('nimmt die Tischauswahl-Einstellung mit -- auch wenn sie vom Standard abweicht', async () => {
		// Der Roundtrip-Test oben allein wuerde das nicht merken: steht ein Feld
		// auf beiden Seiten auf dem Default, sieht "ganz vergessen" genauso aus
		// wie "korrekt uebertragen" (Migration 0026).
		await pool.query("update events set table_entry_mode = 'nummer' where id = $1", [eventId]);
		const gesichert = await exportEventConfig(pool, eventId);
		expect(gesichert!.event.tableEntryMode).toBe('nummer');

		await pool.query("update events set table_entry_mode = 'liste' where id = $1", [eventId]);
		const client = await pool.connect();
		try {
			await client.query('begin');
			await importEventConfig(client, eventId, gesichert!);
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ table_entry_mode: string }>(
			'select table_entry_mode from events where id = $1',
			[eventId]
		);
		expect(rows[0].table_entry_mode).toBe('nummer');
		await pool.query("update events set table_entry_mode = 'liste' where id = $1", [eventId]);
	});
	it('nimmt das Mixgetränk-Kennzeichen mit -- sonst kommt es als Kombigericht zurück', async () => {
		/**
		 * Genau wie beim Tischauswahl-Modus darüber merkt der allgemeine
		 * Roundtrip-Test das nicht: Alle Seed-Produkte stehen auf
		 * `is_mixable = false`, und "ganz vergessen" sieht dann genauso aus wie
		 * "korrekt übertragen".
		 *
		 * Real aufgefallen (2026-08-27) beim Planen des Konfigurations-Ausrollens:
		 * Der Export kannte `isPseudo`, aber nicht `isMixable` (Migration 0037).
		 * Ein Export als "Startpunkt fürs nächste Fest" hätte jedes Mixgetränk
		 * stillschweigend in ein normales Kombigericht verwandelt -- inklusive
		 * Bedeutungswechsel der Zutatenliste: aus der Auswahlliste wäre ein
		 * festes Rezept geworden.
		 */
		await pool.query("update products set is_mixable = true where event_id = $1 and name = 'Currywurst mit Pommes'", [
			eventId
		]);
		const gesichert = await exportEventConfig(pool, eventId);
		expect(gesichert!.products.find((p) => p.name === 'Currywurst mit Pommes')!.isMixable).toBe(true);

		await pool.query("update products set is_mixable = false where event_id = $1", [eventId]);
		const client = await pool.connect();
		try {
			await client.query('begin');
			await importEventConfig(client, eventId, gesichert!);
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ is_mixable: boolean }>(
			"select is_mixable from products where event_id = $1 and name = 'Currywurst mit Pommes'",
			[eventId]
		);
		expect(rows[0].is_mixable, 'Mixgetränk kam als normales Produkt zurück').toBe(true);
		await pool.query('update products set is_mixable = false where event_id = $1', [eventId]);
	});
});
