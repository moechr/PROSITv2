import type { Pool } from 'pg';

/**
 * Name des Demo-Events. Hier statt in `routes/demo.ts`, weil seit
 * `scheduledDemoReset.ts` (Ebene 12, öffentliche Vorführung) **zwei**
 * Aufrufer denselben Namen brauchen -- der manuelle Reset-Knopf UND der
 * automatische Intervall-Reset. Eine Konstante statt zwei getrennter
 * String-Literale, die auseinanderlaufen könnten.
 */
export const DEMO_EVENT_NAME = 'Demo-Fest';

/**
 * Demo-/Dev-Datensatz anlegen -- herausgelöst aus db/seed.ts (Ebene 12,
 * hands-on gewünscht 2026-08-24: "wäre es geschickt in der verwaltung ein
 * 'demodaten füllen' bzw. komplett reset funktion zu ergänzen und das aus
 * dem deploy skript zu entfernen?"). Auslöser war ein echter Vorfall: der
 * bisherige nächtliche `infra/demo-deploy.sh`-Lauf setzte den Datensatz
 * automatisch um 03:00 UTC zurück -- jede zu diesem Zeitpunkt noch lokal in
 * der Outbox wartende Bestellung zeigte danach auf einen Tisch, den es
 * nicht mehr gab (siehe [[project_prosit_...]]-artige Notiz, Session vom
 * 2026-08-24). Jetzt: ausschließlich manuell ausgelöst, über
 * `routes/demo.ts` -- das Deploy-Skript rollt nur noch Code aus, fasst die
 * Daten nicht mehr an.
 *
 * Idempotent: löscht ein vorheriges Event mit demselben Namen, bevor neu
 * angelegt wird -- `db/seed.ts` (CLI, lokale Entwicklung) und der neue
 * HTTP-Endpunkt teilen sich diese eine Funktion, damit es nur eine Quelle
 * der Wahrheit für "was steht im Demo-/Dev-Datensatz" gibt.
 */
export async function seedDemoEvent(pool: Pool, eventName: string): Promise<{ eventId: string; summary: string }> {
	// Bestellungen ZUERST, dann das Event (Migration 0037). Grund: Ein Event
	// hat zwei unabhängige Kinderstränge -- `products` und `orders`. Beim
	// Aufräumen über das Event allein steht die Reihenfolge nicht fest, und
	// `order_line_components.ingredient_id` ist bewusst `on delete restrict`
	// (eine Zutat, die in einer gebuchten Bestellung steckt, darf nicht unter
	// der Historie weggelöscht werden -- gleiche Linie wie
	// `order_lines.product_id`). Trifft Postgres zuerst auf die Produkte,
	// blockiert genau diese Sicherung das Löschen. Die Bestellungen vorab
	// wegzuräumen löst die Verweise auf (orders -> order_lines ->
	// order_line_components hängen alle an `on delete cascade`) und macht die
	// Reihenfolge unabhängig von der Laune des Planers.
	await pool.query(
		'delete from orders where event_id in (select id from events where name = $1)',
		[eventName]
	);
	await pool.query('delete from events where name = $1', [eventName]);

	// Sofortabrechnung, Bestätigung vor dem Kassieren und die Halte-Pause
	// beim Nachrücken kommen NICHT explizit hier rein, sondern über den
	// Spalten-Default aus Migration 0036 (true seit 2026-08-25, hands-on
	// gewünscht: "für demo und verwaltung default die abrechnung direkt
	// öffnen, die sicherheitsabfrage bei der abrechnung aktiv und das
	// nachrücken bei der ausgabe aktivieren") -- eine Zeile ohne diese drei
	// Spalten in der insert-Liste übernimmt automatisch den DB-Default,
	// keine Duplizierung der drei Werte hier nötig.
	const {
		rows: [event]
	} = await pool.query<{ id: string }>('insert into events (name) values ($1) returning id', [eventName]);

	// Login-Personalauswahl zieht seit Ebene 11 (2026-08-08) direkt aus der
	// staff-Tabelle statt einer lokalen Fixture-Liste -- ohne diesen Seed
	// wäre eine frische Installation ohne jedes Personal, der Login-Dropdown
	// entsprechend leer (fällt dann auf ein Freitext-Namensfeld zurück,
	// funktioniert also auch so, aber drei Demo-Personen sind der
	// realistischere Startzustand). Namen bewusst identisch zur alten
	// $lib/data/mock.ts-Fixture, auf die die ganze e2e-Suite ohnehin schon
	// verweist (Christoph/Hermine in mehreren Specs).
	await pool.query(
		// Rechte gleich mitgeben (Migration 0031): Ohne sie greift die
		// Vorgabe 'bedienung', und niemand käme an Ausgabe oder Verwaltung.
		// Christoph deckt alles ab (die e2e-Suite meldet sich als er in jeder
		// Ansicht an), die anderen bekommen einen realistischen Zuschnitt.
		// Anna: alles außer Verwaltung (hands-on gewünscht, 2026-09-01). Peter
		// (neu, hands-on gewünscht): nur Bedienung und Ausgabe.
		`insert into staff (event_id, name, role, allowed_views) values
			($1, 'Christoph', 'admin', array['bedienung','kasse','station','verwaltung']),
			($1, 'Hermine', 'kellner', array['bedienung','kasse']),
			($1, 'Anna', 'kellner', array['bedienung','kasse','station']),
			($1, 'Peter', 'kellner', array['bedienung','station'])`,
		[event.id]
	);

	const room = (label: string, sortOrder: number) =>
		pool
			.query<{ id: string }>('insert into rooms (event_id, label, sort_order) values ($1, $2, $3) returning id', [
				event.id,
				label,
				sortOrder
			])
			.then((r) => r.rows[0].id);

	// Tischnummer ist das Primäre (Ebene 11, hands-on gemeldet, 2026-08-08:
	// "Die Tischnummer sollte ... überall das präsente sein. Basis soll
	// überall die tischnummer sein"), `alias` nur noch eine optionale
	// Zusatzbenennung -- "Stammtisch" demonstriert genau diesen Fall
	// (Tisch 1 · Stammtisch), alle anderen brauchen keinen.
	const table = (roomId: string, tableNumber: number, alias: string | null = null) =>
		pool.query('insert into tables (event_id, room_id, table_number, alias) values ($1, $2, $3, $4)', [
			event.id,
			roomId,
			tableNumber,
			alias
		]);

	const festzelt = await room('Festzelt', 0);
	await table(festzelt, 1, 'Stammtisch');
	await table(festzelt, 2);
	await table(festzelt, 3);
	await table(festzelt, 4);
	await table(festzelt, 5);
	await table(festzelt, 6);

	const biergarten = await room('Biergarten', 1);
	await table(biergarten, 10);
	await table(biergarten, 11);
	await table(biergarten, 12);
	await table(biergarten, 13);

	// release_delay_seconds demonstriert das Änderungsfenster aus Ebene 1: an der
	// Küche kommt eine Bestellung erst nach 30s an (Zeit für den Kellner, einen
	// Tippfehler noch zu stornieren, bevor die Küche etwas sieht). An der Theke
	// ist 0 bewusst gesetzt — entspricht OrderSprinters "Nur Arbeitsbons"-Modus,
	// sofort sichtbar, danach nur noch stornierbar. Beides frei pro Station
	// einstellbar, hier nur als Demo-Werte.
	const {
		rows: [kueche]
	} = await pool.query<{ id: string }>(
		"insert into stations (event_id, name, bon_mode, release_delay_seconds) values ($1, 'Küche', 'fertigstellung', 30) returning id",
		[event.id]
	);
	const {
		rows: [pizzaofen]
	} = await pool.query<{ id: string }>(
		"insert into stations (event_id, name, bon_mode, release_delay_seconds) values ($1, 'Pizza-Ofen', 'fertigstellung', 30) returning id",
		[event.id]
	);
	const {
		rows: [theke]
	} = await pool.query<{ id: string }>(
		"insert into stations (event_id, name, bon_mode, release_delay_seconds) values ($1, 'Theke', 'fertigstellung', 0) returning id",
		[event.id]
	);

	// Eigene Kategorien-Tabelle statt Freitext (Ebene 11, db/migrations/0008_categories.sql).
	const category = (name: string, sortOrder: number) =>
		pool
			.query<{ id: string }>('insert into categories (event_id, name, sort_order) values ($1, $2, $3) returning id', [
				event.id,
				name,
				sortOrder
			])
			.then((r) => r.rows[0].id);

	const catGetraenke = await category('Getränke', 0);
	const catCocktails = await category('Cocktails', 1);
	const catBeilage = await category('Beilage', 2);
	const catGerichte = await category('Gerichte', 3);
	const catPizzen = await category('Pizzen', 4);

	const product = (name: string, categoryId: string | null, price: number, stock: number | null, isPseudo = false) =>
		pool
			.query<{ id: string }>(
				'insert into products (event_id, name, category_id, price, stock, is_pseudo) values ($1, $2, $3, $4, $5, $6) returning id',
				[event.id, name, categoryId, price, stock, isPseudo]
			)
			.then((r) => r.rows[0].id);

	// Getränke — unbegrenzt (kein Bestand, stock null), Theke.
	const bier = await product('Bier 0,5l', catGetraenke, 4, null);
	const radler = await product('Radler 0,5l', catGetraenke, 4, null);
	const weizen = await product('Weizen 0,5l', catGetraenke, 4.2, null);
	const spezi = await product('Spezi 0,5l', catGetraenke, 3, null);
	const wasser = await product('Wasser 0,5l', catGetraenke, 2.5, null);

	// Komponenten — reine Zutaten-Bausteine, nicht selbst bestellbar
	// (is_pseudo), deshalb ohne Kategorie: sie tauchen weder als
	// Kategorie-Reiter beim Kellner auf (GET /menu filtert is_pseudo
	// ohnehin komplett heraus) noch in der nach Kategorie gruppierten
	// Speisekarten-Übersicht der Verwaltung, sondern in deren eigenem
	// "Komponenten"-Abschnitt (hands-on gemeldet, 2026-08-08: "die
	// Komponenten sind übergeordnet", keine Kategorie im Sinne der
	// Speisekarte).
	const currywurst = await product('Currywurst', null, 0, 8, true);
	const schnitzelroh = await product('Schnitzel (roh)', null, 0, 6, true);

	// Beilagen — selbst bestellbar UND Zutat in Kombigerichten.
	const pommes = await product('Portion Pommes', catBeilage, 3.5, 12);
	const semmel = await product('Semmel', catBeilage, 1, 20);

	// Gerichte — Küche.
	const currywurstMitPommes = await product('Currywurst mit Pommes', catGerichte, 7.5, null);
	const currywurstMitSemmel = await product('Currywurst mit Semmel', catGerichte, 6, null);
	const schnitzelMitPommes = await product('Schnitzel mit Pommes', catGerichte, 9.5, null);
	const currywurstMitSemmelUndPommes = await product('Currywurst-Teller (Semmel + Pommes)', catGerichte, 8.5, null);

	// Pizzen — eigener Bestand, kein Zutatenmodell nötig (keine geteilte Basis).
	const pizzaSalami = await product('Pizza Salami', catPizzen, 7.5, 10);
	const pizzaMargherita = await product('Pizza Margherita', catPizzen, 6.5, 10);
	const pizzaSchinken = await product('Pizza Schinken', catPizzen, 7.5, 0); // Demo: ausverkauft

	/**
	 * Zusammenstellbare Produkte (Migration 0037, `is_mixable`) -- ohne diese
	 * beiden Zeilen wäre die Demo/Werkbank der einzige Teil von PROSIT, an dem
	 * sich der Baukasten-Weg nicht anfassen lässt: Wer eine Verwaltung zum
	 * ersten Mal sieht, soll ihn sofort BESTELLEN können, nicht erst selbst
	 * ein Produkt dafür anlegen müssen. Bewusst zwei sehr unterschiedliche
	 * Beispiele -- eines mit Getränke-Zutaten, eines mit vorhandenen
	 * Speise-Produkten als Auswahl -- damit auf den ersten Blick klar ist:
	 * Der Mechanismus ist nicht auf Getränke beschränkt (hands-on gemeldet,
	 * 2026-08-29, siehe Kommentar bei `ProductType` in ProductEditor.svelte).
	 */
	const mixProduct = (name: string, categoryId: string | null, price: number) =>
		pool
			.query<{ id: string }>(
				'insert into products (event_id, name, category_id, price, stock, is_mixable) values ($1, $2, $3, $4, null, true) returning id',
				[event.id, name, categoryId, price]
			)
			.then((r) => r.rows[0].id);

	// Eigene, begrenzt vorrätige Komponenten -- damit sich auch das
	// "eine Zutat wird knapp"-Verhalten aus dem Benutzerhandbuch (Abschnitt 7)
	// in der Demo wirklich zeigen lässt, nicht nur behauptet wird. Die
	// Spirituosen sind knapper bemessen als die Filler: so läuft in der Demo
	// zuerst eine Zutat leer, die in MEHREREN Cocktails steckt -- genau der
	// Fall, den ein einzelnes Produkt mit eigenem Bestand nie zeigen kann.
	const wodka = await product('Wodka', null, 0, 24, true);
	const rum = await product('Rum', null, 0, 24, true);
	const gin = await product('Gin', null, 0, 18, true);
	const tequila = await product('Tequila', null, 0, 12, true);
	const saft = await product('Orangensaft', null, 0, 40, true);
	const maracuja = await product('Maracujasaft', null, 0, 30, true);
	const cola = await product('Cola', null, 0, 40, true);
	const tonic = await product('Tonic Water', null, 0, 30, true);
	const bitterLemon = await product('Bitter Lemon', null, 0, 30, true);
	const grenadine = await product('Grenadine', null, 0, 20, true);
	const limette = await product('Limette', null, 0, 25, true);
	const minze = await product('Minze', null, 0, 25, true);

	/**
	 * Eigene Cocktail-Karte (hands-on gewünscht, 2026-08-31). Alle drei
	 * Einträge sind bewusst zusammenstellbar und nicht als feste Rezepte
	 * angelegt: Ein "Cuba Libre" wäre ein ganz normales Produkt mit fester
	 * Zutatenliste -- den Weg zeigt die Demo mit "Currywurst mit Pommes"
	 * schon. Was sie bis jetzt nur an einem einzigen Beispiel zeigte, ist der
	 * Fall "der Gast entscheidet an der Theke". Drei Karten statt einer,
	 * weil erst der Vergleich den Zuschnitt sichtbar macht: derselbe
	 * Mechanismus trägt eine kurze Auswahl (Longdrink), eine lange
	 * (Cocktail) und eine ganz ohne Alkohol.
	 */
	const cocktailNachWahl = await mixProduct('Cocktail nach Wahl', catCocktails, 6.5);
	const longdrinkNachWahl = await mixProduct('Longdrink nach Wahl', catCocktails, 5.5);
	const alkoholfreierCocktail = await mixProduct('Alkoholfreier Cocktail', catCocktails, 4.5);

	// Auswahlliste aus schon vorhandenen, echten Speise-Produkten -- zeigt,
	// dass ein zusammenstellbares Produkt keine eigenen Komponenten braucht:
	// Pommes/Semmel bleiben ganz normal einzeln bestellbar UND stehen hier
	// zusätzlich als Auswahl.
	const beilagenNachWahl = await mixProduct('Beilagen-Teller nach Wahl', catBeilage, 5.5);

	await pool.query(
		`insert into product_ingredients (product_id, ingredient_id) values
			($1, $2), ($1, $3),
			($4, $2), ($4, $5),
			($6, $7), ($6, $3),
			($8, $2), ($8, $3), ($8, $5)`,
		[
			currywurstMitPommes,
			currywurst,
			pommes,
			currywurstMitSemmel,
			semmel,
			schnitzelMitPommes,
			schnitzelroh,
			currywurstMitSemmelUndPommes
		]
	);

	// Auswahllisten der zusammenstellbaren Produkte -- eigene Abfragen statt
	// in die durchnummerierten Parameter oben gemischt, damit die schon
	// unübersichtliche Positionsliste dort nicht noch mehr wird. Aus dem
	// gleichen Grund hier je Produkt eine Zeile mit benannten Zutaten:
	// genau in so einer langen Positionsliste hat sich in diesem Seed schon
	// einmal eine vertauschte Zuordnung versteckt (siehe assignStation).
	const auswahl = (produkt: string, zutaten: string[]) =>
		pool.query(
			`insert into product_ingredients (product_id, ingredient_id)
			 select $1, unnest($2::uuid[])`,
			[produkt, zutaten]
		);

	await auswahl(beilagenNachWahl, [pommes, semmel, currywurst]);
	// Kurze Auswahl: Spirituose und Filler, mehr braucht ein Longdrink nicht.
	await auswahl(longdrinkNachWahl, [wodka, rum, gin, cola, saft, tonic, bitterLemon]);
	// Lange Auswahl -- zeigt, dass die Baukasten-Ansicht auch mit zweistelliger
	// Zutatenzahl noch bedienbar ist (der Fall, der am Handy zuerst kippt).
	await auswahl(cocktailNachWahl, [
		wodka,
		rum,
		gin,
		tequila,
		saft,
		maracuja,
		cola,
		grenadine,
		limette,
		minze
	]);
	// Ohne Alkohol: für Kinder und Fahrer, und zugleich der Beleg, dass eine
	// Auswahlliste sich mit anderen überschneiden darf -- die Säfte stecken
	// in mehreren Karten, der Bestand wird trotzdem nur einmal geführt.
	await auswahl(alkoholfreierCocktail, [saft, maracuja, bitterLemon, tonic, grenadine, limette, minze]);

	// Jedes bestellbare Produkt braucht eine Station (Ebene 7) — sonst taucht
	// eine Bestellung dafür nirgendwo auf, auch nicht verzögert. Pommes/Semmel
	// sind eigenständig bestellbar (nicht nur Zutat), brauchen also selbst
	// auch eine Zuordnung, nicht nur die Kombigerichte, die sie referenzieren.
	//
	// Absichtlich als eigene Funktion statt einem einzigen langen Multi-Row-Insert
	// mit durchnummerierten Parametern — genau so ein Insert hatte hier schon
	// einmal einen Zuordnungsfehler versteckt (Theke/Kellner-Produkte vertauscht),
	// der erst durch den Guardrail unten aufgefallen wäre.
	const assignStation = (productId: string, stationId: string) =>
		pool.query('insert into product_stations (product_id, station_id) values ($1, $2)', [productId, stationId]);

	for (const productId of [
		pommes,
		semmel,
		currywurstMitPommes,
		currywurstMitSemmel,
		schnitzelMitPommes,
		currywurstMitSemmelUndPommes,
		beilagenNachWahl
	]) {
		await assignStation(productId, kueche.id);
	}
	for (const productId of [pizzaSalami, pizzaMargherita, pizzaSchinken]) {
		await assignStation(productId, pizzaofen.id);
	}
	for (const productId of [
		bier,
		radler,
		weizen,
		spezi,
		wasser,
		cocktailNachWahl,
		longdrinkNachWahl,
		alkoholfreierCocktail
	]) {
		await assignStation(productId, theke.id);
	}

	// Guardrail gegen genau den Fehler, der diesen Check ausgelöst hat: ein
	// bestellbares Produkt ohne Stationszuordnung taucht in KEINER Stationsansicht
	// auf (GET /stations/:id/open-lines filtert über product_stations) — nicht
	// verzögert, sondern dauerhaft unsichtbar. Lieber der Seed schlägt laut fehl,
	// als dass das nochmal nur durchs Testen auf dem Handy auffällt.
	const unrouted = await pool.query<{ name: string }>(
		`select p.name from products p
		 where p.event_id = $1 and p.is_pseudo = false
		 and not exists (select 1 from product_stations ps where ps.product_id = p.id)`,
		[event.id]
	);
	if (unrouted.rowCount) {
		throw new Error(`Bestellbare Produkte ohne Stationszuordnung: ${unrouted.rows.map((r) => r.name).join(', ')}`);
	}

	return {
		eventId: event.id,
		summary: `${eventName} angelegt (event_id=${event.id}): 2 Räume, 10 Tische, 3 Stationen, 18 bestellbare Produkte (davon 4 zusammenstellbar, inkl. Cocktail-Karte).`
	};
}
