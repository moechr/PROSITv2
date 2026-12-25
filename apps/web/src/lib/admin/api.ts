import { lokalesDatum } from '$lib/zeitstempel';
import { i18n, t } from '$lib/i18n/index.svelte';
import { apiBase } from '../api';
import { clockSync } from '../clockSync.svelte';
import { fetchWithTimeout } from '../fetchWithTimeout';

/**
 * Jeder Aufruf in dieser Datei geht an den Server und braucht seit Ebene 11
 * ein gültiges Token.
 *
 * Bewusst EIN Helfer statt 46-mal `fetch` mit von Hand angehängtem Header:
 * Der Header sitzt schon zentral in `fetchWithTimeout` -- hier fehlte bisher
 * nur, dass die Verwaltungs-Aufrufe überhaupt dort durchgehen. Sie taten es
 * nicht, was beim Einführen der Sperre sofort auffiel: Die halbe Verwaltung
 * bekam 401, obwohl die Anmeldung stimmte.
 *
 * 15s statt der 8s-Vorgabe: Verwaltungs-Aufrufe schreiben teils größere
 * Datenmengen (Speisekarten-Import, Sortierläufe) und sind, anders als eine
 * Bestellung im Zelt, nicht zeitkritisch.
 */
const authFetch = (url: string, init?: RequestInit) => fetchWithTimeout(url, init ?? {}, 15000);

/**
 * `transport` = WIE der Drucker erreicht wird (Ebene 8, 2026-08-10) -- nicht
 * "von welcher Station er seine Daten bekommt", siehe Migration 0017 und
 * docs/architecture.md:
 * - 'manual'  Job wartet, wird hier in der Verwaltung bestätigt
 * - 'network' Server schickt die Bytes selbst an host:port
 * - 'agent'   ein lokaler Prozess holt sie ab (USB-Drucker)
 */
export type PrintTransport = 'manual' | 'network' | 'agent';

export interface PrintInstance {
	id: string;
	name: string;
	transport: PrintTransport;
	host: string | null;
	port: number | null;
	/** Letztes Lebenszeichen (ms seit Epoch): erfolgreicher Druck bzw. Agent-Abruf. */
	lastSeenAt: number | null;
	lastError: string | null;
	lastErrorAt: number | null;
	/**
	 * Wann die Adresse zuletzt durch einen erfolgreichen Testdruck bestätigt
	 * wurde (Migration 0039). `null` = ungeprüft -- typischerweise frisch aus
	 * einem Festprofil übernommen und damit eine Adresse vom LETZTEN Ort.
	 */
	addressConfirmedAt: number | null;
	pendingJobs: number;
	/**
	 * Aufträge, die zu alt zum Drucken waren (Rückstau-Schutz, Server:
	 * printing/jobExpiry.ts). Nicht gedruckt, aber auch nicht verloren --
	 * der Nachdruck an der Ausgabestelle reiht sie wieder ein.
	 */
	expiredJobs: number;
	/**
	 * Aufträge, die im Drucksystem des Agent-Rechners stecken. Für PROSIT
	 * gelten sie schon als gedruckt. `null` = keine frische Meldung.
	 */
	geraetJobs: number | null;
	/** Stand von "Warteschlange am Gerät leeren" (Server: printing/druckstau.ts). */
	geraetLeeren:
		| { stand: 'laeuft' }
		| { stand: 'keine_antwort' }
		| { stand: 'fertig'; entfernt: number; uebrig: number; fehler: string | null }
		| null;
}

/** Gekoppelter lokaler Druck-Agent (Ebene 8, Stufe 2). */
export interface PrintAgent {
	id: string;
	name: string;
	/** Letzter Abruf des Agenten -- unterscheidet "läuft" von "steht". */
	lastSeenAt: number | null;
	createdAt: number;
}

export async function fetchPrintAgents(): Promise<PrintAgent[]> {
	const res = await ok(await authFetch(`${apiBase}/print-agents`), t('drucker.agentenLadenFehler'));
	const data = (await res.json()) as { agents: PrintAgent[] };
	return data.agents;
}

/** Erzeugt einen kurzlebigen Code, den der Agent bei seiner Einrichtung einmal eingibt. */
export async function createPairingCode(): Promise<{ code: string; expiresAt: number }> {
	const res = await ok(
		await authFetch(`${apiBase}/print-agents/pairing-code`, { method: 'POST' }),
		t('drucker.kopplungscodeFehler')
	);
	return res.json();
}

export async function deletePrintAgent(id: string): Promise<void> {
	await ok(await authFetch(`${apiBase}/print-agents/${id}`, { method: 'DELETE' }), t('drucker.agentEntfernenFehler'));
}

export interface PrintInstanceConfig {
	name?: string;
	transport: PrintTransport;
	host: string | null;
	port: number | null;
}

export async function savePrintInstanceConfig(id: string, config: PrintInstanceConfig): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/print-instances/${id}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(config)
		}),
		t('drucker.einstellungenFehler')
	);
}

/**
 * Schickt sofort einen Beispielbon an den Drucker. Bewusst synchron mit
 * echter Erfolgs-/Fehlermeldung statt über die Warteschlange -- bei der
 * Einrichtung vor Ort ist genau "kommt eine Verbindung zustande" die Frage.
 */
export async function testPrint(id: string): Promise<void> {
	const res = await authFetch(`${apiBase}/print-instances/${id}/test-print`, { method: 'POST' });
	if (res.ok) return;
	// Anders als bei `ok()` hier bewusst die Server-Meldung durchreichen: bei
	// der Einrichtung vor Ort ist der konkrete Grund ("ECONNREFUSED
	// 192.168.x.y:9100", "Zeitüberschreitung") die eigentliche Information,
	// ein generisches "Testdruck fehlgeschlagen (502)" hilft niemandem.
	const message = await res
		.json()
		.then((body: { message?: string }) => body.message)
		.catch(() => undefined);
	throw new Error(message ? t('admin.testdruckMitGrund', { grund: message }) : `${t('drucker.testdruckFehler')} (${res.status})`);
}

/**
 * Speisekarten-Verwaltung (Ebene 11) -- anders als `catalog.svelte.ts`s
 * `Product` (Bestellansicht) hier `isPseudo`/`ingredientIds` statt der schon
 * aufgelösten `available`-Blattverfügbarkeit, siehe `GET /products` in
 * apps/server/src/routes/menu.ts für die genaue Begründung.
 */
export interface AdminProduct {
	id: string;
	name: string;
	/** null = ohne Kategorie -- Kategorien sind ein eigenes Objekt, siehe `AdminCategory`/catalog.svelte.ts. */
	categoryId: string | null;
	price: number;
	stock: number | null;
	isPseudo: boolean;
	/**
	 * Zusammenstellbares Getränk (Migration 0037): `ingredientIds` ist dann
	 * die AUSWAHLLISTE für die Bedienung statt eines festen Rezepts -- siehe
	 * Migration für die vollständige Abgrenzung.
	 */
	isMixable: boolean;
	/** Nur eine Auswahl, einfach (Migration 0056). */
	mixSingle?: boolean;
	stationId: string | null;
	ingredientIds: string[];
}

export type ProductInput = Omit<AdminProduct, 'id'>;

export async function fetchProductsAdmin(): Promise<AdminProduct[]> {
	const res = await ok(await authFetch(`${apiBase}/products`), t('speisekarte.ladenFehler'));
	const data = (await res.json()) as { products: AdminProduct[] };
	return data.products;
}

export async function createProduct(input: ProductInput): Promise<{ id: string }> {
	const res = await ok(
		await authFetch(`${apiBase}/products`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(input)
		}),
		t('admin.produktAnlegen')
	);
	return res.json();
}

export async function updateProduct(id: string, input: ProductInput): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/products/${id}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(input)
		}),
		t('admin.produktSpeichern')
	);
}

/** Wirft bei 409 (Produkt schon bestellt, `on delete restrict`, oder noch als Zutat verwendet) den vom Server mitgelieferten verständlichen Text statt eines generischen Fallbacks. */
export async function deleteProduct(id: string): Promise<void> {
	const res = await authFetch(`${apiBase}/products/${id}`, { method: 'DELETE' });
	if (res.ok) return;
	if (res.status === 409) {
		const body = (await res.json().catch(() => null)) as { message?: string } | null;
		throw new Error(body?.message ?? t('admin.produktNichtLoeschbar'));
	}
	throw new Error(`${t('speisekarte.produktLoeschenFehler')} (${res.status})`);
}

/** Verschiebt ein Produkt einen Platz nach oben/unten innerhalb seiner eigenen Kategorie (Ebene 11, hands-on gemeldet, 2026-08-08). */
export async function moveProduct(id: string, direction: 'up' | 'down'): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/products/${id}/move`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ direction })
		}),
		t('speisekarte.produktVerschiebenFehler')
	);
}

/** Ganze Reihenfolge einer Kategorie auf einmal (Ziehen am Anfasser). */
export async function orderProducts(categoryId: string | null, ids: string[]): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/products/order`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ categoryId, ids })
		}),
		t('speisekarte.sortierenFehler')
	);
}

export async function orderCategories(ids: string[]): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/categories/order`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ ids })
		}),
		t('speisekarte.kategorieVerschiebenFehler')
	);
}

/** Sortiert alle Produkte einer Kategorie (bzw. `null` = ohne Kategorie) in einem Rutsch alphabetisch. */
export async function sortProductsAlphabetically(categoryId: string | null): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/products/sort-alphabetical`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ categoryId })
		}),
		t('speisekarte.sortierenFehler')
	);
}

/**
 * Kategorien-Verwaltung (Ebene 11) -- eigenes Objekt statt reinem Freitext
 * auf `products.category`, siehe `Category` in catalog.svelte.ts für die
 * Begründung. `moveCategory` tauscht die Position mit dem direkten
 * Nachbarn (Auf/Ab statt vollem Drag&Drop-Neuindizieren).
 */
export async function createCategory(name: string): Promise<{ id: string }> {
	const res = await ok(
		await authFetch(`${apiBase}/categories`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name })
		}),
		t('speisekarte.kategorieAnlegenFehler')
	);
	return res.json();
}

export async function renameCategory(id: string, name: string): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/categories/${id}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name })
		}),
		t('speisekarte.kategorieUmbenennenFehler')
	);
}

export async function moveCategory(id: string, direction: 'up' | 'down'): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/categories/${id}/move`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ direction })
		}),
		t('speisekarte.kategorieVerschiebenFehler')
	);
}

export async function deleteCategory(id: string): Promise<void> {
	await ok(await authFetch(`${apiBase}/categories/${id}`, { method: 'DELETE' }), t('speisekarte.kategorieLoeschenFehler'));
}

export interface BonSettings {
	headerText: string;
	footerText: string;
	showPrices: boolean;
	showWaiter: boolean;
	/**
	 * Umlaute umschreiben (ä -> ae) statt sich auf die Zeichentabelle des
	 * Druckers zu verlassen. Sicher auf jedem Gerät, dafür weniger hübsch --
	 * siehe printing/escposText.ts im Server.
	 */
	asciiOnly: boolean;
	/**
	 * Layout (Migration 0028). Was ESC/POS hergibt: Zeichengröße als
	 * Vielfaches (GS !), zwei Schriftarten (ESC M), und die Papierbreite
	 * bestimmt die Zeilenlänge. Größer als Faktor 3 lässt die Oberfläche
	 * bewusst nicht zu -- damit passt auf 58 mm nichts Sinnvolles mehr.
	 */
	paperWidthMm: 58 | 80;
	font: 'a' | 'b';
	titleSize: 1 | 2 | 3;
	productSize: 1 | 2 | 3;
	showOrderedAt: boolean;
	showPrintedAt: boolean;
	/**
	 * Die Bausteinliste des Bons (Migration 0029) -- Reihenfolge zählt, jeder
	 * Baustein trägt seine eigene Darstellung. Der Server liefert immer die
	 * WIRKSAME Liste, nie eine leere: der Editor soll mit dem anfangen, was
	 * gerade gedruckt wird.
	 */
	blocks: BonBlock[];
	/**
	 * Eigene Layouts für den Direktverkauf (Migration 0048, hands-on: "der dv
	 * bon soll ein eigenes layout bekommen. ist auch ein ganz anderer bon
	 * typ"): der Arbeitsbon an der Station und der Abholschein für den Gast.
	 * Ebenfalls immer die wirksame Liste.
	 */
	dvBlocks: BonBlock[];
	receiptBlocks: BonBlock[];
	/** Arbeitsbon eines Direktverkaufs je Teil wie bei Tischen, oder ein Sammelzettel je Bestellung und Station. */
	dvTicketMode: 'je_position' | 'sammel';
	/** Sprache der festen Bon-Texte (Migration 0050) -- ein Wert fürs ganze Event, unabhängig von der Sprache der App. */
	language: 'de' | 'en';
	/** Tischbons je Teil oder als Sammelzettel je Bestellung und Station (Migration 0053). */
	tableTicketMode: 'je_position' | 'sammel';
	/** Abriss per GS V 66 0 statt drei Zeilen Vorschub (Migration 0053). */
	knapperAbriss: boolean;
	/** Nur lesend: Vorlage nie bearbeiteter Layouts -- bestehende Feste 'klassisch', neue 'kompakt'. */
	vorgabe?: 'klassisch' | 'kompakt';
}

/** Welches der drei Layouts im Editor gerade bearbeitet wird. */
export type BonProfil = 'tisch' | 'dv' | 'abholschein';

export type BonBlockTyp =
	| 'text'
	| 'tisch'
	| 'artikel'
	| 'anmerkung'
	| 'preis'
	| 'kennung'
	| 'bedienung'
	| 'bestellzeit'
	| 'druckzeit'
	| 'linie'
	| 'leerzeile'
	| 'qr'
	| 'barcode'
	// Migration 0048: nur auf Zetteln mit mehreren Teilen oder bekannter
	// Abholstelle sinnvoll -- Sammelzettel und Abholschein.
	| 'station'
	| 'positionen_preis'
	| 'summe'
	| 'anzahl'
	// Migration 0053: "#A3F2 · Anna · 19:42" -- Fuß der Kompakt-Vorlage.
	| 'kurzinfo';

export interface BonBlock {
	typ: BonBlockTyp;
	/**
	 * Nur für 'text' -- bei allen anderen kommt der Inhalt aus der Bestellung.
	 * Bei 'qr'/'barcode' ersetzt ein Eintrag hier die Bon-Kennung.
	 */
	text?: string;
	groesse: 1 | 2 | 3;
	fett: boolean;
	ausrichtung: 'left' | 'center' | 'right';
	/** Die übrigen ESC/POS-Auszeichnungen; fehlend heißt aus. */
	unterstrichen?: 0 | 1 | 2;
	invers?: boolean;
	doppelt?: boolean;
	/** Schriftart nur für diesen Baustein; ohne Angabe die des Bons. */
	schrift?: 'a' | 'b';
	/** Nur die Höhe wächst mit `groesse`, die Breite bleibt (Migration 0053). */
	hoch?: boolean;
}

async function ok(res: Response, fallback: string): Promise<Response> {
	// Uhrabgleich vor der Fehlerprüfung: den `Date`-Header trägt auch eine
	// Fehlerantwort, und die Verwaltung vergleicht `lastSeenAt` (Serverzeit)
	// gegen ihre eigene Uhr -- ohne den Versatz sähe ein toter Drucker auf
	// einem nachgehenden Gerät dauerhaft lebendig aus (siehe formatSince).
	clockSync.fromResponse(res);
	if (!res.ok) throw new Error(`${fallback} (${res.status})`);
	return res;
}

export async function fetchPrintInstances(): Promise<PrintInstance[]> {
	const res = await ok(await authFetch(`${apiBase}/print-instances`), t('drucker.ladenFehler'));
	const data = (await res.json()) as { printInstances: PrintInstance[] };
	return data.printInstances;
}

/** Löscht alle ungedruckten Bons dieses Druckers, die bis `bis` (Serverzeit) eingereiht waren. */
export async function deleteWaitingJobs(id: string, bis: number): Promise<number> {
	const res = await ok(
		await authFetch(`${apiBase}/print-instances/${id}/jobs?bis=${Math.round(bis)}`, { method: 'DELETE' }),
		t('drucker.wartendeLoeschenFehler')
	);
	return ((await res.json()) as { geloescht: number }).geloescht;
}

/** Bittet den Druck-Agenten, die Warteschlange seines Rechners zu leeren. */
export async function clearDeviceQueue(id: string): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/print-instances/${id}/geraet-leeren`, { method: 'POST' }),
		t('drucker.geraetLeerenFehler')
	);
}

export async function createPrintInstance(name: string): Promise<PrintInstance> {
	const res = await ok(
		await authFetch(`${apiBase}/print-instances`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name })
		}),
		t('drucker.anlegenFehler')
	);
	return res.json();
}

export async function deletePrintInstance(id: string): Promise<void> {
	await ok(await authFetch(`${apiBase}/print-instances/${id}`, { method: 'DELETE' }), t('drucker.loeschenFehler'));
}

export async function assignStationPrinter(stationId: string, printInstanceId: string | null): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/stations/${stationId}/print-instance`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ printInstanceId })
		}),
		t('drucker.zuordnungFehler')
	);
}

export async function fetchBonSettings(): Promise<BonSettings> {
	const res = await ok(await authFetch(`${apiBase}/bon-settings`), t('admin.bonLaden'));
	return res.json();
}

/** Die Kompakt-Vorlage eines Arbeitsbons (Migration 0053) -- für den Knopf "Kompakt-Vorlage laden". */
export async function fetchBonVorlage(profil: 'tisch' | 'dv'): Promise<BonBlock[]> {
	const res = await ok(await authFetch(`${apiBase}/bon-settings/vorlage/${profil}`), t('admin.bonLaden'));
	return ((await res.json()) as { blocks: BonBlock[] }).blocks;
}

export async function saveBonSettings(settings: BonSettings): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/bon-settings`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(settings)
		}),
		t('admin.bonSpeichern')
	);
}

/** Rendert eine Beispiel-Vorschau mit den (ggf. noch nicht gespeicherten) Einstellungen -- der Software-Simulator aus Ebene 8. */
/** Eine Zeile der Bon-Vorschau, so wie sie gedruckt würde. */
export interface VorschauZeile {
	text: string;
	groesse: 1 | 2 | 3;
	fett: boolean;
	ausrichtung: 'left' | 'center' | 'right';
	art: 'text' | 'linie' | 'leer' | 'qr' | 'barcode';
	unterstrichen: 0 | 1 | 2;
	invers: boolean;
	doppelt: boolean;
	schrift: 'a' | 'b';
	/** Nur höher, nicht breiter (Bausteinoption "hoch"). Fehlt bei älteren Servern. */
	nurHoch?: boolean;
}

export interface BonVorschau {
	zeilen: VorschauZeile[];
	/** Zeichen pro Zeile (Papierbreite + Schriftart) -- gibt der Darstellung ihre Breite. */
	zeilenbreite: number;
}

/**
 * Vorschau als Struktur, nicht als Textblock: Größe, Fettschrift und
 * Ausrichtung bleiben erhalten und werden im Browser wie auf Papier
 * dargestellt (hands-on gemeldet, 2026-08-13: "warum wird die bon vorschau im
 * browser ... nicht korrekt gerendert?" -- weil es vorher eine Textskizze mit
 * Sternchen war, keine Darstellung).
 */
export async function previewBonSettings(
	settings: Partial<BonSettings>,
	profil: BonProfil = 'tisch'
): Promise<BonVorschau> {
	const res = await ok(
		await authFetch(`${apiBase}/bon-settings/preview`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ ...settings, profil })
		}),
		t('admin.vorschauLaden')
	);
	const data = (await res.json()) as BonVorschau;
	return { zeilen: data.zeilen ?? [], zeilenbreite: data.zeilenbreite ?? 32 };
}

/**
 * Räume & Tische (Ebene 11) -- entspricht OrderSprinters "Raumplan".
 * Nutzt bewusst dieselben `Room`/`Table`-Formen wie
 * `catalog.svelte.ts` (kein eigenes Admin-Objekt nötig, anders als bei
 * Produkten/Stationen) -- die Seite liest/zeigt direkt `catalog.rooms` und
 * ruft nach jeder Mutation `catalog.refreshCatalog()`, gleiches Muster wie
 * die Speisekarten-Seite. Der Abrechnungsmodus ist seit Ebene 11 kein
 * Tisch-Flag mehr, sondern eine globale Event-Einstellung (`saveEvent` unten).
 */
export async function createRoom(label: string): Promise<{ id: string }> {
	const res = await ok(
		await authFetch(`${apiBase}/rooms`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ label })
		}),
		t('raeume.raumAnlegenFehler')
	);
	return res.json();
}

export async function renameRoom(id: string, label: string): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/rooms/${id}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ label })
		}),
		t('raeume.raumUmbenennenFehler')
	);
}

/** Wirft bei 409 (Tische mit Bestellhistorie im Raum) den vom Server mitgelieferten verständlichen Text. */
export async function deleteRoom(id: string): Promise<{ removedTables: string[] }> {
	const res = await authFetch(`${apiBase}/rooms/${id}`, { method: 'DELETE' });
	if (res.ok) return res.json();
	const body = (await res.json().catch(() => null)) as { message?: string } | null;
	throw new Error(body?.message ?? `${t('raeume.raumLoeschenFehler')} (${res.status})`);
}

export interface TableInput {
	roomId: string;
	/** Pflicht (Ebene 11, hands-on gemeldet, 2026-08-08: "Basis soll überall die tischnummer sein") -- vorher war es umgekehrt (label Pflicht, Tischnummer optional). */
	tableNumber: number;
	/** null = kein Alias, es zählt nur die Tischnummer. */
	alias: string | null;
}

/** Wirft bei 409 (Tischnummer schon vergeben) den vom Server mitgelieferten verständlichen Text. */
export async function createTable(input: TableInput): Promise<{ id: string }> {
	const res = await authFetch(`${apiBase}/tables`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(input)
	});
	if (res.ok) return res.json();
	const body = (await res.json().catch(() => null)) as { message?: string } | null;
	throw new Error(body?.message ?? `${t('raeume.tischAnlegenFehler')} (${res.status})`);
}

export async function updateTable(id: string, input: TableInput): Promise<void> {
	const res = await authFetch(`${apiBase}/tables/${id}`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(input)
	});
	if (res.ok) return;
	const body = (await res.json().catch(() => null)) as { message?: string } | null;
	throw new Error(body?.message ?? `${t('raeume.tischSpeichernFehler')} (${res.status})`);
}

/** Wirft bei 409 (Tisch hat schon Bestellhistorie) den vom Server mitgelieferten verständlichen Text. */
export async function deleteTable(id: string): Promise<void> {
	const res = await authFetch(`${apiBase}/tables/${id}`, { method: 'DELETE' });
	if (res.ok) return;
	const body = (await res.json().catch(() => null)) as { message?: string } | null;
	throw new Error(body?.message ?? `${t('raeume.tischLoeschenFehler')} (${res.status})`);
}

/**
 * Tische im Reihe/Tisch-Schema in einem Rutsch erzeugen (Ebene 11, hands-on
 * gemeldet, 2026-08-08: "bei den zehner/hunderter stellen die reihen
 * angegeben und die einerstelle ist dann der tisch der reihe") -- die
 * Tischnummern-Liste wird clientseitig aus Reihe-von/-bis × Tische-pro-Reihe
 * errechnet (raeume/+page.svelte), diese Funktion schickt nur die fertige
 * Liste. `skipped` = Tischnummern, die schon existierten (server-seitig
 * `on conflict do nothing`, kein Fehler).
 */
export async function bulkCreateTables(
	roomId: string,
	tableNumbers: number[]
): Promise<{ created: number; skipped: number[] }> {
	const res = await ok(
		await authFetch(`${apiBase}/tables/bulk`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ roomId, tableNumbers })
		}),
		t('raeume.tischeAnlegenFehler')
	);
	return res.json();
}

/**
 * Personal-Verwaltung (Ebene 11) -- `role` entspricht der bestehenden
 * DB-Check-Constraint auf `staff.role`.
 *
 * `allowedViews` entscheidet, was die Person überhaupt öffnen kann (Migration
 * 0031). Leere Liste = gesperrt, ohne den Namen zu löschen -- an dem hängen
 * vergangene Bestellungen.
 *
 * Der PIN selbst kommt NIE hier an, nur `pinSet`. Gesetzt und zurückgesetzt
 * wird er über `setStaffPin`.
 */
export type Ansicht = 'bedienung' | 'kasse' | 'station' | 'verwaltung';

/** Ansichten, vor denen ein gesetzter PIN abgefragt wird. */
export const KRITISCHE_ANSICHTEN: Ansicht[] = ['kasse', 'verwaltung'];

export interface AdminStaff {
	id: string;
	name: string;
	role: 'kellner' | 'station' | 'admin';
	allowedViews: Ansicht[];
	pinSet: boolean;
}

export type StaffInput = Omit<AdminStaff, 'id' | 'pinSet'>;

/**
 * Mit hartem Timeout, anders als die übrigen Verwaltungs-Aufrufe hier: an
 * dieser Liste hängt der Anmeldebildschirm, und der ist das Erste, was ein
 * Gerät nach einem Neustart zeigt. Ein `fetch` ohne Timeout kann bei
 * abgerissener Verbindung minutenlang offen bleiben, statt zu scheitern --
 * dann läuft auch kein `finally` beim Aufrufer, und die Seite hängt für immer
 * auf "Lädt…" (hands-on am Handy gemeldet, 2026-08-12, nach App-Neustart im
 * Flugmodus).
 */
export async function fetchStaff(): Promise<AdminStaff[]> {
	const res = await ok(await fetchWithTimeout(`${apiBase}/staff`), t('personal.ladenFehler'));
	const data = (await res.json()) as { staff: AdminStaff[] };
	return data.staff;
}

export async function createStaff(input: StaffInput): Promise<{ id: string }> {
	const res = await ok(
		await authFetch(`${apiBase}/staff`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(input)
		}),
		t('personal.anlegenFehler')
	);
	return res.json();
}

/**
 * Bei 409 den Servertext durchreichen statt einer Nummer: Dahinter steckt die
 * Aussperr-Sicherung ("letzte Person mit Zugang zur Verwaltung"), und genau
 * dieser Satz ist die eigentliche Information -- dieselbe Behandlung wie bei
 * `deleteProduct`.
 */
async function okMitGrund(res: Response, fallback: string): Promise<void> {
	if (res.ok) return;
	if (res.status === 409) {
		const body = (await res.json().catch(() => null)) as { message?: string } | null;
		throw new Error(body?.message ?? fallback);
	}
	throw new Error(`${fallback} (${res.status})`);
}

export async function updateStaff(id: string, input: StaffInput): Promise<void> {
	await okMitGrund(
		await authFetch(`${apiBase}/staff/${id}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(input)
		}),
		t('personal.speichernFehler')
	);
}

export async function deleteStaff(id: string): Promise<void> {
	await okMitGrund(await authFetch(`${apiBase}/staff/${id}`, { method: 'DELETE' }), t('personal.loeschenFehler'));
}

/**
 * Stationen-Stammdaten (Ebene 11) -- Name/Druckzeitpunkt/Änderungsfenster.
 * Die Druckerzuordnung selbst (`printInstanceId`) bleibt auf der
 * bestehenden Drucker-Seite (`assignStationPrinter` oben), hier nur zum
 * Lesen mitgeführt, damit die Stationen-Liste vollständig ist.
 */
export interface AdminStation {
	id: string;
	name: string;
	/** Wann diese Ausgabestelle einen Bon druckt -- siehe Verwaltung → Stationen. */
	bonMode: 'kein' | 'fertigstellung' | 'eingang';
	releaseDelaySeconds: number;
	printInstanceId: string | null;
	/** Nur bei 'eingang': der bestätigte Druck schließt die Position ab (Migration 0055). */
	arbeitsbonSchliesstAb: boolean;
}

export type StationInput = Omit<AdminStation, 'id' | 'printInstanceId'>;

export async function fetchStationsAdmin(): Promise<AdminStation[]> {
	const res = await ok(await authFetch(`${apiBase}/stations`), t('stationen.ladenFehler'));
	const data = (await res.json()) as { stations: AdminStation[] };
	return data.stations;
}

export async function createStation(input: StationInput): Promise<{ id: string }> {
	const res = await ok(
		await authFetch(`${apiBase}/stations`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(input)
		}),
		t('stationen.anlegenFehler')
	);
	return res.json();
}

/** `abgeschlossen`: Altbestand, den das Einschalten von "Bon = erledigt" gleich mit abgeschlossen hat. */
export async function updateStation(id: string, input: StationInput): Promise<{ abgeschlossen: number }> {
	const res = await ok(
		await authFetch(`${apiBase}/stations/${id}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(input)
		}),
		t('stationen.speichernFehler')
	);
	const data = (await res.json()) as { abgeschlossen?: number };
	return { abgeschlossen: data.abgeschlossen ?? 0 };
}

/** Wie viele schon gedruckte, aber offene Positionen das Einschalten von "Bon = erledigt" abschließen würde. */
export async function fetchAltbestand(id: string): Promise<number> {
	const res = await ok(await authFetch(`${apiBase}/stations/${id}/altbestand`), t('stationen.ladenFehler'));
	return ((await res.json()) as { anzahl: number }).anzahl;
}

/** Löscht auch bei bestehenden Produktzuordnungen (`product_stations` CASCADE) -- `unroutedProducts` zeigt der UI, welche Produkte danach ohne Station dastehen. */
export async function deleteStation(id: string): Promise<{ unroutedProducts: string[] }> {
	const res = await ok(await authFetch(`${apiBase}/stations/${id}`, { method: 'DELETE' }), t('stationen.loeschenFehler'));
	return res.json();
}

/**
 * Event-Profil (Ebene 11) -- ein deployter Server bedient genau ein laufendes
 * Fest, deshalb ohne `:id`. Die vier `*Enabled`/`keepUnprintedVisible`-Felder
 * kamen 2026-08-08 dazu (hands-on gemeldet: "das sind alles einstellungen
 * die in die verwaltung sollen... die direktabrechnug soll global
 * eingestellt werden können und nicht tischweise") -- vormals geräte-lokal
 * (`localStorage`) bzw. ein Tisch-Flag, jetzt Event-weite Server-Einstellungen.
 */
export interface AdminEvent {
	id: string;
	name: string;
	sofortabrechnungEnabled: boolean;
	tipAsChangeEnabled: boolean;
	graceHoldEnabled: boolean;
	keepUnprintedVisible: boolean;
	/** Trotz zu geringem Bestand buchen -- der Bestand laeuft dann ins Negative. */
	allowOversell: boolean;
	/** Wartende Gäste beim Abarbeiten vorziehen. */
	prioritizeDirektverkauf: boolean;
	confirmBeforePayment: boolean;
	direktverkaufEnabled: boolean;
	/** Womit die Tischauswahl aufgeht -- Raum-/Tischliste oder Zahlenfeld (Migration 0026). */
	tableEntryMode: 'liste' | 'nummer';
	/** Abholschein-Druck beim Kassieren an der POS-Kasse (Ebene 11, hands-on gemeldet 2026-08-10), siehe catalog.svelte.ts's EventSettings für die volle Begründung. */
	posKasseReceiptMode: 'aus' | 'pro_station' | 'einzelbon';
	posKassePrintInstanceId: string | null;
	/** Geschätzte Zubereitungsdauer direkt an der Artikel-Kachel in der Bestellansicht (Migration 0034). Default aus. */
	showPrepTimeOnMenu: boolean;
	/** Preis-Override als eigenes Recht (Migration 0043), siehe catalog.svelte.ts's EventSettings für die volle Begründung. Default aus. */
	priceOverrideEnabled: boolean;
	/** Kategorie-Kacheln oder Buchstaben-Schnellsuche (Migration 0045), siehe catalog.svelte.ts's EventSettings für die volle Begründung. Default 'kacheln'. */
	productPickerMode: 'kacheln' | 'suche';
	/** Geführter Rundgang in der Bedienung (Migration 0051), siehe catalog.svelte.ts's EventSettings für die volle Begründung. Default an. */
	rundgangEnabled: boolean;
	/** Nach dem Abschicken bzw. Abkassieren zurück zur Tischliste (Migration 0057), siehe catalog.svelte.ts's EventSettings. Default an. */
	returnToTablesAfterOrder: boolean;
	/** Messung im Betrieb (Migration 0059, docs/konzept-telemetrie.md). */
	telemetrieEnabled: boolean;
	/**
	 * Reine Server-Umgebungsvariable (`DEMO_MODE`, siehe routes/demo.ts),
	 * kein DB-Feld und keine Verwaltungs-Einstellung -- deshalb hier
	 * read-only mitgeliefert statt im PATCH-Formular editierbar. Steuert nur,
	 * ob "Demodaten füllen" (Sicherung-Seite) überhaupt angezeigt wird; auf
	 * einer echten Festival-Instanz ist der zugehörige Endpunkt strukturell
	 * gar nicht registriert, dieses Flag hier ist nur die Anzeige-Seite davon.
	 */
	demoModeEnabled: boolean;
	/**
	 * Reine Server-Umgebungsvariable (`PUBLIC_DEMO`, Ebene 12, öffentliche
	 * Vorführung, siehe auth/requireAuth.ts), kein DB-Feld -- steuert, ob
	 * Personal/Drucker/Geräte/Sicherung in der Verwaltung angezeigt werden.
	 */
	publicDemoEnabled: boolean;
}

/**
 * Mit Zeitgrenze, wie fetchStaff: an dieser Antwort hängt der Zugang zur
 * ganzen Verwaltung ((verwaltung)/+layout.svelte prüft damit die PIN-Sperre).
 * Ein hängender Aufruf ließ die Seite dauerhaft auf "Lädt…" stehen -- ohne
 * Menü, ohne Rückweg (hands-on gemeldet, 2026-08-13: "wenn ich offline von
 * der bedien ansicht wegnavigiere ist es schwer bis unmöglich wieder zurück
 * zu kommen").
 */
export async function fetchEvent(): Promise<AdminEvent> {
	const res = await ok(await fetchWithTimeout(`${apiBase}/event`), t('event.ladenFehler'));
	return res.json();
}

export async function saveEvent(input: Omit<AdminEvent, 'id'>): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/event`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(input)
		}),
		t('event.speichernFehler')
	);
}

/**
 * "Demodaten füllen" (Ebene 12, siehe routes/demo.ts) -- nur aufrufbar, wenn
 * `AdminEvent.demoModeEnabled` das erlaubt (Sicherung-Seite blendet den
 * Knopf sonst aus). Löscht/ersetzt das komplette "Demo-Fest"-Event, deshalb
 * mit demselben deutlichen Bestätigungsdialog wie der DB-Restore.
 */
export async function resetDemoData(): Promise<{ summary: string }> {
	const res = await ok(await authFetch(`${apiBase}/demo/reset`, { method: 'POST' }), t('sicherung.demoFehler'));
	return res.json();
}

/**
 * PIN je Person (Migration 0031, hands-on gewünscht 2026-08-16) -- löst den
 * früheren globalen Verwaltungs-PIN ab.
 *
 * `verifyStaffPin` liefert `true`/`false` und wirft nicht bei falschem PIN:
 * Das ist kein Fehlerfall, sondern die erwartete Antwort auf eine
 * Falscheingabe.
 */
export async function verifyStaffPin(staffId: string, pin: string): Promise<boolean> {
	const res = await authFetch(`${apiBase}/staff/${staffId}/verify-pin`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ pin })
	});
	if (res.status === 403) return false;
	if (res.status === 429) {
		const body = await res.json().catch(() => null);
		throw new Error(body?.message ?? `${t('admin.pinPruefen')} (${res.status})`);
	}
	if (!res.ok) throw new Error(`${t('admin.pinPruefen')} (${res.status})`);
	return true;
}

/** `pin: null` entfernt den PIN wieder -- danach wird diese Person nicht mehr gefragt. */
export async function setStaffPin(staffId: string, pin: string | null): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/staff/${staffId}/pin`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ pin })
		}),
		t('personal.pinFehler')
	);
}

export interface QueuedPrintJob {
	id: string;
	createdAt: number;
	preview: string;
}

/**
 * Die echte Warteschlange eines Druckers -- dieselbe Route, die auch ein
 * lokaler Druck-Client abfragen würde (siehe printing.ts auf dem Server),
 * hier aber nur gelesen, um dem Betreiber zu zeigen, was gerade ansteht
 * (hands-on gemeldet, 2026-08-05: "wie sehe ich die Vorschau der Bons?").
 * `escposBase64` wird hier bewusst ignoriert -- für die Admin-Ansicht zählt
 * nur die Klartext-Vorschau.
 */
export async function fetchNextPrintJobs(printInstanceId: string): Promise<QueuedPrintJob[]> {
	const res = await ok(
		await authFetch(`${apiBase}/print-instances/${printInstanceId}/next-jobs`),
		t('drucker.warteschlangeFehler')
	);
	const data = (await res.json()) as { jobs: (QueuedPrintJob & { escposBase64: string })[] };
	return data.jobs.map(({ id, createdAt, preview }) => ({ id, createdAt, preview }));
}

/**
 * Bestätigt einen Druck-Job manuell als erledigt -- solange es noch keinen
 * echten lokalen Druck-Client gibt (siehe docs/architecture.md), ist das
 * hier der einzige Weg, die Warteschlange abzuarbeiten/zu leeren.
 */
export async function ackPrintJob(jobId: string): Promise<void> {
	await ok(await authFetch(`${apiBase}/print-jobs/${jobId}`, { method: 'DELETE' }), t('drucker.jobBestaetigenFehler'));
}

/**
 * Portable Konfigurations-Momentaufnahme (Ebene 11, hands-on gemeldet,
 * 2026-08-08: "der import/export von speisekarten sollte auch möglich
 * sein... generell ein datenformat für backups definieren um... komplette
 * stände von system zu system umzuziehen"). Deckt alles ab, was in der
 * Verwaltung konfigurierbar ist -- siehe apps/server/src/routes/backup.ts
 * für die ausführliche Begründung/Abgrenzung (bewusst NICHT enthalten:
 * Bestellhistorie, Drucker-Zuordnung).
 */
export interface EventConfigExport {
	format: 'prosit-event-config';
	version: 1;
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
	};
	categories: { name: string; sortOrder: number }[];
	products: {
		name: string;
		categoryName: string | null;
		price: number;
		stock: number | null;
		isPseudo: boolean;
		stationName: string | null;
		ingredientNames: string[];
	}[];
	rooms: { label: string; sortOrder: number; tables: { tableNumber: number; alias: string | null }[] }[];
	stations: { name: string; bonMode: 'kein' | 'fertigstellung' | 'eingang'; releaseDelaySeconds: number }[];
	staff: { name: string; role: 'kellner' | 'station' | 'admin'; pin: string | null }[];
	bonSettings: BonSettings;
}

export async function fetchEventConfigExport(): Promise<EventConfigExport> {
	const res = await ok(await authFetch(`${apiBase}/export`), t('sicherung.exportFehler'));
	return res.json();
}

export interface ImportSummary {
	categories: number;
	products: number;
	rooms: number;
	tables: number;
	stations: number;
	staff: number;
}

/** Wirft bei 409 (Event hat schon Bestellhistorie) bzw. 400 (unbekannte Namensreferenz in der Import-Datei) den vom Server mitgelieferten verständlichen Text. */
export async function importEventConfig(data: EventConfigExport): Promise<ImportSummary> {
	const res = await authFetch(`${apiBase}/import`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(data)
	});
	if (res.ok) {
		const body = (await res.json()) as { summary: ImportSummary };
		return body.summary;
	}
	const body = (await res.json().catch(() => null)) as { message?: string } | null;
	throw new Error(body?.message ?? `${t('admin.importFehlgeschlagen')} (${res.status})`);
}

/**
 * Auswertungen auf Abruf (Ebene 11, hands-on gemeldet, 2026-08-08: "ich
 * möchte in Prosit auf wunsch auswertungen machen können (muss nicht in
 * echtzeit sein, reicht auf abruf)") -- Formen decken sich mit dem Server
 * (reports/buildReportSummary.ts), keine eigene Umformung nötig.
 */
export interface RevenueByGroup {
	key: string;
	label: string;
	amount: number;
}

export interface QuantityRow {
	productId: string;
	productName: string;
	categoryName: string;
	stationName: string | null;
	qty: number;
}

export interface CashierTotal {
	waiterName: string;
	amount: number;
	tipAmount: number;
	paymentCount: number;
}

export interface ThroughputRow {
	productId: string;
	productName: string;
	categoryName: string;
	stationName: string | null;
	avgPrepSeconds: number;
}

export interface StockRow {
	productId: string;
	productName: string;
	categoryName: string;
	stationName: string | null;
	stock: number;
}

/**
 * Genauigkeit der vorausschauenden Wartezeit-Schätzung im Schatten-Modus
 * (Ebene 7, hands-on gewünscht 2026-08-18) -- `null`, solange keine
 * Position sowohl eine Vorhersage als auch eine Fertigmeldung hat.
 */
export interface WaitEstimateAccuracy {
	sampleSize: number;
	meanAbsoluteErrorSeconds: number;
	meanPredictedSeconds: number;
	meanActualSeconds: number;
}

export interface ReportSummary {
	revenue: {
		total: number;
		outstanding: number;
		byCategory: RevenueByGroup[];
		byProduct: RevenueByGroup[];
	};
	quantities: QuantityRow[];
	cashierTotals: CashierTotal[];
	throughput: ThroughputRow[];
	stock: StockRow[];
	waitEstimateAccuracy: WaitEstimateAccuracy | null;
}

export async function fetchReportSummary(): Promise<ReportSummary> {
	const res = await ok(await authFetch(`${apiBase}/reports/summary`), t('auswertung.ladenFehler'));
	return res.json();
}

/** Siehe apps/server/src/reports/buildVerlauf.ts. */
export interface VerlaufPosition {
	bestellung: number;
	/** Index in `Verlauf.tische`. */
	tisch: number;
	kategorie: number | null;
	station: number | null;
	bestellt: number;
	fertig: number | null;
	menge: number;
	wert: number;
}

export interface VerlaufTisch {
	name: string;
	raum: string;
	direktverkauf: boolean;
}

export interface Verlauf {
	kategorien: string[];
	stationen: { name: string; nurBon: boolean }[];
	tische: VerlaufTisch[];
	positionen: VerlaufPosition[];
}

export async function fetchVerlauf(): Promise<Verlauf> {
	const res = await ok(await authFetch(`${apiBase}/reports/verlauf`), t('auswertung.ladenFehler'));
	return res.json();
}

/** Löst den Browser-Download direkt aus (Blob aus der Antwort) -- gleiches Muster wie die Sicherung-Seite (fetchEventConfigExport/downloadDatabaseBackup). */
export async function downloadOrdersCsv(): Promise<void> {
	const res = await ok(await authFetch(`${apiBase}/reports/orders.csv`), t('auswertung.rohdatenFehler'));
	await speichereAntwort(res, `prosit-bestellungen-${lokalesDatum()}.csv`);
}

/** Festbericht (apps/server/src/reports/berichtPdf.ts) in der Sprache der Oberfläche. */
export async function downloadBericht(mitBedienungen: boolean): Promise<void> {
	const res = await ok(
		await authFetch(`${apiBase}/reports/bericht.pdf?sprache=${i18n.sprache}${mitBedienungen ? '' : '&bedienungen=0'}`),
		t('auswertung.berichtFehler')
	);
	await speichereAntwort(res, `prosit-bericht-${lokalesDatum()}.pdf`);
}

async function speichereAntwort(res: Response, ersatzname: string): Promise<void> {
	const blob = await res.blob();
	const disposition = res.headers.get('Content-Disposition') ?? '';
	const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? ersatzname;
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.click();
	URL.revokeObjectURL(url);
}

/** Ein am Server angemeldetes Gerät (Ebene 11, Geräte-Übersicht). */
export interface AdminDevice {
	id: string;
	name: string | null;
	/** Vom Server aus dem User-Agent abgeleitet ("iPhone · Safari"). */
	plattform: string | null;
	rolle: 'bedienung' | 'station' | 'kasse' | 'verwaltung' | 'unbekannt';
	verbundenSeit: number | null;
	zuletztGesehen: number;
	online: boolean;
	verbindungen: number;
	/** Dauerhaft zugewiesene Ausgabestelle (Migration 0039), unabhängig davon, was das Gerät gerade offen hat. */
	stationId: string | null;
	/** Der bei der Zuweisung vergebene Name ("Küchen-Tablet") -- vom selbst gesetzten Gerätenamen getrennt. */
	zugewiesenerName: string | null;
}

/** Ein zugeordnetes Gerät, das gerade NICHT verbunden ist -- beim Aufbau der wichtigere Teil der Liste. */
export interface AdminDeviceZuordnung {
	deviceId: string;
	stationId: string | null;
	name: string | null;
}

/**
 * Wer ist gerade verbunden -- abgeleitet aus den offenen SSE-Verbindungen,
 * nicht aus einer Tabelle (Server: devices/registry.ts). Mit Zeitgrenze wie
 * die übrigen Aufrufe, an denen eine ganze Ansicht hängt.
 */
export async function fetchDevices(): Promise<{ devices: AdminDevice[]; zugeordnetOffline: AdminDeviceZuordnung[] }> {
	const res = await ok(await fetchWithTimeout(`${apiBase}/devices`), t('geraete.ladenFehler'));
	return (await res.json()) as { devices: AdminDevice[]; zugeordnetOffline: AdminDeviceZuordnung[] };
}

/**
 * Ein Gerät dauerhaft einer Ausgabestelle zuweisen (Ebene 11, Festprofil).
 *
 * Der Gewinn zeigt sich beim Aufbau: Das Display holt sich seine Station
 * danach selbst (`lib/deviceRole.ts`), statt dass an jedem Gerät jemand durch
 * die Liste tippt -- und die Zuweisung zieht mit dem Festprofil ans nächste
 * Fest um.
 */
export async function setDeviceRole(
	deviceId: string,
	zuweisung: { role: 'bedienung' | 'station' | 'kasse' | 'verwaltung'; stationId: string | null; name: string | null }
): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/devices/${encodeURIComponent(deviceId)}/role`, {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(zuweisung)
		}),
		t('drucker.zuordnungFehler')
	);
}

export async function clearDeviceRole(deviceId: string): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/devices/${encodeURIComponent(deviceId)}/role`, { method: 'DELETE' }),
		t('admin.zuordnungLoesen')
	);
}

/**
 * Auto-Provisionierung (Ebene 11, Server: routes/provisioning.ts).
 *
 * Ein Geräteprofil beschreibt eine MASCHINE, bevor sie existiert -- am
 * Hostnamen, nicht an der Browser-Kennung aus `AdminDevice` oben (die
 * entsteht erst, wenn jemand am Gerät die App öffnet). Auf der Werkbank
 * vorbereitet, holt sich eine frisch aufgesetzte Kiste ihr Profil beim
 * Einrichtungsskript selbst ab.
 */
export interface AdminDeviceProfilePrinter {
	printInstanceId: string;
	printerName: string;
	target: string;
	autoCreate: boolean;
}

/**
 * Was der Druck-Agent DIESER Maschine als lokal gefundene Warteschlange
 * gemeldet hat (POST /print-agents/me/printers, bei jedem Agentenstart).
 * Reine Anzeigehilfe -- daraus wählt man in der Verwaltung den `target`-Wert
 * einer USB-Zuordnung, statt den Namen von der Maschine abzutippen.
 */
export interface AdminDeviceLocalPrinter {
	name: string;
	detail: string | null;
	/** Ganze Seriennummer und USB-Anschluss (Linux), ab dem Agenten mit „Erkennen“. */
	serial?: string | null;
	usbPort?: string | null;
}

export type ErkennenStand =
	| { stand: 'laeuft' }
	| { stand: 'keine_antwort' }
	| { stand: 'fertig'; ok: boolean; fehler: string | null };

/**
 * „Erkennen“ (Migration 0060): Der Agent des Geräts druckt einen Zettel mit
 * dem Namen der Warteschlange. Er holt den Auftrag mit seiner nächsten
 * Meldung ab (alle paar Sekunden); `erkennenStand` sagt, ob er gedruckt hat.
 */
export async function erkennenAnfordern(hostname: string, queue: string): Promise<string> {
	const res = await authFetch(`${apiBase}/device-profiles/${encodeURIComponent(hostname)}/erkennen`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ queue })
	});
	if (res.status === 404) {
		const body = (await res.json().catch(() => null)) as { message?: string } | null;
		throw new Error(body?.message ?? t('geraete.erkennenFehler'));
	}
	await ok(res, t('geraete.erkennenFehler'));
	return ((await res.json()) as { auftrag: string }).auftrag;
}

export async function erkennenStand(hostname: string, auftrag: string): Promise<ErkennenStand> {
	const res = await ok(
		await authFetch(`${apiBase}/device-profiles/${encodeURIComponent(hostname)}/erkennen/${auftrag}`),
		t('geraete.erkennenFehler')
	);
	return (await res.json()) as ErkennenStand;
}

export interface AdminDeviceProfile {
	hostname: string;
	role: 'bedienung' | 'station' | 'kasse' | 'verwaltung';
	stationId: string | null;
	/** Ansicht der Ausgabestelle beim Einschalten (Migration 0054). NULL = "beide". */
	stationAnsicht: 'beide' | 'gesamt' | null;
	agentEnabled: boolean;
	label: string | null;
	staffId: string | null;
	provisionedAt: number | null;
	printers: AdminDeviceProfilePrinter[];
	/** Leer, solange kein Agent mit diesem Hostnamen je gemeldet hat. */
	localPrinters: AdminDeviceLocalPrinter[];
}

export async function fetchDeviceProfiles(): Promise<{ profiles: AdminDeviceProfile[]; provisioningUntil: number | null }> {
	const res = await ok(
		await authFetch(`${apiBase}/device-profiles`),
		t('geraete.profileLadenFehler')
	);
	return (await res.json()) as { profiles: AdminDeviceProfile[]; provisioningUntil: number | null };
}

// `localPrinters` ist reine Anzeigehilfe (siehe oben), keine Eingabe -- die
// Verwaltung schreibt sie nie zurück, sie kommt ausschließlich vom Agenten.
export type DeviceProfileInput = Omit<AdminDeviceProfile, 'provisionedAt' | 'localPrinters'>;

export async function saveDeviceProfile(input: DeviceProfileInput): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/device-profiles/${encodeURIComponent(input.hostname)}`, {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				role: input.role,
				stationId: input.stationId,
				stationAnsicht: input.stationAnsicht,
				agentEnabled: input.agentEnabled,
				label: input.label,
				staffId: input.staffId,
				printers: input.printers.map((p) => ({
					printInstanceId: p.printInstanceId,
					target: p.target,
					autoCreate: p.autoCreate
				}))
			})
		}),
		t('geraete.profilSpeichernFehler')
	);
}

export async function deleteDeviceProfile(hostname: string): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/device-profiles/${encodeURIComponent(hostname)}`, { method: 'DELETE' }),
		t('geraete.profilLoeschenFehler')
	);
}

/**
 * Aufbaufenster öffnen (Minuten > 0) oder sofort schließen (0). Läuft von
 * selbst ab -- kein Dauerschalter, den man vergisst offen zu lassen.
 */
export async function setProvisioningWindow(minutes: number): Promise<{ provisioningUntil: number | null }> {
	const res = await ok(
		await authFetch(`${apiBase}/provisioning-window`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ minutes })
		}),
		t('geraete.fensterFehler')
	);
	return (await res.json()) as { provisioningUntil: number | null };
}

/**
 * Zustand der automatischen Datensicherung (Ebene 11, Server:
 * backup/scheduledBackup.ts).
 *
 * Wird in der Verwaltung angezeigt, weil eine still fehlschlagende Sicherung
 * schlimmer ist als gar keine -- sie wiegt in Sicherheit, und man merkt es
 * genau dann, wenn man sie braucht.
 */
export interface BackupStatus {
	enabled: boolean;
	directory: string | null;
	intervalMinutes: number;
	keep: number;
	lastSuccessAt: number | null;
	lastFile: string | null;
	lastSizeBytes: number | null;
	lastErrorAt: number | null;
	lastError: string | null;
}

export async function fetchBackupStatus(): Promise<BackupStatus> {
	const res = await ok(await fetchWithTimeout(`${apiBase}/backup-status`), t('admin.sicherungsStatus'));
	return (await res.json()) as BackupStatus;
}

/** Sicherung sofort auslösen -- der Handgriff, mit dem man beim Aufbau EINMAL prüft, ob der Pfad überhaupt beschreibbar ist. */
export async function triggerBackupNow(): Promise<BackupStatus> {
	const res = await ok(
		await fetchWithTimeout(`${apiBase}/backup-now`, { method: 'POST' }, 30000),
		t('sicherung.jetztFehler')
	);
	return (await res.json()) as BackupStatus;
}


/**
 * Alle Anmeldungen einer Person beenden (Ebene 11, Anmeldung).
 *
 * Der eine Fall, für den es das gibt: Ein Gerät ist weg (verloren, im Zelt
 * liegen geblieben, jemand ist gegangen und hat es mitgenommen). Ein
 * ausgestelltes Token lässt sich nicht "entsignieren" -- der Server erhöht
 * deshalb `staff.token_version`, und jedes zuvor ausgestellte Token gilt beim
 * nächsten Online-Zugriff als ungültig. Ein Gerät, das GERADE offline ist,
 * arbeitet bis dahin weiter; das ist die ehrliche Grenze des Verfahrens und
 * für eine Vereinsfest-Größenordnung vertretbar.
 */
export async function revokeSessions(staffId: string): Promise<void> {
	await ok(
		await authFetch(`${apiBase}/staff/${staffId}/revoke-sessions`, { method: 'POST' }),
		t('personal.abmeldenFehler')
	);
}


/**
 * Nächstes Fest vorbereiten: Bestellungen, Zahlungen und Mitteilungen des
 * letzten Fests löschen, die komplette Einrichtung behalten.
 *
 * Der Server sichert vorher automatisch und lehnt ab, wenn keine Sicherung
 * eingerichtet ist -- diese Aktion vernichtet die Abrechnungsgrundlage eines
 * ganzen Fests.
 */
export interface NaechstesFestErgebnis {
	ok: boolean;
	gesichertAls: string | null;
	geloescht: { bestellungen: number; zahlungen: number; mitteilungen: number };
}

export async function naechstesFestVorbereiten(): Promise<NaechstesFestErgebnis> {
	// 60s statt der üblichen 15: Der Server legt vorher eine vollständige
	// Sicherung an, und die dauert bei einem gewachsenen Datenbestand.
	const res = await fetchWithTimeout(`${apiBase}/naechstes-fest`, { method: 'POST' }, 60000);
	if (!res.ok) {
		// Die Server-Meldung ist hier die eigentliche Information ("keine
		// Sicherung eingerichtet", "Sicherung fehlgeschlagen") -- ein
		// generisches "fehlgeschlagen (409)" würde den Grund verschlucken.
		const body = (await res.json().catch(() => null)) as { message?: string } | null;
		throw new Error(body?.message ?? `${t('sicherung.festFehler')} (${res.status})`);
	}
	return (await res.json()) as NaechstesFestErgebnis;
}
