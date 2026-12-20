import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportEventConfig, type EventConfigPayload } from './exportEventConfig.js';
import { importEventConfig, importEventConfigSchema, UnknownReferenceError } from './importEventConfig.js';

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
			'Christoph',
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
		expect(p.stations).toEqual([
			{ name: 'Küche', bonMode: 'fertigstellung', releaseDelaySeconds: 30, sortOrder: 0, arbeitsbonSchliesstAb: false }
		]);
		// Der PIN gehört bewusst NICHT ins Profil (Migration 0031): Ein
		// Zugriffsgeheimnis hat in einer Datei nichts verloren, die
		// weitergereicht und für Folgefeste geklont wird.
		expect(p.staff).toEqual([{ name: 'Christoph', role: 'kellner', allowedViews: ['bedienung', 'verwaltung'] }]);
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
			blocks: [],
			// Direktverkaufs-Layouts (Migration 0048) -- dieselbe Regel: leer
			// = Standard, und die Aufteilung gehört zum eingerichteten Fest.
			dvBlocks: [],
			receiptBlocks: [],
			dvTicketMode: 'je_position',
			language: 'de',
			// Migration 0053: das Testfest ist frisch angelegt, also 'kompakt'
			// mit knappem Abriss -- und die Vorlage gehört ins Profil, sonst
			// bekäme ein eingespieltes Fest mit leeren Listen einen anderen Bon.
			tableTicketMode: 'je_position',
			knapperAbriss: true,
			vorgabe: 'kompakt'
		});

		const dish = p.products.find((x) => x.name === 'Currywurst mit Pommes');
		expect(dish).toEqual({
			name: 'Currywurst mit Pommes',
			categoryName: 'Gerichte',
			price: 7.5,
			stock: null,
			isPseudo: false,
			isMixable: false,
			mixSingle: false,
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
			mixSingle: false,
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
			expect(summary).toEqual({
				categories: 1,
				products: 2,
				rooms: 1,
				tables: 2,
				stations: 1,
				staff: 1,
				// Ab Profil v2 (Migration 0039) -- hier 0, weil dieses
				// Testevent weder Drucker noch Geräte-Rollen hat.
				printers: 0,
				deviceRoles: 0
			});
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
	it('nimmt die Preis-Override-Einstellung mit -- auch wenn sie vom Standard (aus) abweicht', async () => {
		// Dieselbe Falle wie beim Tischauswahl-Modus darüber (Migration 0043):
		// der Standard ist AUS, "ganz vergessen" sähe also genauso aus wie
		// "korrekt übertragen", wenn der Test nur den Default prüfen würde.
		await pool.query('update events set price_override_enabled = true where id = $1', [eventId]);
		const gesichert = await exportEventConfig(pool, eventId);
		expect(gesichert!.event.priceOverrideEnabled).toBe(true);

		await pool.query('update events set price_override_enabled = false where id = $1', [eventId]);
		const client = await pool.connect();
		try {
			await client.query('begin');
			await importEventConfig(client, eventId, gesichert!);
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ price_override_enabled: boolean }>(
			'select price_override_enabled from events where id = $1',
			[eventId]
		);
		expect(rows[0].price_override_enabled).toBe(true);
		await pool.query('update events set price_override_enabled = false where id = $1', [eventId]);
	});
	it('nimmt die Produktauswahl-Einstellung mit -- auch wenn sie vom Standard (Kacheln) abweicht', async () => {
		// Dieselbe Falle wie bei Tischauswahl-Modus/Preis-Override darüber
		// (Migration 0045): der Standard ist 'kacheln', "ganz vergessen" sähe
		// also genauso aus wie "korrekt übertragen", wenn der Test nur den
		// Default prüfen würde.
		await pool.query("update events set product_picker_mode = 'suche' where id = $1", [eventId]);
		const gesichert = await exportEventConfig(pool, eventId);
		expect(gesichert!.event.productPickerMode).toBe('suche');

		await pool.query("update events set product_picker_mode = 'kacheln' where id = $1", [eventId]);
		const client = await pool.connect();
		try {
			await client.query('begin');
			await importEventConfig(client, eventId, gesichert!);
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ product_picker_mode: string }>(
			'select product_picker_mode from events where id = $1',
			[eventId]
		);
		expect(rows[0].product_picker_mode).toBe('suche');
		await pool.query("update events set product_picker_mode = 'kacheln' where id = $1", [eventId]);
	});
	it('nimmt "zurück zur Tischliste" mit -- auch wenn es vom Standard (an) abweicht', async () => {
		// Migration 0057, Feedback Weihnachtsfeier 2026-12-19. Dieselbe Falle wie
		// darüber: der Standard ist AN, "vergessen" sähe also aus wie "übertragen",
		// prüfte der Test nur den Default.
		await pool.query('update events set return_to_tables_after_order = false where id = $1', [eventId]);
		const gesichert = await exportEventConfig(pool, eventId);
		expect(gesichert!.event.returnToTablesAfterOrder).toBe(false);

		await pool.query('update events set return_to_tables_after_order = true where id = $1', [eventId]);
		const client = await pool.connect();
		try {
			await client.query('begin');
			await importEventConfig(client, eventId, gesichert!);
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ return_to_tables_after_order: boolean }>(
			'select return_to_tables_after_order from events where id = $1',
			[eventId]
		);
		expect(rows[0].return_to_tables_after_order).toBe(false);
		await pool.query('update events set return_to_tables_after_order = true where id = $1', [eventId]);
	});

	it('liest ältere Sicherungen ohne "zurück zur Tischliste" mit Standard AN', async () => {
		const gesichert = await exportEventConfig(pool, eventId);
		const alt = structuredClone(gesichert!) as unknown as { event: Record<string, unknown> };
		delete alt.event.returnToTablesAfterOrder;
		expect(importEventConfigSchema.parse(alt).event.returnToTablesAfterOrder).toBe(true);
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
		await pool.query("update products set is_mixable = true, mix_single = true where event_id = $1 and name = 'Currywurst mit Pommes'", [
			eventId
		]);
		const gesichert = await exportEventConfig(pool, eventId);
		expect(gesichert!.products.find((p) => p.name === 'Currywurst mit Pommes')!.isMixable).toBe(true);
		expect(gesichert!.products.find((p) => p.name === 'Currywurst mit Pommes')!.mixSingle).toBe(true);

		await pool.query("update products set is_mixable = false, mix_single = false where event_id = $1", [eventId]);
		const client = await pool.connect();
		try {
			await client.query('begin');
			await importEventConfig(client, eventId, gesichert!);
			await client.query('commit');
		} finally {
			client.release();
		}

		const { rows } = await pool.query<{ is_mixable: boolean; mix_single: boolean }>(
			"select is_mixable, mix_single from products where event_id = $1 and name = 'Currywurst mit Pommes'",
			[eventId]
		);
		expect(rows[0].is_mixable, 'Mixgetränk kam als normales Produkt zurück').toBe(true);
		expect(rows[0].mix_single, '"nur eine Auswahl" ging beim Umzug verloren').toBe(true);
		await pool.query('update products set is_mixable = false where event_id = $1', [eventId]);
	});
	/**
	 * Festprofil (Migration 0039): Drucker, Zuordnungen, Agenten und
	 * Geräte-Rollen gehören seit v2 mit ins Profil.
	 */
	describe('Festprofil', () => {
		async function druckerAnlegen(name: string, host: string): Promise<string> {
			const { rows } = await pool.query<{ id: string }>(
				`insert into print_instances (event_id, name, transport, host, port)
				 values ($1, $2, 'network', $3, 9100) returning id`,
				[eventId, name, host]
			);
			return rows[0].id;
		}

		async function importiere(daten: Parameters<typeof importEventConfig>[2]) {
			const client = await pool.connect();
			try {
				await client.query('begin');
				await importEventConfig(client, eventId, daten);
				await client.query('commit');
			} finally {
				client.release();
			}
		}

		it('nimmt Drucker, Zuordnung und POS-Drucker mit -- inklusive der UUID', async () => {
			const druckerId = await druckerAnlegen(`Theke-Drucker ${randomUUID()}`, '192.168.1.50');
			const { rows: stationRows } = await pool.query<{ id: string; name: string }>(
				'select id, name from stations where event_id = $1 limit 1',
				[eventId]
			);
			await pool.query('update stations set print_instance_id = $2 where id = $1', [stationRows[0].id, druckerId]);
			await pool.query('update events set pos_kasse_print_instance_id = $2 where id = $1', [eventId, druckerId]);

			const profil = await exportEventConfig(pool, eventId);
			expect(profil!.printers!.some((d) => d.id === druckerId)).toBe(true);
			expect(profil!.stationPrinters!.some((z) => z.stationName === stationRows[0].name)).toBe(true);
			expect(profil!.posKassePrinterName).not.toBeNull();

			await pool.query('update stations set print_instance_id = null where event_id = $1', [eventId]);
			await pool.query('update events set pos_kasse_print_instance_id = null where id = $1', [eventId]);
			await importiere(profil!);

			const { rows: danach } = await pool.query<{ print_instance_id: string | null }>(
				'select print_instance_id from stations where event_id = $1 and name = $2',
				[eventId, stationRows[0].name]
			);
			expect(danach[0].print_instance_id, 'Drucker-Zuordnung kam nicht zurück').toBe(druckerId);

			const { rows: ev } = await pool.query<{ pos_kasse_print_instance_id: string | null }>(
				'select pos_kasse_print_instance_id from events where id = $1',
				[eventId]
			);
			expect(ev[0].pos_kasse_print_instance_id, 'POS-Drucker ging verloren').toBe(druckerId);
		});

		it('behält die UUID -- sonst zeigt die config.json jedes Agenten ins Leere', async () => {
			const druckerId = await druckerAnlegen(`Agent-Drucker ${randomUUID()}`, '192.168.1.60');
			const profil = await exportEventConfig(pool, eventId);
			await importiere(profil!);

			const { rows } = await pool.query<{ id: string }>('select id from print_instances where id = $1', [druckerId]);
			expect(rows, 'Drucker wurde unter neuer ID angelegt statt beibehalten').toHaveLength(1);
		});

		it('markiert übernommene Adressen als ungeprüft -- sie stammen vom letzten Ort', async () => {
			const druckerId = await druckerAnlegen(`Adress-Drucker ${randomUUID()}`, '10.0.0.5');
			await pool.query('update print_instances set address_confirmed_at = now() where id = $1', [druckerId]);
			const profil = await exportEventConfig(pool, eventId);
			await importiere(profil!);

			const { rows } = await pool.query<{ address_confirmed_at: Date | null }>(
				'select address_confirmed_at from print_instances where id = $1',
				[druckerId]
			);
			expect(rows[0].address_confirmed_at, 'Adresse galt nach dem Restore als bestätigt').toBeNull();
		});

		it('nimmt Geräte-Rollen mit', async () => {
			const { rows: st } = await pool.query<{ id: string; name: string }>(
				'select id, name from stations where event_id = $1 limit 1',
				[eventId]
			);
			const geraet = `test-device-${randomUUID()}`;
			await pool.query(
				"insert into device_roles (device_id, event_id, role, station_id, name, station_ansicht) values ($1, $2, 'station', $3, 'Theke links', 'gesamt')",
				[geraet, eventId, st[0].id]
			);

			const profil = await exportEventConfig(pool, eventId);
			expect(profil!.deviceRoles!.some((g) => g.deviceId === geraet)).toBe(true);

			await pool.query('delete from device_roles where event_id = $1', [eventId]);
			await importiere(profil!);

			const { rows } = await pool.query<{ name: string | null; station_ansicht: string | null }>(
				'select name, station_ansicht from device_roles where event_id = $1 and device_id = $2',
				[eventId, geraet]
			);
			expect(rows[0]?.name, 'Geräte-Rolle kam nicht zurück').toBe('Theke links');
			expect(rows[0]?.station_ansicht, 'Ansicht der Ausgabestelle ging beim Umzug verloren').toBe('gesamt');
		});

		it('eine v1-Datei ohne Drucker-Abschnitte verliert die vorhandene Zuordnung NICHT', async () => {
			/**
			 * Regressionstest für einen Fehler, der schon vor dem Festprofil
			 * wirkte: `delete from stations` nahm `print_instance_id` jedes Mal
			 * mit. Wer nur seine Speisekarte einspielte, musste danach jede
			 * Ausgabestelle neu zuweisen -- ohne dass irgendwo stand, warum.
			 */
			const druckerId = await druckerAnlegen(`Alt-Drucker ${randomUUID()}`, '192.168.1.70');
			const { rows: st } = await pool.query<{ id: string; name: string }>(
				'select id, name from stations where event_id = $1 limit 1',
				[eventId]
			);
			await pool.query('update stations set print_instance_id = $2 where id = $1', [st[0].id, druckerId]);

			// Profil auf v1-Stand zurückstutzen: genau das, was eine alte Datei enthält.
			const profil = await exportEventConfig(pool, eventId);
			const alteDatei = { ...profil! };
			delete alteDatei.printers;
			delete alteDatei.stationPrinters;
			delete alteDatei.posKassePrinterName;
			delete alteDatei.agents;
			delete alteDatei.deviceRoles;

			await importiere(alteDatei);

			const { rows } = await pool.query<{ print_instance_id: string | null }>(
				'select print_instance_id from stations where event_id = $1 and name = $2',
				[eventId, st[0].name]
			);
			expect(rows[0].print_instance_id, 'alte Datei hat die Drucker-Zuordnung gelöscht').toBe(druckerId);
		});
	});
});
