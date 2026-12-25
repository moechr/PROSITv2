import { t } from '$lib/i18n/index.svelte';
import { browser } from '$app/environment';
import { apiBase } from './api';
import { fetchWithTimeout } from './fetchWithTimeout';
import { friendlyError } from './friendlyError';
import { subscribeToEvents } from './sse';
import { entwuerfeLoeschen } from './warenkorbEntwurf';
import { telemetrie } from './telemetrie';

const BACKOFF_BASE_MS = 1500;
const BACKOFF_MAX_MS = 20000;
const CACHE_KEY = 'prosit-catalog-cache';

/** Ab wie vielen verbleibenden Einheiten ein Produkt als "knapp" markiert wird. */
export const LOW_STOCK_THRESHOLD = 3;

export interface Product {
	id: string;
	name: string;
	/** null = ohne Kategorie -- Kategorien sind seit Ebene 11 ein eigenes Objekt statt Freitext, siehe `Category` unten. */
	categoryId: string | null;
	price: number;
	available: boolean;
	/** null = keine Bestandsführung (unbegrenzt), z. B. Fassbier. */
	stock: number | null;
	stationId: string | null;
	/** Gleitender Mittelwert der Zubereitungsdauer in Sekunden (Ebene 7) -- null, solange noch nie eine Position dieses Produkts abgeschlossen wurde. Bleibt der reine Produkt-Mittelwert, siehe `estimatedWaitSeconds` für die vorausschauende Variante. */
	avgPrepSeconds: number | null;
	/**
	 * Vorausschauende Schätzung, WÜRDE man dieses Produkt jetzt bestellen
	 * (Server: menu/waitEstimate.ts, hands-on angestoßen 2026-08-18) -- reiht
	 * sich hinter allen an der zuständigen Station gerade offenen Positionen
	 * ein und multipliziert mit deren aktuellem Tempo. `null` ohne Station
	 * oder ohne verlässliches aktuelles Tempo (zu wenige jüngste
	 * Fertigmeldungen) -- dann ist `avgPrepSeconds` die bessere verfügbare
	 * Schätzung.
	 */
	estimatedWaitSeconds: number | null;
	/**
	 * Zusammenstellbares Getränk (Migration 0037, hands-on gewünscht
	 * 2026-08-27) -- die Bedienung wählt die Zutaten beim Bestellen selbst,
	 * statt ein festes Rezept zu bekommen. Preis bleibt der Produktpreis.
	 */
	isMixable?: boolean;
	/** Nur eine Zutat wählbar, einfach (Migration 0056). */
	mixSingle?: boolean;
	/** Erlaubte Zutaten, nur bei `isMixable` gesetzt. Restmenge kommt mit, damit eine leere Flasche schon in der Auswahl sichtbar ist. */
	choices?: MixChoice[];
}

export interface MixChoice {
	id: string;
	name: string;
	available: boolean;
	stock: number | null;
}

/**
 * Eigenes Objekt statt reinem Freitext auf `products.category` (Ebene 11,
 * hands-on gemeldet, 2026-08-08: "eigene Kategorien-Tabelle mit fester
 * Sortierung") -- lässt sich leer anlegen, umbenennen und per fester
 * `sortOrder` sortieren, siehe db/migrations/0008_categories.sql.
 */
export interface Category {
	id: string;
	name: string;
	sortOrder: number;
}

export function isLowStock(product: Pick<Product, 'stock' | 'available'>): boolean {
	return product.available && product.stock !== null && product.stock <= LOW_STOCK_THRESHOLD;
}

/**
 * "dauert normalerweise ~X Min" -- an einer Stelle statt dupliziert (Ebene 7
 * hatte diesen Text bisher nur in TableOrderStatus.svelte). `null` ohne
 * gepflegten Wert: besser gar nichts anzeigen als eine erfundene Zahl.
 * Nimmt eine reine Sekundenzahl entgegen -- welche Quelle das war (die
 * vorausschauende Schätzung oder der Produkt-Mittelwert), entscheidet
 * `preferredWaitSeconds()` VOR diesem Aufruf, nicht die Formatierung selbst.
 */
export function formatPrepMinutes(waitSeconds: number | null): string | null {
	if (waitSeconds == null) return null;
	return t('produkt.dauertNormalerweise', { minuten: Math.max(1, Math.round(waitSeconds / 60)) });
}

/**
 * Vorausschauende Schätzung bevorzugt, Produkt-Mittelwert als Rückfall
 * (hands-on angestoßen 2026-08-18: "die schätzung der wartezeit sollte
 * vorausblickend sein") -- beide kommen letztlich vom selben Server-Endpunkt
 * (`estimatedWaitSeconds` aus `menu/waitEstimate.ts`), nur eben nicht immer:
 * eine Station ganz ohne jüngste Fertigmeldungen (Saisonstart, Testbetrieb)
 * hat noch kein verlässliches aktuelles Tempo, dann ist der reine Mittelwert
 * die bessere verfügbare Zahl als gar nichts zu zeigen.
 */
export function preferredWaitSeconds(estimatedWaitSeconds: number | null | undefined, avgPrepSeconds: number | null): number | null {
	return estimatedWaitSeconds ?? avgPrepSeconds;
}

/**
 * Die Tischnummer ist das Primäre (Ebene 11, hands-on gemeldet, 2026-08-08:
 * "Die Tischnummer sollte ... überall das präsente sein. Es kann dann bei
 * Bedarf ein 'Alias' in der Tischverwaltung gesetzt werden ... Basis soll
 * überall die tischnummer sein") -- `alias` ist nur noch eine optionale
 * Zusatzbenennung. `displayName` ("Tisch N" bzw. "Tisch N · Alias") kommt
 * bereits fertig formatiert vom Server (generierte Spalte, siehe
 * 0011_table_number_primary.sql) -- dieselbe Formatierung landet dadurch
 * automatisch auch auf dem Bon und in der Abarbeitung (orderStatus.ts/
 * renderTicket.ts/payTable.ts nutzen dieselbe Spalte), ohne die Logik hier
 * nochmal zu duplizieren.
 */
export interface Table {
	id: string;
	alias: string | null;
	tableNumber: number;
	displayName: string;
}

export interface Room {
	id: string;
	label: string;
	tables: Table[];
}

export interface Station {
	id: string;
	name: string;
	/**
	 * Wann diese Ausgabestelle einen Bon druckt (Server: Migration 0025):
	 * 'kein' rein digital, 'fertigstellung' Laufzettel beim Abschließen,
	 * 'eingang' Arbeitsbon nach Ablauf des Änderungsfensters.
	 */
	bonMode: 'kein' | 'fertigstellung' | 'eingang';
	/** Ebene 8: welcher Drucker-Instanz diese Station zugeordnet ist -- null = noch kein Drucker konfiguriert. */
	printInstanceId: string | null;
	/** Änderungsfenster: so lange nach dem Bestellen erscheint eine Position hier noch nicht. */
	releaseDelaySeconds?: number;
	/** Nur bei 'eingang': der gedruckte Bon gilt als erledigt (Migration 0055) -- die Bedienung zeigt "Bon gedruckt" statt "fertig". */
	arbeitsbonSchliesstAb?: boolean;
}

/**
 * Event-weite Einstellungen (Ebene 11, hands-on gemeldet 2026-08-08: "die
 * einstellung aus dem bezahldialog sollten in die verwaltung. die
 * direktabrechnug soll global eingestellt werden können und nicht
 * tischweise") -- vormals geräte-lokal in billingSettings.svelte.ts/
 * stationSettings.svelte.ts (localStorage) bzw. tischweise in
 * `tables.billing_mode`, jetzt ein einziger Satz Server-Einstellungen für das
 * ganze Event, über GET/PATCH /event in der Verwaltung gepflegt.
 */
export interface EventSettings {
	sofortabrechnungEnabled: boolean;
	tipAsChangeEnabled: boolean;
	graceHoldEnabled: boolean;
	keepUnprintedVisible: boolean;
	/** Trotz zu geringem Bestand buchen -- der Bestand laeuft dann ins Negative (Server: Migration 0022). */
	allowOversell: boolean;
	/** Wartende Gäste (Direktverkauf) beim Abarbeiten vorziehen -- siehe StationSummary. */
	prioritizeDirektverkauf: boolean;
	/** Bestätigungsdialog vor "Als bezahlt markieren" (Ebene 11, hands-on gemeldet 2026-08-08) -- gegen Fehltipps beim Kassieren. */
	confirmBeforePayment: boolean;
	/** Direktverkauf/Bon-Verkauf (Ebene 11, hands-on gemeldet 2026-08-08) -- blendet den Kasse-Zugang in der Bedienung erst ein, wenn hier eingeschaltet. */
	direktverkaufEnabled: boolean;
	/** Womit die Tischauswahl aufgeht (Migration 0026, hands-on gewünscht 2026-08-13): Raum-/Tischliste oder Zahlenfeld. Der andere Weg bleibt jeweils erreichbar. */
	tableEntryMode: 'liste' | 'nummer';
	/** Abholschein-Druck beim Kassieren an der POS-Kasse (Ebene 11, hands-on gemeldet 2026-08-10) -- 'aus', oder ein Bon pro betroffener Ausgabestelle ('pro_station'), oder ein Sammelbon ('einzelbon'). */
	posKasseReceiptMode: 'aus' | 'pro_station' | 'einzelbon';
	/** Nur für den Modus 'einzelbon' relevant -- welcher Drucker den Sammelbon bekommt. Der Modus 'pro_station' nutzt stattdessen die ohnehin vorhandene Zuordnung je Ausgabestelle. */
	posKassePrintInstanceId: string | null;
	/**
	 * Geschätzte Zubereitungsdauer direkt an der Artikel-Kachel beim Bestellen
	 * (hands-on vorgemerkt, 2026-08-16: "die geschätzten wartezeiten optional
	 * direkt an den artikel mit ran") -- bisher stand die Schätzung erst
	 * nachträglich in "Meine Bestellungen". Nur bei Artikeln mit gepflegtem
	 * `avgPrepSeconds`, Default aus (Rauschen auf einer vollen Speisekarte).
	 */
	showPrepTimeOnMenu: boolean;
	/**
	 * Preis-Override als eigenes, admin-konfigurierbares Recht (Migration
	 * 0043, hands-on gemeldet 2026-08-28): "es soll in der Verwaltung
	 * auskonfigurierbar sein, dass der Preis angepasst werden darf. Die
	 * Option soll dann einfach gar nicht angezeigt werden wenn nicht
	 * konfiguriert." Bei aus zeigen LineEditor/ServerLineEditor das
	 * Preisfeld gar nicht erst (kein `disabled`, ein `{#if}`). Default aus.
	 */
	priceOverrideEnabled: boolean;
	/**
	 * Kategorie-Kacheln oder Buchstaben-Schnellsuche beim Bestellen/Kassieren
	 * (Migration 0045, hands-on gewünscht 2026-09-02, nach mehreren Mockup-
	 * Runden zu "Produktsuche über verbleibende Buchstaben"). Default
	 * 'kacheln' -- bisheriges Verhalten. Der jeweils andere Weg bleibt über
	 * den Umschalter im Kopf jederzeit erreichbar, exakt wie tableEntryMode.
	 */
	productPickerMode: 'kacheln' | 'suche';
	/**
	 * Geführter Rundgang in der Bedienung (Migration 0051, hands-on gewünscht
	 * 2026-10-02: "für die bedienungen möchte ich die option einer geführten
	 * rundtour zeigen, wie eine bestellung abläuft ... ob die rundtour zur
	 * verfügung stehen soll soll in der konfig eingestellt werden"). Steuert
	 * BEIDE Einstiege: den Menüeintrag und das einmalige Angebot über der
	 * Tischliste (siehe lib/rundgang/). Default an -- wer das System noch
	 * nicht kennt, kann einen Lernweg nicht selbst einschalten.
	 */
	rundgangEnabled: boolean;
	/**
	 * Nach dem Abschicken (und bei Sofortabrechnung nach dem Abkassieren)
	 * zurück zur Tischliste bzw. zum Zahlenfeld (Migration 0057, Feedback
	 * Weihnachtsfeier 2026-12-19: wer auf dem abgeschlossenen Tisch stehen
	 * blieb, bestellte am nächsten Tisch versehentlich weiter auf den alten).
	 * Default an.
	 */
	returnToTablesAfterOrder: boolean;
	/**
	 * Reine Server-Umgebungsvariable (`PUBLIC_DEMO`, Ebene 12, öffentliche
	 * Vorführung, siehe auth/requireAuth.ts), kein DB-Feld. Der eigentliche
	 * Schutz sitzt serverseitig -- hier nur, damit die Verwaltung die
	 * betroffenen Reiter (Personal, Drucker, Geräte, Sicherung) gar nicht
	 * erst anzeigt, statt Besucher in eine 403-Meldung laufen zu lassen.
	 */
	publicDemoEnabled: boolean;
	/**
	 * Welches Fest gerade läuft (`GET /event` -> `id`). Angefangene Warenkörbe
	 * hängen daran (warenkorbEntwurf.ts): die Tisch-IDs überleben "Nächstes
	 * Fest vorbereiten", ein Entwurf vom Vorfest darf trotzdem nicht auftauchen.
	 */
	eventId: string | null;
}

const DEFAULT_EVENT_SETTINGS: EventSettings = {
	sofortabrechnungEnabled: false,
	tipAsChangeEnabled: false,
	graceHoldEnabled: false,
	keepUnprintedVisible: false,
	allowOversell: false,
	prioritizeDirektverkauf: false,
	confirmBeforePayment: false,
	direktverkaufEnabled: false,
	tableEntryMode: 'liste',
	posKasseReceiptMode: 'aus',
	posKassePrintInstanceId: null,
	showPrepTimeOnMenu: false,
	priceOverrideEnabled: false,
	productPickerMode: 'kacheln',
	rundgangEnabled: true,
	returnToTablesAfterOrder: true,
	publicDemoEnabled: false,
	eventId: null
};

/**
 * Ersetzt die statischen Fixtures aus data/mock.ts durch echte Daten vom
 * Server (Ebene 11: ein Server bedient ein laufendes Event, deshalb kein
 * Event-Picker — /menu, /sitzplan, /stations liefern immer "das aktuelle
 * Event"). Einmalig geladen beim App-Start, siehe routes/+layout.svelte.
 */
class Catalog {
	products = $state<Product[]>([]);
	categories = $state<Category[]>([]);
	rooms = $state<Room[]>([]);
	stations = $state<Station[]>([]);
	eventSettings = $state<EventSettings>(DEFAULT_EVENT_SETTINGS);
	loaded = $state(false);
	/** true = angezeigte Daten kommen aus dem lokalen Cache eines fehlgeschlagenen Kaltstarts, nicht vom Server. */
	stale = $state(false);
	error = $state<string | null>(null);

	private attempts = 0;
	private retryTimer: ReturnType<typeof setTimeout> | null = null;
	private listenersAttached = false;
	/** Sammelt mehrere 'orders'-Events innerhalb kurzer Zeit zu EINEM Nachladen -- siehe `scheduleWaitEstimateRefresh()`. */
	private ordersRefreshTimer: ReturnType<typeof setTimeout> | null = null;

	async init() {
		if (!browser) return;
		// Fest vom letzten Start -- für festWechselPruefen(), auch wenn der Cache
		// sonst nur bei einem gescheiterten Kaltstart gelesen wird.
		if (this.letzteEventId === null) {
			try {
				const raw = localStorage.getItem(CACHE_KEY);
				this.letzteEventId = raw ? ((JSON.parse(raw) as { eventSettings?: { eventId?: string | null } }).eventSettings?.eventId ?? null) : null;
			} catch {
				// Kein/kaputter Cache -- dann greift nur die Prüfung je Entwurf.
			}
		}

		// Nur einmal anhängen, auch wenn init() erneut aufgerufen wird (z. B. bei
		// Root-Layout-Remounts) — sonst summieren sich Listener bei jedem Aufruf.
		if (!this.listenersAttached) {
			this.listenersAttached = true;
			window.addEventListener('online', () => this.retryNow());
			document.addEventListener('visibilitychange', () => {
				if (document.visibilityState === 'visible') this.retryNow();
			});
			// SSE (Ebene 4): ursprünglich nur "Bestand von Zutat Y hat sich
			// geändert" -> /menu neu laden. Seit der Verwaltung (Ebene 11) können
			// auch Stationen/Sitzplan sich zur Laufzeit ändern (Stationen-CRUD,
			// demnächst Räume & Tische) -- dasselbe grobkörnige 'menu'-Event deckt
			// jetzt alles ab, siehe refreshMenu().
			subscribeToEvents(
				(event) => {
					if (event.type === 'menu') this.refreshMenu();
					// Nur bei eingeschaltetem Schalter (Default aus, siehe
					// showPrepTimeOnMenu) -- die vorausschauende Schätzung an der
					// Kachel braucht frische Warteschlangen-/Tempo-Daten, aber ein
					// volles Nachladen bei JEDER Bestellung/Fertigmeldung IRGENDEINER
					// Station im ganzen Fest wäre unnötige Last auf allen anderen
					// Geräten, die die Kachel-Anzeige gar nicht eingeschaltet haben.
					else if (event.type === 'orders' && this.eventSettings.showPrepTimeOnMenu) this.scheduleWaitEstimateRefresh();
				},
				/**
				 * Steht die SSE-Verbindung wieder, ist der Server nachweislich
				 * erreichbar -- der zuverlässigste Auslöser, den dieses Projekt
				 * hat (siehe connectionStatus.svelte.ts: `navigator.onLine` meldet
				 * auf iOS praktisch nie ehrlich, dass das Netz zurück ist).
				 *
				 * Ohne diesen Anstoß blieb ein Gerät, das ohne Netz gestartet war
				 * und danach im Vordergrund blieb, auf "Lädt…" stehen: kein
				 * `online`-Ereignis, kein Wechsel der Sichtbarkeit, also nichts,
				 * was einen neuen Versuch ausgelöst hätte (am Handy gemeldet,
				 * 2026-08-13).
				 */
				(status) => {
					if (status === 'connected') this.retryNow();
				}
			);
		}

		if ((this.loaded && !this.stale) || this.retryTimer) return;
		await this.load();
	}

	private async load() {
		try {
			const [menu, categories, sitzplan, stations, event] = await Promise.all([
				fetchWithTimeout(`${apiBase}/menu`).then((r) => r.json() as Promise<{ products: Product[] }>),
				fetchWithTimeout(`${apiBase}/categories`).then((r) => r.json() as Promise<{ categories: Category[] }>),
				fetchWithTimeout(`${apiBase}/sitzplan`).then((r) => r.json() as Promise<{ rooms: Room[] }>),
				fetchWithTimeout(`${apiBase}/stations`).then((r) => r.json() as Promise<{ stations: Station[] }>),
				fetchWithTimeout(`${apiBase}/event`).then((r) => r.json() as Promise<EventSettings>)
			]);
			this.products = menu.products;
			this.categories = categories.categories;
			this.rooms = sitzplan.rooms;
			this.stations = stations.stations;
			this.eventSettings = {
				sofortabrechnungEnabled: event.sofortabrechnungEnabled,
				tipAsChangeEnabled: event.tipAsChangeEnabled,
				graceHoldEnabled: event.graceHoldEnabled,
				keepUnprintedVisible: event.keepUnprintedVisible,
				allowOversell: event.allowOversell,
				prioritizeDirektverkauf: event.prioritizeDirektverkauf,
				confirmBeforePayment: event.confirmBeforePayment,
				direktverkaufEnabled: event.direktverkaufEnabled,
				tableEntryMode: event.tableEntryMode,
				posKasseReceiptMode: event.posKasseReceiptMode,
				posKassePrintInstanceId: event.posKassePrintInstanceId,
				showPrepTimeOnMenu: event.showPrepTimeOnMenu,
				priceOverrideEnabled: event.priceOverrideEnabled,
				productPickerMode: event.productPickerMode,
				rundgangEnabled: event.rundgangEnabled,
				// `?? true`: ein Server ohne Migration 0057 liefert das Feld nicht.
				returnToTablesAfterOrder: event.returnToTablesAfterOrder ?? true,
				publicDemoEnabled: event.publicDemoEnabled,
				eventId: (event as unknown as { id?: string }).id ?? null
			};
			telemetrie.einstellen((event as { telemetrieLauf?: string | null }).telemetrieLauf);
			this.festWechselPruefen();
			this.error = null;
			this.loaded = true;
			this.stale = false;
			this.attempts = 0;
			this.persistCache();
			if (this.retryTimer) {
				clearTimeout(this.retryTimer);
				this.retryTimer = null;
			}
		} catch (err) {
			// Anders als beim Outbox-Retry (der bewusst nur bei Netzfehlern erneut
			// versucht, nie bei einer Server-Entscheidung) gibt es hier keine
			// vergleichbare "Ablehnung" — jeder Fehlschlag hier ist ein Netz-/
			// Ladeproblem, also wird immer erneut versucht.
			this.error = friendlyError(err, t('katalog.ladenFehler'));
			// Kaltstart-Fehlschlag (noch nie erfolgreich geladen): letzten
			// bekannten Stand aus dem letzten erfolgreichen Lauf zeigen, statt
			// Sitzplan/Speisekarte komplett leer zu lassen — veraltet, aber
			// nutzbar. War schon einmal erfolgreich geladen, bleiben die
			// bisherigen (frischeren) Daten unangetastet stehen.
			if (!this.loaded) this.loadFromCache();
			this.scheduleRetry();
		}
	}

	/**
	 * Gezielter Nachlade-Pfad für SSE-"menu"-Events -- ursprünglich nur der
	 * Bestand, dann auch die Kategorien, jetzt auch Stationen und Sitzplan
	 * (Ebene 11: alles, was in der Verwaltung zur Laufzeit geändert werden
	 * kann, teilt sich dasselbe grobkörnige Event, siehe events/bus.ts).
	 */
	private async refreshMenu() {
		try {
			const [menu, categories, sitzplan, stations, event] = await Promise.all([
				fetchWithTimeout(`${apiBase}/menu`).then((r) => r.json() as Promise<{ products: Product[] }>),
				fetchWithTimeout(`${apiBase}/categories`).then((r) => r.json() as Promise<{ categories: Category[] }>),
				fetchWithTimeout(`${apiBase}/sitzplan`).then((r) => r.json() as Promise<{ rooms: Room[] }>),
				fetchWithTimeout(`${apiBase}/stations`).then((r) => r.json() as Promise<{ stations: Station[] }>),
				fetchWithTimeout(`${apiBase}/event`).then((r) => r.json() as Promise<EventSettings>)
			]);
			this.products = menu.products;
			this.categories = categories.categories;
			this.rooms = sitzplan.rooms;
			this.stations = stations.stations;
			this.eventSettings = {
				sofortabrechnungEnabled: event.sofortabrechnungEnabled,
				tipAsChangeEnabled: event.tipAsChangeEnabled,
				graceHoldEnabled: event.graceHoldEnabled,
				keepUnprintedVisible: event.keepUnprintedVisible,
				allowOversell: event.allowOversell,
				prioritizeDirektverkauf: event.prioritizeDirektverkauf,
				confirmBeforePayment: event.confirmBeforePayment,
				direktverkaufEnabled: event.direktverkaufEnabled,
				tableEntryMode: event.tableEntryMode,
				posKasseReceiptMode: event.posKasseReceiptMode,
				posKassePrintInstanceId: event.posKassePrintInstanceId,
				showPrepTimeOnMenu: event.showPrepTimeOnMenu,
				priceOverrideEnabled: event.priceOverrideEnabled,
				productPickerMode: event.productPickerMode,
				rundgangEnabled: event.rundgangEnabled,
				// `?? true`: ein Server ohne Migration 0057 liefert das Feld nicht.
				returnToTablesAfterOrder: event.returnToTablesAfterOrder ?? true,
				publicDemoEnabled: event.publicDemoEnabled,
				eventId: (event as unknown as { id?: string }).id ?? null
			};
			telemetrie.einstellen((event as { telemetrieLauf?: string | null }).telemetrieLauf);
			this.festWechselPruefen();
			this.persistCache();
		} catch {
			// Verbindung kurz weg/Server nicht erreichbar — kein eigener Retry
			// nötig, das nächste SSE-Event bzw. der SSE-Reconnect holt es nach.
		}
	}

	/**
	 * Bündelt mehrere 'orders'-Events zu EINEM Nachladen (hands-on angestoßen
	 * 2026-08-18, siehe `estimatedWaitSeconds` auf `Product`) -- ein Sammel-
	 * Abschluss ("alle" an einer Ausgabestelle) löst mehrere fast gleichzeitige
	 * 'orders'-Events aus, jedes einzeln nachzuladen wäre unnötig (dieselbe
	 * Überlegung wie beim serverseitigen Pendant, siehe orderStatus.ts's
	 * `status-batch`-Kommentar zu genau diesem Muster). 1,5s statt sofort:
	 * lang genug, um einen Bündel zusammenzufassen, kurz genug, dass die
	 * Kachel-Anzeige trotzdem zeitnah wirkt.
	 */
	private scheduleWaitEstimateRefresh() {
		if (this.ordersRefreshTimer) return;
		this.ordersRefreshTimer = setTimeout(() => {
			this.ordersRefreshTimer = null;
			this.refreshProductsOnly();
		}, 1500);
	}

	/**
	 * Leichter als `refreshMenu()`: nur `/menu` neu laden, nicht auch
	 * Kategorien/Sitzplan/Stationen/Event -- die ändern sich durch eine
	 * Bestellung/Fertigmeldung nie, nur die in `/menu` mitgelieferte
	 * `estimatedWaitSeconds` tut das.
	 */
	private async refreshProductsOnly() {
		try {
			this.products = await fetchWithTimeout(`${apiBase}/menu`).then((r) => r.json() as Promise<{ products: Product[] }>).then((m) => m.products);
		} catch {
			// Wie refreshMenu(): kein eigener Retry, das nächste Event holt es nach.
		}
	}

	/**
	 * Neues Fest seit dem letzten bekannten Stand? Dann sind alle angefangenen
	 * Warenkörbe auf diesem Gerät von gestern (warenkorbEntwurf.ts).
	 */
	private letzteEventId: string | null = null;
	private festWechselPruefen() {
		const neu = this.eventSettings.eventId;
		if (browser && neu && this.letzteEventId && neu !== this.letzteEventId) entwuerfeLoeschen();
		if (neu) this.letzteEventId = neu;
	}

	private persistCache() {
		if (!browser) return;
		try {
			localStorage.setItem(
				CACHE_KEY,
				JSON.stringify({
					products: this.products,
					categories: this.categories,
					rooms: this.rooms,
					stations: this.stations,
					eventSettings: this.eventSettings
				})
			);
		} catch {
			// Speicher voll/gesperrt — kein Beinbruch, nur kein Fallback beim nächsten Kaltstart.
		}
	}

	private loadFromCache() {
		if (!browser) return;
		try {
			const raw = localStorage.getItem(CACHE_KEY);
			if (!raw) return;
			const cached = JSON.parse(raw) as {
				products: Product[];
				categories?: Category[];
				rooms: Room[];
				stations: Station[];
				eventSettings?: EventSettings;
			};
			this.products = cached.products;
			this.categories = cached.categories ?? [];
			this.rooms = cached.rooms;
			this.stations = cached.stations;
			// Über die Vorgaben gelegt: ein Cache von vor einem neuen Feld kennt es nicht.
			this.eventSettings = { ...DEFAULT_EVENT_SETTINGS, ...cached.eventSettings };
			this.letzteEventId = this.eventSettings.eventId;
			this.loaded = true;
			this.stale = true;
		} catch {
			// Kaputter/fehlender Cache-Eintrag — bleibt einfach leer, kein Absturz.
		}
	}

	/** Backoff gegen Thundering-Herd, dazu online/visibilitychange als Sofort-Trigger — wie beim Outbox-Retry (Ebene 1/2). */
	private scheduleRetry() {
		const delay = Math.min(BACKOFF_BASE_MS * 2 ** this.attempts, BACKOFF_MAX_MS);
		this.attempts += 1;
		this.retryTimer = setTimeout(() => {
			this.retryTimer = null;
			this.load();
		}, delay);
	}

	/** Sofort neu versuchen -- Ereignis-Auslöser oben und der Knopf in der Ansicht. */
	retryNow() {
		if (this.loaded && !this.stale) return;
		if (this.retryTimer) {
			clearTimeout(this.retryTimer);
			this.retryTimer = null;
		}
		this.attempts = 0;
		this.load();
	}

	/**
	 * Erzwingt ein sofortiges Nachladen von Speisekarte+Kategorien -- für die
	 * Verwaltung (Ebene 11): nach einer eigenen Änderung dort nicht auf den
	 * SSE-"menu"-Roundtrip warten müssen (kommt ohnehin gleich hinterher,
	 * das hier macht nur die eigene Seite selbst spürbar schneller sichtbar).
	 */
	async refreshCatalog(): Promise<void> {
		await this.refreshMenu();
	}

	productById(productId: string): Product | undefined {
		return this.products.find((p) => p.id === productId);
	}

	/**
	 * An dieser Station gilt der gedruckte Arbeitsbon als erledigt (Migration
	 * 0055). "fertig" heißt dort nur "Bon ist in der Küche", deshalb zeigt die
	 * Bedienung "Bon gedruckt" (siehe `lineStatusLabel` in orderStatus.ts).
	 */
	bonGiltAlsErledigt(stationId: string | null): boolean {
		const station = stationId ? this.stations.find((s) => s.id === stationId) : undefined;
		return station?.bonMode === 'eingang' && station.arbeitsbonSchliesstAb === true;
	}

	stationLabel(stationId: string | null): string {
		if (!stationId) return '–';
		return this.stations.find((s) => s.id === stationId)?.name ?? stationId;
	}

	categoryLabel(categoryId: string | null): string {
		if (!categoryId) return t('produkt.ohneKategorie');
		return this.categories.find((c) => c.id === categoryId)?.name ?? categoryId;
	}

	tableById(tableId: string): { table: Table; roomLabel: string } | undefined {
		for (const room of this.rooms) {
			const table = room.tables.find((t) => t.id === tableId);
			if (table) return { table, roomLabel: room.label };
		}
		return undefined;
	}

	/**
	 * Lokale Übernahme nach einem erfolgreichen Zuordnungs-PATCH -- die
	 * Verwaltung (Ebene 8/11): Stationen ändern sich zur Laufzeit sonst nie,
	 * die Drucker-Zuordnung ist der eine Fall, der es tut.
	 */
	setStationPrintInstance(stationId: string, printInstanceId: string | null) {
		const station = this.stations.find((s) => s.id === stationId);
		if (station) station.printInstanceId = printInstanceId;
	}
}

export const catalog = new Catalog();
