<script lang="ts">
	import { onDestroy } from 'svelte';
	import { betrag, t, tischName, uhrzeit } from '$lib/i18n/index.svelte';
	import type { TextSchluessel } from '$lib/i18n/de';
	import { page } from '$app/stores';
	import { beforeNavigate, goto } from '$app/navigation';
	import { browser } from '$app/environment';
	import AppMenuButton from '$lib/components/AppMenuButton.svelte';
	import Button from '$lib/components/Button.svelte';
	import CategoryTabs from '$lib/components/CategoryTabs.svelte';
	import ErsatzSheet from '$lib/components/ErsatzSheet.svelte';
	import LineEditor from '$lib/components/LineEditor.svelte';
	import MixSheet from '$lib/components/MixSheet.svelte';
	import PaymentDialog from '$lib/components/PaymentDialog.svelte';
	import ProduktSchnellsuche from '$lib/components/ProduktSchnellsuche.svelte';
	import StatusChip from '$lib/components/StatusChip.svelte';
	import TableOrderStatus from '$lib/components/TableOrderStatus.svelte';
	import { bucheErsatz } from '$lib/ersatz';
	import type { OrderLine } from '$lib/outbox/types';
	import {
		addMixedUnit,
		addUnit,
		removeUnit,
		setMix,
		applyLineChanges,
		cartCount as countUnits,
		cartTotal as sumCart,
		lineTotal,
		removeLine,
		unitPrice,
		type CartLine,
		type LineChanges
	} from '$lib/cart';
	import { catalog, formatPrepMinutes, isLowStock, preferredWaitSeconds, type Product } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { newId } from '$lib/id';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import { rundgang } from '$lib/rundgang/rundgang.svelte';
	import type { OutboxState } from '$lib/outbox/types';
	import { cancelLine, editLine, fetchTableOrders, fetchTableOverview, POLL_INTERVAL_MS } from '$lib/orderstate/api';
	import { startPolling } from '$lib/poll';
	import { subscribeToEvents } from '$lib/sse';
	import { scrollLock } from '$lib/scrollLock';
	import { swipeTabs } from '$lib/swipeTabs';
	import type { ServerOrder } from '$lib/orderstate/orderStatus';
	import { session } from '$lib/session.svelte';
	import {
		offeneRueckerstattungen,
		offeneZubereitung,
		unbezahlteZeilen,
		waiterHistory
	} from '$lib/waiterHistory.svelte';
	import { persistStaffPreferences } from '$lib/auth';
	import { nachAbschluss, type AbschlussArt } from '$lib/nachAbschluss.svelte';
	import { ENTWURF_PRAEFIX, entwurfBewerten, entwurfErstellen } from '$lib/warenkorbEntwurf';
	import { modal } from '$lib/modal';

	let tableId = $derived($page.params.id ?? '');
	let table = $derived.by(() => {
		const found = catalog.tableById(tableId);
		return found ? { ...found.table, roomLabel: found.roomLabel } : undefined;
	});

	// Statuseinblick fürs eigene Tisch nicht mehr als eigene Ansicht mit
	// Umschalter, sondern als schmale, einklappbare Zeile über der
	// Essensauswahl (die den meisten Bildschirmplatz braucht) — das
	// häufigste, zeitkritische Bedürfnis ("wo bleibt das Essen?", Gast steht
	// direkt davor) bleibt ein Fingertipp entfernt, ohne dafür eine ganze
	// Bildschirmbreite zu opfern. Der vollständige, tischübergreifende
	// Statusüberblick lebt jetzt allein in "Meine Bestellungen".
	let statusExpanded = $state(false);
	// Zahldialog: manuell aus der Statusansicht heraus (Standard-Tab-Modus),
	// automatisch direkt nach dem Senden bei Sofortabrechnung (siehe
	// sendOrder()), oder per Direktzugriff aus dem Sitzplan (?pay=1 -- Ebene 1,
	// Betrag-Chip in der Tischliste springt direkt hierher).
	let paymentOpen = $state(false);
	$effect(() => {
		if ($page.url.searchParams.get('pay') === '1') paymentOpen = true;
	});

	/**
	 * Zurück zur Tischliste bzw. zum Zahlenfeld, sobald der Tisch abgeschlossen
	 * ist (Feedback Weihnachtsfeier 2026-12-19, Event-Einstellung
	 * `returnToTablesAfterOrder`, Default an): Bedienungen gingen zum nächsten
	 * Tisch und bestellten versehentlich weiter auf den alten, weil die App auf
	 * dem gerade abgeschlossenen Tisch stehen blieb.
	 *
	 * "Abgeschlossen" heißt: ohne Sofortabrechnung das Abschicken; mit
	 * Sofortabrechnung das Schließen des danach aufgehenden Zahldialogs
	 * (bezahlt oder bewusst weggetippt -- die Bestellung ist in beiden Fällen
	 * raus). Ein von Hand geöffneter Zahldialog führt nur zurück, wenn darin
	 * auch kassiert wurde; wer nur nachschaut, bleibt am Tisch.
	 *
	 * Nicht während des geführten Rundgangs: der erklärt nach dem Abschicken
	 * gerade die Tischseite weiter.
	 */
	let zahlungNachSenden = false;
	let imDialogBezahlt = false;

	function zurueckZurTischliste(art: AbschlussArt) {
		if (!catalog.eventSettings.returnToTablesAfterOrder || rundgang.aktiv || !table) return;
		// Roh gespeichert, übersetzt wird erst beim Anzeigen (tischName).
		nachAbschluss.melden(art, `${table.roomLabel} · ${table.displayName}`);
		goto('/tables');
	}

	function zahldialogGeschlossen() {
		paymentOpen = false;
		const nachSenden = zahlungNachSenden;
		const bezahlt = imDialogBezahlt;
		zahlungNachSenden = false;
		imDialogBezahlt = false;
		// Aus der Verlassen-Rückfrage abgeschickt: dorthin, wohin es eigentlich gehen sollte.
		if (zielNachSenden) {
			const ziel = zielNachSenden;
			zielNachSenden = null;
			goto(ziel);
			return;
		}
		if (nachSenden || bezahlt) zurueckZurTischliste(bezahlt ? 'bezahlt' : 'gesendet');
	}

	// catalog.categories ist beim ersten Render evtl. noch leer (Fetch läuft im
	// Root-Layout) — activeCategory zieht nach, sobald Daten da sind. Hält
	// jetzt eine Kategorie-ID (Ebene 11: Kategorien sind ein eigenes Objekt
	// statt Freitext, siehe catalog.svelte.ts).
	//
	// Nur Kategorien mit tatsächlich bestellbaren Produkten werden als Reiter
	// gezeigt (echter Bug, hands-on gemeldet, 2026-08-08 im selben Atemzug wie
	// die Frage dazu: eine reine Komponenten-Kategorie -- nur is_pseudo-
	// Produkte, von GET /menu ohnehin komplett gefiltert -- landete sonst als
	// leerer erster Reiter, activeCategory zeigte dadurch standardmäßig auf
	// eine Kategorie ganz ohne sichtbare Produkte).
	let categoryTabs = $derived(
		catalog.categories
			.filter((c) => catalog.products.some((p) => p.categoryId === c.id))
			.map((c) => ({ id: c.id, label: c.name }))
	);
	let activeCategory = $state('');
	$effect(() => {
		if (!activeCategory && categoryTabs.length > 0) {
			activeCategory = categoryTabs[0].id;
		}
	});
	let visibleProducts = $derived(catalog.products.filter((p) => p.categoryId === activeCategory));

	/**
	 * Kategorie-Kacheln oder Buchstaben-Schnellsuche (Migration 0045, hands-on
	 * gewünscht 2026-09-02: "ein eigener slider um zwischen tabelle und
	 * schnellsuche umschalten zu können ... auch als setting für jeden
	 * einzelnen user setzbar inkl. auto einstellung aus zentraler
	 * verwaltung"). Persönliche Übersteuerung (`session.productPickerMode`)
	 * geht vor der event-weiten Vorgabe (`catalog.eventSettings`) -- gleiches
	 * Zwei-Ebenen-Muster wie `tableEntryMode` (siehe dort). Ein Tipp auf den
	 * Umschalter setzt IMMER eine explizite Übersteuerung; der Rückweg zu
	 * "Automatisch" läuft über PreferencesSheet.svelte.
	 */
	let produktModus = $derived(session.productPickerMode ?? catalog.eventSettings.productPickerMode);
	function produktModusSetzen(modus: 'kacheln' | 'suche') {
		session.productPickerMode = modus;
		persistStaffPreferences();
	}

	let serverOrders = $state<ServerOrder[]>([]);
	let statusError = $state<string | null>(null);
	/**
	 * Für den Schnellzugriffs-Button im Header, den einzigen Weg zum
	 * Zahldialog von hier aus (hands-on gemeldet, 2026-08-07: erst nur für
	 * Sofortabrechnung gedacht, dann auf alle Tische ausgeweitet, siehe
	 * `.quick-pay` im Template) -- dieselbe Tischübersicht, die auch die
	 * Tischliste für ihren Bezahlen-Chip nutzt (`tables/+page.svelte`), hier
	 * nur für den einen aktuellen Tisch ausgewertet.
	 */
	let openTotal = $state(0);

	async function reloadStatus() {
		if (!tableId) return;
		try {
			serverOrders = await fetchTableOrders(tableId);
			statusError = null;
		} catch (err) {
			statusError = friendlyError(err);
		}
	}

	async function reloadOverview() {
		if (!tableId) return;
		try {
			const overview = await fetchTableOverview();
			openTotal = overview[tableId]?.openTotal ?? 0;
		} catch {
			// Verbindung kurz weg — bleibt einfach beim letzten bekannten Stand,
			// derselbe Umgang wie in tables/+page.svelte.
		}
	}

	// SSE (Ebene 4) treibt die Aktualisierung nahezu in Echtzeit; das lange
	// Poll-Intervall bleibt als Fallback, falls die SSE-Verbindung dauerhaft
	// nicht zustande kommt (siehe orderstate/api.ts).
	$effect(() => startPolling(reloadStatus, POLL_INTERVAL_MS));
	$effect(() => startPolling(reloadOverview, POLL_INTERVAL_MS));
	$effect(() =>
		subscribeToEvents((event) => {
			if (event.type === 'orders') {
				reloadStatus();
				reloadOverview();
			}
		})
	);

	async function cancelOrderLine(lineId: string) {
		try {
			await cancelLine(lineId);
			await reloadStatus();
		} catch (err) {
			statusError = friendlyError(err, t('tisch.stornierenFehler'));
		}
	}

	async function editOrderLine(lineId: string, edit: { note: string | null; priceOverride: number | null }) {
		try {
			await editLine(lineId, edit);
			await reloadStatus();
		} catch (err) {
			statusError = friendlyError(err, t('tisch.bearbeitenFehler'));
		}
	}

	// Noch nicht fertige/stornierte Positionen dieses Tisches — Badge an der
	// Status-Einblendzeile. 'fertig' zählt hier schon als erledigt: die
	// Auslieferung läuft über einen Zuträger ohne Gerät, es gibt keinen
	// "serviert"-Quittierschritt durch die Bedienung in diesem Workflow.
	let openCount = $derived(
		serverOrders
			.flatMap((o) => o.lines)
			.filter((l) => l.status !== 'fertig' && l.status !== 'serviert' && l.status !== 'storniert').length
	);

	/**
	 * Dieselben vier tischübergreifenden Warnzähler, die früher am
	 * "Bestellungen"-Bottom-Nav-Knopf hingen (Migration/hands-on gewünscht
	 * 2026-09-02: "wäre es denkbar, bestellungen mit dem status button zu
	 * kombinieren?" -- das Bottom-Nav fällt komplett weg, "Status" wird der
	 * kombinierte Knopf). `openCount` oben bleibt der PRIMÄRE Badge (Positionen
	 * an DIESEM Tisch); diese vier ergänzen ihn um das, was tischübergreifend
	 * über die ganze Schicht ansteht. Gleiche Funktionen wie in
	 * `my-orders/+page.svelte`, siehe waiterHistory.svelte.ts für die volle
	 * Begründung je Zähler.
	 */
	let waitingCount = $derived(outbox.orders.filter((o) => o.state !== 'bestaetigt').length);
	let unbezahltCount = $derived(
		catalog.eventSettings.sofortabrechnungEnabled ? unbezahlteZeilen(waiterHistory.orders) : 0
	);
	let rueckerstattungCount = $derived(
		offeneRueckerstattungen(waiterHistory.orders, waiterHistory.erledigteRueckerstattungen)
	);
	let inArbeitCount = $derived(offeneZubereitung(waiterHistory.orders));
	let irgendeinIcon = $derived(
		waitingCount > 0 || unbezahltCount > 0 || rueckerstattungCount > 0 || inArbeitCount > 0
	);
	/**
	 * Ein einzelner Punkt statt vier einzelner Marker (hands-on korrigiert,
	 * per Screenshot: die vier kamen zusammen breiter als der ohnehin schon
	 * schmale, zweizeilige Status-Knopf und liefen in dessen eigene Schrift
	 * hinein). Genügt als "hier steht tischübergreifend etwas an"-Signal;
	 * die genaue Aufschlüsselung steht ohnehin gleich in "Alle Bestellungen
	 * ansehen" -- Priorität: Geld (kritisch) vor Sendevorgängen (warnend) vor
	 * reiner Information (Zubereitung).
	 */
	let warnFarbe = $derived(
		unbezahltCount > 0 || rueckerstattungCount > 0
			? 'icon-crit'
			: waitingCount > 0
				? 'icon-warn'
				: inArbeitCount > 0
					? 'icon-muted'
					: null
	);
	let warnText = $derived(
		[
			waitingCount > 0 ? t('warnung.nichtAngekommen', { anzahl: waitingCount }) : null,
			unbezahltCount > 0 ? t('warnung.unbezahlt', { anzahl: unbezahltCount }) : null,
			rueckerstattungCount > 0 ? t('warnung.rueckerstattung', { anzahl: rueckerstattungCount }) : null,
			inArbeitCount > 0 ? t('warnung.inZubereitung', { anzahl: inArbeitCount }) : null
		]
			.filter(Boolean)
			.join(' · ')
	);

	/**
	 * Gespiegelter Warenkorb, seit dem Befund zur Weihnachtsfeier 2026-12-19
	 * ("Artikel im Warenkorb, die ich nicht bestellt habe") mit Person, Fest
	 * und Zeitpunkt -- siehe lib/warenkorbEntwurf.ts. Frisch (Neuladen, App
	 * neu gestartet): still geladen wie bisher. Älter: nur angeboten
	 * (`alterEntwurf`). Fremd: verworfen.
	 */
	function entwurfKontext() {
		return { person: session.entwurfPerson, eventId: catalog.eventSettings.eventId, jetzt: Date.now() };
	}

	let alterEntwurf = $state<{ zeilen: CartLine[]; geaendertAm: number } | null>(null);

	function loadCartDraft(id: string): CartLine[] {
		alterEntwurf = null;
		if (!browser) return [];
		try {
			const b = entwurfBewerten(localStorage.getItem(ENTWURF_PRAEFIX + id), entwurfKontext());
			if (b.art === 'frisch') return b.zeilen;
			if (b.art === 'alt') alterEntwurf = { zeilen: b.zeilen, geaendertAm: b.geaendertAm };
			// Alt oder fremd: aus dem Speicher -- der alte steht jetzt nur noch
			// im Angebot oben; wer den Tisch ohne Entscheidung verlässt, hat ihn
			// gesehen und nicht gewollt.
			if (b.art !== 'keiner') localStorage.removeItem(ENTWURF_PRAEFIX + id);
		} catch {
			// Gesperrter Speicher -- dann eben ohne Entwurf.
		}
		return [];
	}

	function saveCartDraft(id: string, lines: CartLine[]) {
		if (!browser) return;
		try {
			if (lines.length === 0) localStorage.removeItem(ENTWURF_PRAEFIX + id);
			else localStorage.setItem(ENTWURF_PRAEFIX + id, JSON.stringify(entwurfErstellen(lines, entwurfKontext())));
		} catch {
			// Speicher voll/gesperrt — Entwurf übersteht einen Reload dann eben nicht, kein Absturz.
		}
	}

	function alterEntwurfUebernehmen() {
		if (!alterEntwurf) return;
		cart = [...alterEntwurf.zeilen, ...cart];
		alterEntwurf = null;
	}

	/**
	 * Tisch mit nicht leerem Warenkorb verlassen? Erst nachfragen (Befund
	 * Weihnachtsfeier 2026-12-19): Bisher ging der Zurück-Knopf wortlos, und
	 * der Entwurf blieb unbemerkt liegen. Fängt jeden Weg weg von diesem Tisch
	 * ab (Zurück-Knopf, Menü, Wischgeste/Zurück des Browsers) -- nur nicht das
	 * Neuladen/Schließen der Seite (`leave`): dafür ist der gespiegelte
	 * Entwurf ja da. Nicht während des geführten Rundgangs, der selbst
	 * zwischen den Seiten blättert.
	 */
	let verlassenZiel = $state<string | null>(null);
	/** Ziel, das nach dem Abschicken aus der Rückfrage angesteuert wird. */
	let zielNachSenden: string | null = null;

	beforeNavigate((nav) => {
		if (cart.length === 0 || nav.type === 'leave' || !nav.to || rundgang.aktiv) return;
		if (nav.to.route.id === nav.from?.route.id && nav.to.params?.id === tableId) return;
		nav.cancel();
		verlassenZiel = nav.to.url.pathname + nav.to.url.search;
	});

	function verlassenVerwerfen() {
		const ziel = verlassenZiel;
		verlassenZiel = null;
		cart = [];
		if (ziel) goto(ziel);
	}

	async function verlassenAbschicken() {
		zielNachSenden = verlassenZiel;
		verlassenZiel = null;
		await sendOrder();
	}

	let cart = $state<CartLine[]>([]);
	let cartOpen = $state(false);
	let editingLineId = $state<string | null>(null);

	/** Menge je Produkt-ID im Warenkorb -- für den Mengenzähler an der Kachel, hier UND in der Schnellsuche (ProduktSchnellsuche.svelte), gleiche Rechnung wie das bisherige `inCartQty` je Zeile, nur einmal für alle statt pro Kachel neu gefiltert. */
	let cartQuantities = $derived.by(() => {
		const map = new Map<string, number>();
		for (const line of cart) map.set(line.productId, (map.get(line.productId) ?? 0) + line.qty);
		return map;
	});

	// Anzeige-Reihenfolge im Warenkorb (Nutzerfeedback): nach Kategorie
	// gruppiert (dieselbe Reihenfolge wie die Kategorie-Reiter, nicht
	// alphabetisch nach Kategorienamen -- "Getränke" soll vorne stehen, nicht
	// hinter "Beilage"), innerhalb einer Kategorie alphabetisch nach Name.
	// Reine Anzeigesortierung, `cart` selbst bleibt in Einfügereihenfolge
	// (Sende-/Summenlogik ist davon unabhängig).
	let sortedCart = $derived.by(() => {
		const categoryRank = new Map(catalog.categories.map((c, i) => [c.id, i]));
		return [...cart].sort((a, b) => {
			const rankA = categoryRank.get(catalog.productById(a.productId)?.categoryId ?? '') ?? Number.MAX_SAFE_INTEGER;
			const rankB = categoryRank.get(catalog.productById(b.productId)?.categoryId ?? '') ?? Number.MAX_SAFE_INTEGER;
			if (rankA !== rankB) return rankA - rankB;
			return a.name.localeCompare(b.name, 'de');
		});
	});

	// Ein noch nicht abgeschickter Warenkorb lebt bisher nur im Komponenten-
	// Zustand — ein Reload mitten in der Zusammenstellung (Absturz, App vom
	// OS beendet, versehentliches Neuladen) würde ihn sonst wortlos verwerfen,
	// anders als ein bereits gesendeter Auftrag, den die Outbox schützt.
	// Deshalb pro Tisch in localStorage gespiegelt, geleert sobald der
	// Warenkorb leer wird (auch nach dem Senden, das cart = [] setzt).
	let cartLoadedForTable = '';
	$effect(() => {
		if (!tableId || tableId === cartLoadedForTable) return;
		cartLoadedForTable = tableId;
		cart = loadCartDraft(tableId);
	});
	$effect(() => {
		if (tableId) saveCartDraft(tableId, cart);
	});

	// Event-weiter Schalter (Verwaltung → Event, Migration 0043, hands-on
	// gemeldet 2026-08-28) statt fest verdrahtet -- siehe catalog.svelte.ts's
	// EventSettings für die volle Begründung.
	// TODO: könnte später zusätzlich aus der Rolle/Berechtigung des
	// angemeldeten Personals kommen (OrderSprinter gated das über ein eigenes
	// Recht `rightchangeprice`) -- bisher reicht der Event-weite Schalter.
	let mayChangePrice = $derived(catalog.eventSettings.priceOverrideEnabled);

	let cartCount = $derived(countUnits(cart));
	let cartTotal = $derived(sumCart(cart));

	/**
	 * Der geführte Rundgang (Migration 0051) erkennt an diesen fünf Angaben,
	 * dass die Bedienung einen Schritt selbst erledigt hat -- siehe
	 * lib/rundgang/schritte.ts. Diese Seite MELDET nur; was daraus folgt,
	 * entscheidet der Rundgang. Vier der fünf sind lokaler Zustand dieser
	 * Komponente und von außen gar nicht lesbar, deshalb überhaupt dieser Weg.
	 *
	 * `rundgangSendungen` zählt, wie oft an DIESEM Tisch abgeschickt wurde.
	 * Der Blick in die Outbox reicht dafür nicht: eine bestätigte Bestellung
	 * räumt sich dort nach zwei Sekunden selbst weg -- wer in dem Moment noch
	 * liest, hätte den Schritt "gesendet" nie erreicht.
	 */
	let rundgangSendungen = $state(0);
	$effect(() => {
		rundgang.beobachte({
			warenkorbAnzahl: cartCount,
			warenkorbOffen: cartOpen,
			statusOffen: statusExpanded,
			zahlenOffen: paymentOpen,
			sendungen: rundgangSendungen,
			offenerBetrag: openTotal
		});
	});
	$effect(() => {
		// Beim Tischwechsel wird dieselbe Komponente wiederverwendet (gleiche
		// Route, anderer Parameter) -- ohne dieses Zurücksetzen zählte eine
		// Sendung am vorigen Tisch am nächsten weiter.
		tableId;
		rundgangSendungen = 0;
	});
	// Beim Verlassen der Tischseite gilt nichts davon mehr.
	onDestroy(() => rundgang.beobachtungEnde());
	let editingLine = $derived(cart.find((l) => l.lineId === editingLineId));

	// Kurzes, rein visuelles Feedback "das ist im Warenkorb gelandet" — bei
	// Tippgeschwindigkeit im Trubel sonst leicht zu übersehen, dass ein Tipp
	// überhaupt angekommen ist. `prefers-reduced-motion` ist bereits global
	// in tokens.css abgedeckt (Animationen dort komplett deaktiviert).
	let cartPulse = $state(false);
	function triggerCartPulse() {
		cartPulse = false;
		requestAnimationFrame(() => (cartPulse = true));
	}

	/**
	 * Welches zusammenstellbare Getränk gerade konfiguriert wird (Migration
	 * 0037) -- `null`, solange das Sheet zu ist.
	 */
	let mixFuer = $state<Product | null>(null);
	/** Warenkorbzeile, deren Zusammenstellung gerade geändert wird. */
	let mixZeile = $state<CartLine | null>(null);
	let mixUmfang = $state<'one' | 'all'>('all');
	let mixZeileProdukt = $derived(mixZeile ? catalog.products.find((p) => p.id === mixZeile!.productId) ?? null : null);

	function zutatenUebernehmen(
		components: { ingredientId: string; name: string; qty: number }[],
		note: string
	) {
		if (!mixZeile) return;
		cart = setMix(cart, mixZeile.lineId, components, note, mixUmfang);
		mixZeile = null;
	}

	function addToCart(product: Product) {
		if (!product.available) return;
		// Zusammenstellbares Getränk: erst fragen, was hinein soll. Ein
		// direktes Hinzufügen wäre hier falsch -- der Ausschank bekäme einen
		// Cocktail ohne Angabe, woraus er besteht.
		if (product.isMixable) {
			mixFuer = product;
			return;
		}
		cart = addUnit(cart, product);
		triggerCartPulse();
	}

	/**
	 * Minus an der Kachel mit kurzem Rückgängig-Hinweis oben (Mockup "Bedienung
	 * – Minus mit Rückgängig", 2026-12-16): Das Minus erscheint erst nach dem
	 * ersten Antippen, oft genau unter dem Daumen -- ein zweiter schneller Tipp
	 * zieht dann ab statt hinzuzufügen. Der Hinweis macht das sichtbar und mit
	 * einem Tipp ungeschehen; nach zwei Sekunden verschwindet er von selbst.
	 */
	let wenigerHinweis = $state<{ product: Product; zutaten: string; vorher: CartLine[]; nachher: CartLine[] } | null>(null);
	let wenigerTimer: ReturnType<typeof setTimeout> | undefined;

	function einsWeniger(product: Product) {
		const vorher = cart;
		cart = removeUnit(cart, product.id);
		// Bei verschieden zusammengestellten Einheiten sagen, WELCHE weg ist.
		const getroffen = vorher.find((l) => {
			const jetzt = cart.find((n) => n.lineId === l.lineId);
			return !jetzt || jetzt.qty < l.qty;
		});
		const zutaten = getroffen?.components?.length
			? getroffen.components.map((c) => (c.qty > 1 ? c.qty + '× ' + c.name : c.name)).join(', ')
			: '';
		wenigerHinweis = { product, zutaten, vorher, nachher: cart };
		clearTimeout(wenigerTimer);
		wenigerTimer = setTimeout(() => (wenigerHinweis = null), 2000);
	}

	function wenigerRueckgaengig() {
		const h = wenigerHinweis;
		if (!h) return;
		// Unverändert seitdem: genau den alten Stand zurück (auch ein
		// Sonderwunsch bleibt erhalten). Sonst eine schlichte Einheit dazu.
		cart = cart === h.nachher ? h.vorher : addUnit(cart, h.product);
		wenigerHinweis = null;
		clearTimeout(wenigerTimer);
	}

	$effect(() => () => clearTimeout(wenigerTimer));

	function mixUebernehmen(
		components: { ingredientId: string; name: string; qty: number }[],
		note: string
	) {
		if (!mixFuer) return;
		cart = addMixedUnit(cart, mixFuer, components, note);
		mixFuer = null;
		triggerCartPulse();
	}

	function applyChanges(changes: LineChanges, scope: 'one' | 'all') {
		if (!editingLineId) return;
		cart = applyLineChanges(cart, editingLineId, changes, scope);
	}

	// Schließt sofort, statt auf das Ergebnis zu warten: `createOrder` löst
	// schon nach dem lokalen IndexedDB-Schreiben auf (Outbox-Prinzip, Ebene 1),
	// nicht erst nach der Server-Antwort — ein Warten im Warenkorb-Dialog, bis
	// "bestätigt"/"ausverkauft" feststeht, würde die Bedienung genau an der
	// Stelle aufhalten, die die Outbox eigentlich nicht-blockierend halten
	// soll. Der Sendestatus (wird gesendet → bestätigt/ausverkauft) läuft
	// stattdessen unaufdringlich im Hintergrund in "Gerade abgeschickt" weiter,
	// sichtbar sobald der Warenkorb zu ist.
	/**
	 * Läuft gerade ein Absenden? Verhindert, dass ein zweiter Tipp dieselbe
	 * Bestellung ein zweites Mal aufgibt (hands-on gemeldet mit Screenshot,
	 * 2026-08-27: "wenn ich offline die bestellung absende wird diese nun
	 * mehrfach als wird gesendet angezeigt" -- zwei identische Blöcke in
	 * "Gerade abgeschickt").
	 *
	 * Der bisherige Wächter `cart.length === 0` reichte dafür NICHT: `cart`
	 * wird erst nach dem `await outbox.createOrder(...)` geleert, und dieses
	 * await schreibt nach IndexedDB -- eine Lücke von einigen Millisekunden,
	 * in der der Warenkorb noch gefüllt und der Knopf noch aktiv ist. Ein
	 * Doppeltipp (auf einem Handy im Trubel eher Regel als Ausnahme, erst
	 * recht wenn das Gerät kurz nicht reagiert) legte in dieser Lücke eine
	 * zweite, identische Bestellung an. Nachgestellt und bestätigt: zwei
	 * Klicks ohne Wartezeit dazwischen -> zwei Einträge in der Outbox.
	 *
	 * Nur offline fällt das auf (die Einträge bleiben als "wird gesendet"
	 * stehen) -- online wären es zwei echte, gebuchte Bestellungen, und der
	 * Gast zahlte doppelt. Die Idempotenz der Outbox greift hier NICHT: Sie
	 * schützt davor, dass DIESELBE Bestellung doppelt gebucht wird, aber hier
	 * entstehen zwei Bestellungen mit je eigener, frisch erzeugter ID.
	 *
	 * Bewusst ein synchron VOR dem ersten `await` gesetztes Flag statt einer
	 * Entschärfung über `cart`: JavaScript ist einsträngig, damit ist die
	 * Lücke wirklich zu -- der zweite Klick-Handler läuft garantiert erst,
	 * nachdem der erste `sending = true` gesetzt hat.
	 */
	let sending = $state(false);

	async function sendOrder() {
		if (sending || !table || cart.length === 0) return;
		sending = true;
		try {
			await sendOrderInner();
		} finally {
			sending = false;
		}
	}

	async function sendOrderInner() {
		if (!table) return;
		const lines = cart.map((l) => ({
			lineId: newId(),
			productId: l.productId,
			name: l.name,
			price: unitPrice(l),
			qty: l.qty,
			note: l.note,
			// Zusammenstellung eines gemischten Getränks (Migration 0037) --
			// fehlt bei jedem normalen Produkt.
			...(l.components ? { components: l.components } : {})
		}));
		await outbox.createOrder(table.id, `${table.roomLabel} - ${table.displayName}`, lines, session.currentUser);
		// Für den geführten Rundgang -- siehe `rundgangSendungen` oben.
		rundgangSendungen += 1;
		cart = [];
		cartOpen = false;
		// Die "Gerade abgeschickt"-Bestätigung sitzt zwar absichtlich weit oben
		// im Dokument (s. Kommentar bei `.orders` unten), das allein reicht
		// aber nicht: War die Bedienung beim Senden weiter unten in einer
		// langen Artikelliste gescrollt (durch die vielen Artikel inzwischen
		// eher die Regel als die Ausnahme), bleibt sie dort stehen -- die
		// Bestätigung landet trotzdem außerhalb des Bildschirms (Regression
		// gefunden 2026-08-26 beim erneuten Verifizieren des ursprünglich
		// 2026-08-13 gemeldeten Falls, jetzt mit e2e-Test abgesichert statt
		// nur durch die DOM-Reihenfolge anzunehmen).
		// Kein `behavior: 'smooth'` -- die Bestätigung muss SOFORT vollständig
		// im Bild stehen, nicht erst nach einer noch laufenden Scroll-Animation
		// (genau darauf lief der e2e-Test zuerst noch auf, gemessen).
		window.scrollTo(0, 0);
		// Sofortabrechnung (Ebene 1, seit Ebene 11 eine globale Event-Einstellung
		// statt eines Tisch-Flags): derselbe Zahldialog, den es sonst nur manuell
		// aus der Statusansicht gibt, poppt hier automatisch auf, bevor die
		// Bedienung zum nächsten Tisch/Stand weiterzieht.
		if (catalog.eventSettings.sofortabrechnungEnabled) {
			zahlungNachSenden = true;
			paymentOpen = true;
		} else if (zielNachSenden) {
			const ziel = zielNachSenden;
			zielNachSenden = null;
			if (table) nachAbschluss.melden('gesendet', `${table.roomLabel} · ${table.displayName}`);
			goto(ziel);
		} else {
			zurueckZurTischliste('gesendet');
		}
	}

	let tableOrders = $derived(outbox.orders.filter((o) => o.tableId === tableId));

	/**
	 * "Ersatz wählen" auch in "Gerade abgeschickt", nicht nur im aufpoppenden
	 * Alert (hands-on überdacht, 2026-08-16: "das dialogfeld beim
	 * ausverkauften artikel ist noch sehr komisch ... generell überdenke ...
	 * wie kann das problem anwenderfreundlich behoben werden").
	 *
	 * Gemessen statt geraten: Ein Nachstellen des Ausverkauft-Falls zeigte
	 * keinen Navigationsfehler (derselbe Weg blieb offen). Gefunden wurde
	 * stattdessen eine echte Unstimmigkeit -- der Alert bot "Ersatz wählen"
	 * UND "Entfernen", die Karte hier nur "Entfernen". Wählte jemand im Alert
	 * "Später entscheiden", landete er auf einer Seite, die nur noch den
	 * Entfernen-Weg zeigte -- der Ersatz-Weg schien verschwunden, obwohl er
	 * es nicht war. Jetzt bietet diese Karte dieselben zwei Wege wie der
	 * Alert, wo auch immer die Bedienung gerade hinschaut.
	 */
	let ersatzFuer = $state<{ orderId: string; line: OrderLine } | null>(null);
	let ersatzBusy = $state(false);
	let ersatzHinweis = $state<string | null>(null);

	async function waehleErsatz(product: Product) {
		if (!ersatzFuer) return;
		ersatzBusy = true;
		ersatzHinweis = null;
		const ergebnis = await bucheErsatz(ersatzFuer.orderId, ersatzFuer.line, product);
		ersatzBusy = false;
		if (ergebnis.ok) {
			ersatzFuer = null;
			return;
		}
		ersatzHinweis =
			ergebnis.grund === 'ausverkauft'
				? t('tisch.ebenfallsAusverkauft', { name: ergebnis.produktName })
				: friendlyError(ergebnis.fehler, t('ausverkauft.ersatzFehler'));
	}

	// Schlüssel statt fertiger Texte -- übersetzt wird erst beim Anzeigen,
	// damit ein Sprachwechsel auch hier sofort greift.
	const stateLabel: Record<OutboxState, TextSchluessel> = {
		entwurf: 'versand.entwurf',
		wartend: 'versand.wirdGesendet',
		uebertragen: 'versand.wirdGesendet',
		bestaetigt: 'versand.bestaetigt',
		abgelehnt: 'versand.abgelehnt',
		fehlgeschlagen: 'versand.fehlgeschlagen',
		// Anmeldung abgelaufen -- kein Fehler der Bestellung, sondern eine
		// Aufforderung. Deshalb "wartet auf Anmeldung" statt "fehlgeschlagen".
		auth_erforderlich: 'versand.wartetAufAnmeldung'
	};

	const stateVariant: Record<OutboxState, 'ok' | 'warn' | 'crit'> = {
		entwurf: 'warn',
		wartend: 'warn',
		uebertragen: 'warn',
		bestaetigt: 'ok',
		abgelehnt: 'crit',
		fehlgeschlagen: 'crit',
		auth_erforderlich: 'crit'
	};
</script>

{#if !table}
	<p class="missing">{t('tisch.nichtGefunden')} <a href="/tables">{t('tisch.zurueckZuTischen')}</a></p>
{:else}
	<!-- Sticky: Kopf (wer/wo) bleibt beim Scrollen durch Bestellungen/Gerichte
	     stehen (hands-on gewünscht, 2026-08-19). Die "Gerade abgeschickt"-Zeile
	     bleibt bewusst AUSSERHALB dieses Kopfs und damit im scrollenden Bereich
	     -- sie steht ohnehin schon direkt darunter (siehe deren eigener
	     Kommentar, 2026-08-13), ein zusätzlicher fester Block würde bei
	     mehreren offenen Bestellungen unnötig viel Bildschirmfläche dauerhaft
	     belegen. -->
	<div class="page-shell">
	<div class="sticky-head">
		<header class="topbar">
		<!-- Menü-Icon + Verbindungsnotch direkt in der Topbar statt fest
		     schwebend darüber (hands-on gewünscht, 2026-08-25: "bei der
		     bestellungsansicht soll das hamburgermenü/online anzeiger in die
		     topbar rein um platz zu sparen") -- der frühere
		     Nachrichten-Knopf entfällt, "Nachrichten" steht im selben Menü
		     dahinter. -->
		<AppMenuButton />
		<!-- Eigenes SVG statt des Unicode-Zeichens ↩ (hands-on gemeldet,
		     2026-08-29: "der zurück button bei der Gerichtauswahl um zu den
		     tischen zurück zu kommen ist hässlich am iphone") -- derselbe
		     Grund wie schon beim Storno-Marker im Bottom-Nav: Unicode-Pfeile
		     hängen vom Gerätefont ab und sehen je nach Plattform grob oder
		     verzerrt aus. Ein Chevron rendert überall gleich und erbt
		     `currentColor`. Optik wie die übrigen Kopf-Knöpfe (eigener Rahmen),
		     nur zurückhaltend eingefärbt. Größe seit 2026-09-06 EINHEITLICH mit
		     allen anderen Kopf-Knöpfen (siehe `.icon-toggle`/`.back` unten) --
		     ein erster Versuch machte NUR Zurück+Umschalter kleiner ("gemischt"
		     44px/56px), das sah dann unterschiedlich groß aus (hands-on
		     gemeldet, per Screenshot: "jetzt sind die symbole unterschiedlich
		     groß"). Rechnerisch ohne mindestens EINE Konzession an die App-
		     übliche Größe (--tap-min, 56px) passen sechs Knöpfe auf keinem
		     heute gängigen Telefon-Bildschirm nebeneinander -- jetzt gilt sie
		     für ALLE sechs gleichermaßen (44px, weiterhin über der von Apple/
		     Google empfohlenen Mindestgröße), dafür kleinere, aber dicker
		     gezeichnete Icons (stroke-width 2.5 statt 2) statt schwach
		     wirkender kleiner Symbole. -->
		<button class="back" onclick={() => goto('/tables')} aria-label={t('tisch.zurueckZuTischen')}>
			<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M15 5 8 12l7 7" />
			</svg>
		</button>
		<!-- Reines Icon statt Icon+"Status"-Text (hands-on gemeldet, 2026-09-06,
		     per Screenshot: "Mit der Menüleiste gibt es immer wieder Probleme
		     mit dem Platz" -- der Warenkorb-Knopf lief bei sechs Knöpfen
		     gleichzeitig komplett aus dem Bildschirm). Die Bedeutung steckt
		     weiterhin vollständig im `aria-label`, für Screenreader und
		     e2e-Tests unverändert erreichbar -- nur sichtbar macht sie ab jetzt
		     allein das Icon (Klemmbrett = Status öffnen, × = schließen), wie es
		     Suche/Warenkorb daneben schon immer taten. -->
		<button
			class="icon-toggle status-toggle"
			data-rundgang="status-knopf"
			class:active={statusExpanded}
			onclick={() => (statusExpanded = !statusExpanded)}
			aria-expanded={statusExpanded}
			aria-label={statusExpanded ? t('tisch.statusSchliessen') : t('tisch.statusOeffnen')}
		>
			{#if statusExpanded}
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
					<path d="M6 6l12 12M18 6L6 18" />
				</svg>
			{:else}
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
					<rect x="5" y="4" width="14" height="17" rx="2" />
					<path d="M9 3h6a1 1 0 0 1 1 1v1H8V4a1 1 0 0 1 1-1Z" />
					<path d="M9 12l2 2 4-4" />
				</svg>
				{#if openCount > 0}
					<span class="badge">{openCount}</span>
				{/if}
			{/if}
			<!-- Tischübergreifender Warnpunkt, früher vier einzelne Marker am
			     "Bestellungen"-Bottom-Nav-Knopf (siehe waitingCount usw. oben) --
			     jetzt hier, seit das Bottom-Nav wegfiel. EIN Punkt statt vier
			     Marker (hands-on korrigiert, per Screenshot: vier Marker liefen
			     in die Beschriftung dieses schmalen, zweizeiligen Knopfes
			     hinein) -- die genaue Aufschlüsselung steht gleich einen Tap
			     weiter in "Alle Bestellungen ansehen". -->
			{#if warnFarbe}
				<span class="status-dot {warnFarbe}" title={warnText} aria-hidden="true"></span>
			{/if}
		</button>
		{#if openTotal > 0}
			<!-- Schnellzugriff, sobald an diesem Tisch etwas offen ist (hands-on
			     gemeldet, 2026-08-07: erst nur für Sofortabrechnung gedacht,
			     "wenn im Modus Sofortabrechnung noch ein Posten offen ist, dann
			     soll zwischen dem Status und dem Warenkorb-Icon ein
			     'Rechnungs'-Icon erscheinen", direkt im Anschluss auf alle
			     Tische ausgeweitet: "im Status selbst brauche ich den
			     'Bezahldialog öffnen'-Button dann nicht mehr" -- der eine
			     Header-Button ist jetzt der einzige Weg zum Zahldialog, der
			     frühere Button in der Statusansicht selbst wurde entfernt
			     (siehe unten). Nur sichtbar, wenn es überhaupt etwas zu
			     kassieren gibt. -->
			<!-- Reines Icon statt Icon+"Bezahlen"-Text, gleicher Grund/derselbe
			     Fund wie am Status-Knopf oben. Der Betrag steht seit 2026-09-07
			     wieder als Blase HIER (hands-on gewünscht: "der offene betrag
			     soll auch wieder beim warenkorb mit ran") -- zwischenzeitlich
			     war er nur in der Tischzeile darunter, weil die Blase in die
			     Anzahl-Blase des Status-Knopfes hineinlief. Gelöst ist das
			     jetzt über die Größenverhältnisse statt übers Weglassen (siehe
			     `.badge`/`.icon-toggle svg` unten): kleinere Blasen, die in
			     ihren Knopf passen, statt aus ihm herauszuwachsen. In der
			     Tischzeile bleibt der Betrag zusätzlich stehen -- dort
			     ausgeschrieben und gut lesbar, hier als Marke auf einen Blick
			     direkt am Knopf, der ihn kassiert. -->
			<button
				class="icon-toggle quick-pay"
				data-rundgang="bezahlen-knopf"
				onclick={() => (paymentOpen = true)}
				aria-label={t('tisch.bezahlenBetrag', { betrag: betrag(openTotal) })}
				title={t('tische.nochOffen', { betrag: betrag(openTotal) })}
			>
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
					<path d="M6 2h12v18l-2.5-1.5L13 20l-2-1.5L9 20l-2.5-1.5L6 20V2Z" />
					<path d="M9 7h6M9 10.5h6M9 14h4" />
				</svg>
				<span class="badge">{betrag(openTotal)}</span>
			</button>
		{/if}
		<!-- Kompakter Umschalter statt der vorherigen eigenen Zeile (hands-on
		     gemeldet, per Screenshot: "der Umschalter oben als toggle Button in
		     den Header?" -- die eigene Zeile kostete auf einem iPhone zu viel
		     Höhe, gerade weil die Tastatur darunter ohnehin schon viel Platz
		     braucht). Persönliche Einstellung inkl. Auto-Vorgabe der
		     Verwaltung, siehe produktModus/produktModusSetzen() oben. Icon statt
		     Icon+Text wie beim Warenkorb daneben -- die Topbar ist auf schmalen
		     Geräten bereits knapp (siehe Kommentar beim Status-Knopf oben). -->
		<button
			class="icon-toggle"
			class:active={produktModus === 'suche'}
			onclick={() => produktModusSetzen(produktModus === 'suche' ? 'kacheln' : 'suche')}
			aria-pressed={produktModus === 'suche'}
			aria-label={produktModus === 'suche' ? t('tisch.kachelnAnzeigen') : t('tisch.sucheAnzeigen')}
		>
			<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<circle cx="11" cy="11" r="7" />
				<line x1="21" y1="21" x2="16.65" y2="16.65" />
			</svg>
		</button>
		<!-- Icon wechselt bei geöffnetem Warenkorb zu ×, gleiches Muster wie
		     der Status-Knopf daneben (statusExpanded oben) -- hands-on
		     gewünscht, 2026-09-03: "wenn der warenkorb geöffnet wird, dann
		     soll das icon sich auch anpassen". Badge verschwindet dabei
		     ebenfalls (wie beim Status-Knopf): einmal geöffnet braucht es die
		     Mengen-Erinnerung nicht mehr, der Warenkorb selbst zeigt sie. -->
		<button
			class="icon-toggle"
			data-rundgang="warenkorb-knopf"
			class:active={cartOpen}
			class:pulse={cartPulse}
			onclick={() => (cartOpen = !cartOpen)}
			onanimationend={() => (cartPulse = false)}
			aria-expanded={cartOpen}
			aria-label={cartOpen ? t('tisch.warenkorbSchliessen') : t('tisch.warenkorb')}
		>
			{#if cartOpen}
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
					<path d="M6 6l12 12M18 6L6 18" />
				</svg>
			{:else}
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
					<circle cx="9" cy="20" r="1.4" fill="currentColor" stroke="none" />
					<circle cx="18" cy="20" r="1.4" fill="currentColor" stroke="none" />
					<path d="M2 3h2l2.4 12.2a2 2 0 0 0 2 1.6h8.2a2 2 0 0 0 2-1.6L21 7H6" />
				</svg>
				{#if cartCount > 0}
					<span class="badge">{cartCount}</span>
				{/if}
			{/if}
		</button>
	</header>

	<!-- Eigene Zeile unter den Knöpfen (hands-on gemeldet, 2026-08-13, per
	     Screenshot: "Der Tischname geht nun ganz unter. ggfs diesen in eine
	     zweite Zeile packen"). In derselben Zeile wie die Knöpfe blieb auf
	     einem Handy zuletzt "F… T." übrig -- also genau die Information, die
	     sagt, wo man gerade bestellt. Raum und Tisch nebeneinander statt
	     untereinander: eine Zeile kostet kaum Höhe, und die volle Breite
	     reicht für beides. -->
	<h1 class="table-line">
		<span class="room">{table.roomLabel}</span>
		<span class="table-name">{tischName(table.displayName)}</span>
		<!-- Offener Betrag, seit 2026-09-07 hier statt als Blase am Bezahlen-
		     Knopf (siehe dessen Kommentar oben). Diese Zeile war rechts zu gut
		     der Hälfte leer, während oben die Blasen kollidierten -- hands-on
		     gemeldet, per Screenshot: "die bildschirmbreite wird noch ungünstig
		     genutzt. die blasen mit den beträgen und zahlen sind nun
		     überlappend". Bewusst der ausgeschriebene Betrag: auf der
		     Tischliste wurde er 2026-08-13 aus Platzgründen auf ein bloßes
		     Zeichen gekürzt, ausdrücklich mit der Begründung "wie viel, steht
		     im Tisch selbst" -- also genau hier. -->
		{#if openTotal > 0}
			<span class="open-total">{t('tisch.offen', { betrag: betrag(openTotal) })}</span>
		{/if}
	</h1>

	<!-- Mit hoch in den festen Kopf gezogen statt im scrollenden Bereich
	     (hands-on gewünscht, 2026-08-29: "wäre es nicht besser wenn in der
	     bestellansicht nur die bereiche gescrollt werden, die auch eine
	     liste sind? [...] habe das unter anderem bei den produkten [...]
	     gesehen"). Weiterhin nur sichtbar, wenn nicht gerade der Status
	     offen ist -- dort ersetzt `TableOrderStatus` die Kategorie-Auswahl
	     komplett, siehe unten. -->
	{#if !statusExpanded && produktModus === 'kacheln'}
		<CategoryTabs
			tabs={categoryTabs}
			activeId={activeCategory}
			onSelect={(id) => (activeCategory = id)}
		/>
	{/if}
	</div>

	<div class="scroll-region scroll-shadows">

	{#if alterEntwurf}
		<!-- Angefangener Warenkorb von früher (Befund Weihnachtsfeier
		     2026-12-19): nicht mehr still geladen, sondern angeboten. -->
		<div class="alter-entwurf" role="status" data-testid="alter-entwurf">
			<p>
				{t('tisch.alterEntwurf', {
					uhrzeit: uhrzeit(alterEntwurf.geaendertAm),
					anzahl: countUnits(alterEntwurf.zeilen)
				})}
			</p>
			<div class="alter-entwurf-knoepfe">
				<button onclick={() => (alterEntwurf = null)}>{t('tisch.alterEntwurfVerwerfen')}</button>
				<button class="primaer" onclick={alterEntwurfUebernehmen}>{t('tisch.alterEntwurfUebernehmen')}</button>
			</div>
		</div>
	{/if}

	<!-- Direkt unter dem Tischnamen statt unter der langen Artikelliste
	     (hands-on gemeldet, 2026-08-13: "das gerade abgeschickt feld
	     verschwindet und es muss gescrollt werden, bis man es ganz sieht").
	     Nach dem Senden schließt sich der Warenkorb, und die Bestätigung stand
	     unterhalb des Bildschirmrands -- ausgerechnet in dem Moment, in dem die
	     Bedienung wissen will, ob es geklappt hat. Bestätigte Bestellungen
	     räumt die Outbox nach kurzer Zeit selbst weg; was hier stehen bleibt,
	     wartet noch oder braucht eine Entscheidung (ausverkauft). -->
	{#if tableOrders.length > 0}
		<!-- `data-rundgang`: Ziel des Rundgang-Schritts "Unterwegs" (Migration
		     0051) -- solange der Kasten steht. Er räumt sich kurz nach der
		     Bestätigung selbst weg, dann zeigt der Rundgang stattdessen sein
		     festes Beispiel. -->
		<section class="orders" data-rundgang="gerade-abgeschickt">
			<h2>{t('tisch.geradeAbgeschickt')}</h2>
			{#each tableOrders as order (order.id)}
				<div class="order">
					<div class="order-head">
						<StatusChip variant={stateVariant[order.state]} label={t(stateLabel[order.state])} />
						{#if order.state === 'abgelehnt'}
							<button class="dismiss" onclick={() => outbox.dismiss(order.id)}>{t('allgemein.entfernen')}</button>
						{:else if order.state === 'fehlgeschlagen'}
							<span class="sold-out-actions">
								<button class="ersatz-inline" onclick={() => outbox.retryFailed(order.id)}>{t('allgemein.erneutVersuchen')}</button>
								<button class="dismiss" onclick={() => outbox.dismiss(order.id)}>{t('tisch.verwerfen')}</button>
							</span>
						{:else if order.state === 'auth_erforderlich'}
							<!-- Statt nur "wartet auf Anmeldung" ohne Ausweg (2026-12-03): Die
							     Bestellung bleibt in der Outbox und geht nach dem Anmelden von
							     selbst raus (retryAuthRequired). -->
							<button class="ersatz-inline" onclick={() => goto('/')}>{t('versand.jetztAnmelden')}</button>
						{/if}
					</div>
					{#if order.state === 'fehlgeschlagen' && order.lastError}
						<p class="order-error">{order.lastError}</p>
					{/if}
					{#each order.lines as line (line.lineId)}
						<div class="order-line">
							<span>
								{line.qty}× {line.name}
								{#if line.note}
									<span class="note">{line.note}</span>
								{/if}
							</span>
							{#if line.result === 'ausverkauft'}
								<span class="sold-out-actions">
									<StatusChip variant="crit" label={t('produkt.ausverkauft')} />
									<button
										class="ersatz-inline"
										disabled={ersatzBusy}
										onclick={() => ((ersatzFuer = { orderId: order.id, line }), (ersatzHinweis = null))}
									>
										{t('ausverkauft.ersatzWaehlen')}
									</button>
								</span>
							{/if}
						</div>
					{/each}
					{#if ersatzHinweis && ersatzFuer?.orderId === order.id}
						<p class="ersatz-hinweis">{ersatzHinweis}</p>
					{/if}
				</div>
			{/each}
		</section>
	{/if}

	{#if statusExpanded}
		<section class="status-view">
			{#if statusError}
				<p class="error">{statusError}</p>
			{/if}
			<!-- Der frühere "Bezahldialog öffnen"-Button hier wurde entfernt
			     (hands-on gemeldet, 2026-08-07: "im Status selbst brauche ich
			     den 'Bezahldialog öffnen'-Button dann nicht mehr") -- seit der
			     Header-Schnellzugriff (`.quick-pay`, sichtbar sobald etwas
			     offen ist) denselben Dialog abdeckt, war dieser zweite Weg
			     dorthin redundant. -->
			<!-- Sofortabrechnung ist seit Ebene 11 eine globale Event-Einstellung
			     (Verwaltung → Event) statt eines Tisch-Umschalters hier -- siehe
			     catalog.eventSettings/sendOrder() oben. -->
			<TableOrderStatus orders={serverOrders} onCancel={cancelOrderLine} onEdit={editOrderLine} {mayChangePrice} />
			<!-- Weg zum tischübergreifenden Verlauf (Migration/hands-on
			     gewünscht 2026-09-02: "wäre es denkbar, bestellungen mit dem
			     status button zu kombinieren?") -- diese Ansicht hier bleibt
			     bewusst auf DIESEN Tisch beschränkt (schnell, kein
			     Seitenwechsel), der lokale Outbox-Abschnitt/Ersatz-Fluss/die
			     Rückgaben-Liste über die ganze Schicht bleiben in
			     `/my-orders`. Vorgefiltert auf diesen Tisch übergeben, statt
			     dort erneut auszuwählen. -->
			<a class="alle-bestellungen" data-rundgang="alle-bestellungen" href="/my-orders?tisch={table.id}">{t('tisch.alleBestellungen')}</a>
		</section>
	{:else}
		<div
			class="list"
			class:suche-modus={produktModus === 'suche'}
			use:swipeTabs={{
				tabs: categoryTabs,
				activeId: activeCategory,
				onSelect: (id) => (activeCategory = id)
			}}
		>
			{#if produktModus === 'suche'}
				<!-- Buchstaben-Schnellsuche statt Kategorie-Kacheln (Migration 0045)
				     -- ALLE Produkte, nicht nur die der aktiven Kategorie: der ganze
				     Sinn der Suche ist, die Kategorie-Navigation zu überspringen. -->
				<!-- `data-rundgang`: Ziel des Rundgang-Schritts "Artikel aufnehmen"
				     (Migration 0051) in diesem Modus -- im Kachel-Modus trägt es
				     die erste Kachel, siehe unten. -->
				<div class="suche-rahmen" data-rundgang="produktliste">
					<ProduktSchnellsuche products={catalog.products} onSelect={addToCart} {cartQuantities} />
				</div>
			{:else}
				{#each visibleProducts as product, i (product.id)}
					{@const inCartQty = cartQuantities.get(product.id) ?? 0}
					{@const prepText = formatPrepMinutes(preferredWaitSeconds(product.estimatedWaitSeconds, product.avgPrepSeconds))}
					<!-- Der ganze Zeilenbereich ist jetzt EIN Tap-Ziel (hands-on gemeldet,
					     2026-08-07: "das Antippen zum Hinzufügen zum Warenkorb soll auf
					     der gesamten Elementbreite funktionieren") -- vorher lag der
					     Button nur um Titel/Untertitel, ein Tap auf Preis oder
					     Mengen-Badge (eigene Geschwister-Elemente daneben) tat nichts.
					     Anders als bei der Tischliste (`tables/+page.svelte`) gibt es
					     hier keine zweite, unabhängige Aktion in derselben Zeile, die ein
					     verschachteltes Button-Problem verhindern würde -- die ganze
					     Zeile darf also selbst der Button sein. -->
					<!-- aria-label explizit gesetzt: der Button umschließt jetzt auch
					     Preis/Mengen-Badge, ohne eigenen Namen würde deren Text (z. B.
					     "3,50 €") in den automatisch berechneten Accessible Name
					     hineinlaufen und exakte Namenssuchen ("Radler 0,5l", exact:
					     true) in bestehenden e2e-Specs brechen -- derselbe Name wie
					     vorher rein aus Titel+Untertitel. -->
					<!-- `data-rundgang` nur an der ERSTEN Kachel (Migration 0051),
					     gleicher Grund wie bei der Tischzeile: Der Rundgang zeigt
					     eine Kachel, nicht die halbe Speisekarte -- und seine
					     Sprechblase liegt dann nicht auf dem, was sie anzutippen
					     auffordert. -->
					<!-- Hülle für Kachel + Minus-Knopf (Daumenzone, hands-on gewünscht
					     2026-12-03: "mach mit den kacheln weiter"): Menge direkt an der
					     Kachel korrigieren, ohne erst den Bon zu öffnen. Zwei Knöpfe
					     nebeneinander statt verschachtelt -- ein Knopf im Knopf ist
					     ungültiges HTML. -->
					<div class="product-zeile" class:im-bon={inCartQty > 0}>
					<button
						class="product-row"
						data-rundgang={i === 0 ? 'produktliste' : undefined}
						disabled={!product.available}
						aria-label={!product.available
							? `${product.name} ${t('produkt.aus')}`
							: isLowStock(product)
								? `${product.name} ${t('produkt.nurNoch', { anzahl: product.stock ?? 0 })}`
								: product.name}
						onclick={() => addToCart(product)}
					>
						<span class="product-main">
							<span class="title">{product.name}</span>
							{#if !product.available}
								<span class="subtitle">{t('produkt.aus')}</span>
							{:else if isLowStock(product)}
								<span class="subtitle low-stock">{t('produkt.nurNoch', { anzahl: product.stock ?? 0 })}</span>
							{/if}
							<!-- Optional, Default aus (hands-on vorgemerkt, 2026-08-16: "die
							     geschätzten wartezeiten optional direkt an den artikel mit
							     ran") -- wer danach gefragt wird, wird es VOR dem Bestellen
							     gefragt, nicht erst danach. Nicht Teil des aria-label oben
							     (bewusst knapp gehalten, siehe dortiger Kommentar) -- rein
							     visuelle Zusatzinfo. -->
							{#if catalog.eventSettings.showPrepTimeOnMenu && product.available && prepText}
								<span class="subtitle prep-time">{prepText}</span>
							{/if}
						</span>
						{#if inCartQty > 0}
							<span class="qty-badge">{inCartQty}</span>
						{/if}
						<span class="price">{betrag(product.price)}</span>
					</button>
					{#if inCartQty > 0}
						<button
							class="eins-weniger"
							onclick={() => einsWeniger(product)}
							aria-label={t('tisch.einsWeniger', { name: product.name })}
						>
							<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true">
								<path d="M6 12h12" />
							</svg>
						</button>
					{/if}
					</div>
				{/each}
			{/if}
		</div>
	{/if}

	</div>

	{#if wenigerHinweis}
		<!-- Rot hinterlegt: Abziehen soll auffallen, gerade wenn es ein Versehen war. -->
		<div class="weniger-hinweis" role="status">
			<span class="weniger-text">{t('tisch.wenigerHinweis', { name: wenigerHinweis.zutaten ? `${wenigerHinweis.product.name} (${wenigerHinweis.zutaten})` : wenigerHinweis.product.name })}</span>
			<button class="weniger-rueckgaengig" onclick={wenigerRueckgaengig}>{t('tisch.rueckgaengig')}</button>
		</div>
	{/if}

	<!-- Daumenzone, erster kleiner Schritt (hands-on gewünscht, 2026-12-03,
	     nach dem Prototyp "Bedienung neu": "auf eigenem branch klein
	     anfangen"). Der Weg zum Senden liegt unten, wo der Daumen ist, statt
	     oben rechts am Warenkorb-Icon. Bewusst KEIN direktes "Senden" hier:
	     die Leiste öffnet den Bon zur Kontrolle, gesendet wird erst dort
	     (Rückmeldung zum Prototyp: "keine kontrolle vor dem senden ... das
	     ist schlecht"). Nur sichtbar, solange etwas im Warenkorb liegt. -->
	{#if cartCount > 0}
		<div class="daumenleiste">
			<button class="bon-pruefen" onclick={() => (cartOpen = true)} aria-haspopup="dialog">
				<span class="bon-pruefen-text">
					<strong>{t('tisch.bonPruefen')}</strong>
					<span>{t('tisch.bonPruefenZusammenfassung', { anzahl: cartCount, betrag: betrag(cartTotal) })}</span>
				</span>
				<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M6 15l6-6 6 6" />
				</svg>
			</button>
		</div>
	{/if}
	</div>

	<!-- Ab hier bewusst AUSSERHALB der Scroll-Box: Sheets und Dialoge sollen
	     den ganzen Bildschirm überlagern, nicht innerhalb der Liste liegen. -->
	{#if editingLine}
		<LineEditor
			line={editingLine}
			{mayChangePrice}
			onApply={applyChanges}
			onRemove={() => {
				cart = removeLine(cart, editingLine.lineId);
				editingLineId = null;
			}}
			onZutaten={(umfang) => {
				mixZeile = editingLine;
				mixUmfang = umfang;
				editingLineId = null;
			}}
			onClose={() => (editingLineId = null)}
		/>
	{/if}

	{#if mixZeile && mixZeileProdukt}
		<MixSheet
			product={mixZeileProdukt}
			vorbelegung={{ components: mixZeile.components ?? [], note: mixZeile.note }}
			onConfirm={zutatenUebernehmen}
			onClose={() => (mixZeile = null)}
		/>
	{/if}

	<!-- Zusammenstellbares Getränk (Migration 0037): öffnet sich beim Antippen
	     der Kachel, statt die Position sofort in den Warenkorb zu legen. -->
	{#if mixFuer}
		<MixSheet product={mixFuer} onConfirm={mixUebernehmen} onClose={() => (mixFuer = null)} />
	{/if}

	{#if verlassenZiel}
		<div class="modal-root" use:modal={{ onClose: () => (verlassenZiel = null) }}>
			<div class="verlassen-backdrop" onclick={() => (verlassenZiel = null)} role="presentation"></div>
			<div class="verlassen-popup" role="alertdialog" aria-modal="true" aria-labelledby="verlassen-text" data-testid="verlassen-rueckfrage">
				<p id="verlassen-text">{t('tisch.verlassenFrage', { anzahl: cartCount })}</p>
				<div class="verlassen-knoepfe">
					<button class="primaer" onclick={verlassenAbschicken}>{t('tisch.verlassenAbschicken')}</button>
					<button class="gefahr" onclick={verlassenVerwerfen}>{t('tisch.verlassenVerwerfen')}</button>
					<button onclick={() => (verlassenZiel = null)}>{t('tisch.verlassenZurueck')}</button>
				</div>
			</div>
		</div>
	{/if}

	{#if paymentOpen}
		<PaymentDialog
			{tableId}
			onClose={zahldialogGeschlossen}
			onPaid={() => {
				imDialogBezahlt = true;
				reloadStatus();
			}}
		/>
	{/if}

	{#if ersatzFuer}
		<ErsatzSheet
			ersetzt={{ name: ersatzFuer.line.name, productId: ersatzFuer.line.productId }}
			busy={ersatzBusy}
			onPick={waehleErsatz}
			onClose={() => (ersatzFuer = null)}
		/>
	{/if}


	{#if cartOpen}
		<!-- use:scrollLock (hands-on gemeldet, 2026-08-29: "auch wenn zb der
		     Warenkorb ... zu sehen sind bewegt sich im Hintergrund die Liste
		     beim Scrollen mit") -- fehlte hier als einzigem Overlay der App
		     komplett, jedes andere Sheet (LineEditor/PaymentDialog/MixSheet/...)
		     sperrt über seine eigene backdrop-Direktive. Genau deshalb fiel der
		     Warenkorb zuerst auf. -->
		<!-- Seit 2026-11-19 wie jedes andere Fenster über `use:modal` (siehe
		     lib/modal.ts): die Kopfzeile liegt zwar weiter sichtbar über dem
		     Backdrop, ist aber gesperrt -- ein Tipp darauf, auch auf das ×
		     des Warenkorb-Knopfs, fällt auf den Backdrop durch und schließt
		     den Warenkorb, statt im Hintergrund etwas auszulösen. -->
		<div class="modal-root" use:modal={{ onClose: () => (cartOpen = false) }}>
		<div class="cart-backdrop" use:scrollLock onclick={() => (cartOpen = false)} role="presentation"></div>
		<div class="cart-drawer scroll-shadows" data-rundgang="warenkorb-liste">
			<h2>{t('tisch.warenkorb')}</h2>
			{#if cart.length === 0}
				<p class="empty">{t('tisch.nichtsAusgewaehlt')}</p>
			{:else}
				{#each sortedCart as line (line.lineId)}
					<div class="cart-line">
						<div class="cart-line-info">
							<!-- Name und Preis in einer Zeile, wenn beide hineinpassen; ein
							     langer Artikelname bricht jetzt um, statt mit "…" abgeschnitten
							     zu werden (hands-on gewünscht, 2026-08-16: "im warenkorb sollte
							     produkttext immer ganz sichtbar sein. keine '...' abkürzung,
							     sondern umbruch") -- kehrt damit bewusst die frühere Entscheidung
							     um (2026-08-08: Kürzen statt den Preis in eine eigene Zeile zu
							     drängen). Der Preis bleibt oben durch `align-items: baseline`
							     stehen, auch wenn der Name darunter zweizeilig wird. -->
							<span class="title-row">
								<span class="line-title">{line.qty}× {line.name}</span>
								<span class="price">{betrag(lineTotal(line))}</span>
							</span>
							<!-- Einzelpreis klein unter dem Namen (gewünscht 2026-12-03): bei
							     "3× Bier" steht rechts nur die Summe, ohne den Stückpreis
							     musste man nachrechnen. Bei geändertem Preis gilt der neue. -->
							<span class="einzelpreis">{t('bezahlen.einzelpreis', { preis: betrag(unitPrice(line)) })}</span>
						{#if line.components && line.components.length > 0}
							<!-- Ohne die Zutaten sind zwei verschieden gemischte Cocktails
							     im Warenkorb nicht auseinanderzuhalten -- beide hießen nur
							     "1x Cocktail" (beim Nachstellen aufgefallen, 2026-08-27). -->
							<span class="zutaten">
								{line.components.map((c) => (c.qty > 1 ? c.qty + '× ' + c.name : c.name)).join(', ')}
							</span>
						{/if}
							{#if line.note}
								<span class="note">{line.note}</span>
							{/if}
							{#if line.priceOverride != null}
								<span class="note">
									{t('tisch.preisGeaendert', { neu: betrag(line.priceOverride), alt: betrag(line.basePrice) })}
								</span>
							{/if}
						</div>
						<!-- Zwei eigene, deutlich getrennte Buttons statt eines im Fließtext
						     versteckten Stift-Icons (Nutzerfeedback: Bearbeiten-Affordanz war
						     zu unauffällig) -- ausreichend Abstand zwischen Bearbeiten und
						     Entfernen, damit man sich nicht verdrückt. -->
						<div class="cart-line-actions">
							<button
								class="edit"
								onclick={() => (editingLineId = line.lineId)}
								aria-label={t('tisch.zeileBearbeiten', { name: line.name })}
							>
								<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
									<path d="M12 20h9" />
									<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
								</svg>
							</button>
							<button
								class="remove"
								onclick={() => (cart = removeLine(cart, line.lineId))}
								aria-label={t('tisch.zeileEntfernen', { name: line.name })}
							>
								<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
									<path d="M4 7h16" />
									<path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
									<path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" />
									<path d="M10 11v6M14 11v6" />
								</svg>
							</button>
						</div>
					</div>
				{/each}
				<div class="cart-total">
					<span>{t('tisch.gesamt')}</span>
					<span>{betrag(cartTotal)}</span>
				</div>
			{/if}
			<!-- `sending` sperrt den Knopf schon während des Absendens, nicht erst
			     wenn der Warenkorb leer ist -- siehe Kommentar bei `sending`. -->
			<!-- Der Umschlag trägt nur das `data-rundgang` (Button.svelte reicht
			     keine fremden Attribute durch) -- ohne eigene Gestaltung, der
			     Knopf darin ist ohnehin voll breit. -->
			<div data-rundgang="warenkorb-senden">
				<Button disabled={cart.length === 0 || sending} onclick={sendOrder}>
					{sending ? t('tisch.wirdGesendet') : t('tisch.bestellungSenden')}
				</Button>
			</div>
		</div>
		</div>
	{/if}
{/if}

<style>
	/* Angebot eines älteren Warenkorbs (Befund Weihnachtsfeier 2026-12-19). */
	.alter-entwurf {
		margin: var(--space-2) var(--space-3);
		padding: var(--space-3);
		border-radius: var(--radius);
		background: var(--color-warn-bg);
		color: var(--color-warn);
		border: 2px solid var(--color-warn);
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.alter-entwurf p {
		margin: 0;
		font-weight: 600;
	}

	.alter-entwurf-knoepfe,
	.verlassen-knoepfe {
		display: flex;
		gap: var(--space-2);
	}

	.alter-entwurf-knoepfe button,
	.verlassen-knoepfe button {
		flex: 1;
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font-weight: 600;
		font-size: 1rem;
		cursor: pointer;
	}

	.alter-entwurf-knoepfe .primaer,
	.verlassen-knoepfe .primaer {
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.verlassen-knoepfe .gefahr {
		border-color: var(--color-crit);
		color: var(--color-crit);
	}

	/* Rückfrage beim Verlassen: zentriert über allem, wie die Bezahl-Rückfrage
	   im Zahldialog (z-index über Kopfzeile 45 und Warenkorb-Sheet). */
	.verlassen-backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 40%);
		z-index: 60;
	}

	.verlassen-popup {
		position: fixed;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		z-index: 61;
		width: min(92vw, 26rem);
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-4);
		border-radius: var(--radius);
		background: var(--color-surface);
		box-shadow: 0 4px 24px rgb(0 0 0 / 25%);
	}

	.verlassen-popup p {
		margin: 0;
		font-weight: 600;
		font-size: 1.15rem;
	}

	.verlassen-knoepfe {
		flex-direction: column;
	}

	.missing {
		padding: var(--space-4);
	}

	.sticky-head {
		position: sticky;
		top: 0;
		/* Muss über dem Warenkorb-Backdrop (z-index 40, siehe .cart-backdrop
		   unten) bleiben -- sonst wird der Warenkorb-Knopf im Kopf unklickbar,
		   sobald der Warenkorb offen ist, und lässt sich über denselben Knopf
		   nicht mehr schließen (2026-08-29 schon einmal genau hier gebrochen,
		   "Kopf ohne eigenen Stapelkontext"; real wieder aufgefallen, als
		   .cart-backdrop am 2026-09-02 von implizit z-index:auto auf 40
		   angehoben wurde, siehe dort). Der Kopf selbst überlappt den
		   Warenkorb (ein Bogen unten) nie räumlich -- nur zum Backdrop, das
		   den ganzen Bildschirm abdunkelt, muss er gewinnen. */
		z-index: 45;
		background: var(--color-bg);
	}

	.topbar {
		display: flex;
		align-items: center;
		/* Aktions-Knöpfe als Block rechts, nur der Zurück-Pfeil links (hands-on
		   entschieden, 2026-09-07: "dann nicht gleichmäßig verteilt, sondern
		   wieder wie früher die icons rechts aligned - außer dem zurück button,
		   der darf links sein"). Ein zwischenzeitlicher Versuch mit
		   `space-between` verteilte die freie Breite gleichmäßig auf alle
		   Lücken -- rechnerisch schöner, aber die zusammengehörenden
		   Aktions-Knöpfe zerfielen dabei zu einer Reihe Einzelgänger. Das
		   Zusammenrücken ist hier also gewollt; dass die Blasen trotz nur 4px
		   Abstand nicht mehr kollidieren, löst stattdessen ihre Größe (siehe
		   `.badge` unten): eine Blase, die in ihren Knopf passt, kann den
		   Nachbarn nicht erreichen. */
		/* Gap UND Innenabstand verkleinert (hands-on gemeldet, 2026-09-06, per
		   Screenshot: "Mit der Menüleiste gibt es immer wieder Probleme mit
		   dem Platz" -- bei Status+Bezahlen+Suche+Warenkorb gleichzeitig
		   sichtbar lief der Warenkorb-Knopf komplett aus dem Bild, real
		   nachgemessen ~52px Überlauf auf 375px Breite). War vorher
		   --space-3/--space-4 (12px/16px) -- zusammen mit der auf 44px
		   vereinheitlichten Knopfgröße (siehe `.back, .icon-toggle` unten)
		   und den jetzt reinen Icon-Knöpfen (Status/Bezahlen, siehe dort)
		   der letzte Baustein, um sechs Knöpfe wieder unterzubringen. */
		/* In px statt --space-*: siehe den Kommentar an `.back, .icon-toggle`
		   unten -- die Leiste ist bis auf den letzten Pixel verplant und darf
		   mit der persönlichen Schriftgröße nicht mitwachsen. */
		gap: 4px;
		padding: 12px;
		/* Menü-Icon sitzt hier drin (AppMenuButton) -- ohne den Zuschlag
		   liefe es auf einem iPhone unter Kerbe/Dynamic Island (hands-on
		   gemeldet, 2026-08-25, Fix betrifft den ganzen App-Rand, nicht nur
		   unten). Wirkt hier dauerhaft: `.sticky-head` (siehe unten) hält
		   diese Topbar bei `top: 0`, sie steht also nach jedem
		   Zurückscrollen wieder exakt an der Bildschirmkante. */
		padding-top: calc(12px + var(--safe-top));
	}

	/* Raum als kleine Nebeninfo vor dem Tischnamen. Beide bekommen die volle
	   Breite, gekürzt wird notfalls der Raum (`min-width: 0` nur dort) --
	   welcher Tisch das ist, muss immer lesbar bleiben. */
	.table-line {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		margin: 0;
		padding: 0 var(--space-4) var(--space-2);
	}

	.table-line .room {
		font-size: 0.75rem;
		color: var(--color-text-muted);
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.table-line .table-name {
		font-size: 1.15rem;
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* Rechtsbündig ans Zeilenende, in die Fläche, die hier bisher leer blieb
	   (siehe Markup-Kommentar). `flex-shrink: 0` + `margin-left: auto`: der
	   Betrag darf nie umbrechen oder gekürzt werden -- gekürzt wird weiterhin
	   zuerst der Raumname (`min-width: 0` nur dort, siehe oben). Farbe wie die
	   übrigen Geld-Hinweise der App (`--color-warn`), damit er sich vom
	   Tischnamen absetzt, ohne wie eine Fehlermeldung zu wirken. */
	.table-line .open-total {
		margin-left: auto;
		flex-shrink: 0;
		font-size: 0.9rem;
		font-weight: 600;
		color: var(--color-warn);
		font-variant-numeric: tabular-nums;
	}

	/* Schiebt alles Folgende an den rechten Rand -- diese Aufgabe hatte vorher
	   der Titelblock mit `flex: 1`, der jetzt eine eigene Zeile hat. */
	.back {
		margin-right: auto;
	}

	/* 44px statt des App-üblichen --tap-min (56px) -- EINHEITLICH für alle
	   sechs Kopf-Knöpfe (hands-on gemeldet, 2026-09-06: erst nur Zurück+
	   Umschalter kleiner gemacht, "jetzt sind die symbole unterschiedlich
	   groß" -- uneinheitliche Größen sahen kaputter aus als gleichmäßig
	   kompakte). Bleibt über der von Apple/Google empfohlenen Mindestgröße;
	   ohne diese Konzession passen sechs Knöpfe auf keinem heute gängigen
	   Telefon-Bildschirm nebeneinander (siehe Kommentar am Zurück-Pfeil).
	   Icons dafür bewusst dicker gezeichnet (stroke-width 2.5 statt 2), damit
	   sie bei kleinerer Fläche nicht schwach wirken. */
	/* Feste px statt rem (2026-11-17, HIG-Abgleich): Bei persönlicher
	   Schriftgröße "sehr groß" (--font-scale 1.3) wuchsen die sechs Knöpfe
	   mit auf 57px, und auf 375px Breite lag der Warenkorb-Knopf komplett
	   außerhalb des Bildschirms (nachgemessen: Seite 417px breit). Die Knöpfe
	   tragen nur Symbole, keinen Text -- größere Schrift macht sie nicht
	   lesbarer, nur breiter. So hält es auch iOS selbst: Symbole in
	   Navigations- und Werkzeugleisten wachsen nicht mit der dynamischen
	   Schriftgröße. 44px ist Apples Mindestgröße für Trefferflächen. */
	.back,
	.icon-toggle {
		min-height: 44px;
		min-width: 44px;
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-size: 17.6px;
		font-weight: 600;
		cursor: pointer;
	}

	/* Eigenes SVG statt Emoji (🛒): Emoji-Glyphen ignorieren `color` und
	   bringen ihre eigene, plattformabhängige Farbgebung mit — auf der
	   dunklen Akzentfläche kaum zu erkennen. `currentColor` garantiert
	   denselben (bewusst hohen) Kontrast wie der Rest des Buttons. */
	/* `.back` hier mit aufgenommen statt in einer eigenen Regel weiter oben
	   (hands-on gewünscht, 2026-08-29: "Der neue zurück button ggfs genauso
	   blau hinterlegen wie die andern button?"). Muss genau HIER stehen: die
	   Sammelregel `.back, .icon-toggle` darüber setzt `background:
	   var(--color-surface)`, und bei gleicher Spezifität gewinnt die spätere
	   Regel -- ein eigener `.back`-Block oberhalb wurde davon still
	   überschrieben und ergab weißen Chevron auf weißer Fläche (genau so
	   passiert und im Browser nachgemessen, nicht am Bild geraten). */
	.back,
	.icon-toggle {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0 12px;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	/* Deutlich invertiert statt nur eines schmalen Rings — vorher zu unauffällig,
	   Bedienung war nicht sicher, ob das Status-Menü gerade auf- oder zugeklappt ist. */
	.icon-toggle.active {
		background: var(--color-accent-contrast);
		color: var(--color-accent);
		box-shadow: inset 0 0 0 2px var(--color-accent);
	}

	/* Reine Icon-Knöpfe (bis 2026-09-06 zweizeilig mit sichtbarem "Status"/
	   "Bezahlen"-Text darunter) -- der Textwegfall am Markup ist der wirksamste
	   Beitrag zum Platzproblem der ganzen Topbar (hands-on gemeldet, per
	   Screenshot: "Mit der Menüleiste gibt es immer wieder Probleme mit dem
	   Platz", real nachgemessen: der Warenkorb-Knopf lief bei sechs
	   gleichzeitig sichtbaren Knöpfen ~52px aus dem Bild). Kein eigenes
	   Größen-Rezept mehr nötig -- fallen jetzt auf dieselbe quadratische
	   Grundform wie Suche/Warenkorb zurück (`.icon-toggle` oben), nur
	   `flex-shrink:0` bleibt explizit, damit keiner der sechs Topbar-Knöpfe
	   sich je gegenseitig zusammendrückt. */
	.status-toggle,
	.quick-pay {
		flex-shrink: 0;
	}

	/* Sicherheitsabstand nur an DIESER einen Fuge: links davon sitzt die
	   Anzahl-Blase des Status-Knopfes, rechts die Betrags-Blase -- die einzige
	   Stelle der Topbar, an der zwei Blasen aufeinander zulaufen. Bei üblichen
	   Festbeträgen (unter 100 €) bleibt die Betrags-Blase ohnehin in ihrem
	   Knopf; dreistellige Beträge ragen heraus, und genau dafür sind diese
	   paar Pixel da. Bewusst nur hier statt als größeres `gap` für die ganze
	   Leiste: das kostet einmal 8px statt fünfmal, und die Leiste ist auf
	   schmalen Geräten bis auf den letzten Pixel verplant. */
	.quick-pay {
		margin-left: 8px;
	}

	/* 320px-Geräte: Mit 44px-Menüknopf (vorher 41.6px) fehlten hier ein paar
	   Pixel -- schmalere Ränder statt kleinerer Knöpfe (2026-11-17,
	   nachgemessen: Leiste endet dann bei 312px, bei jeder Schriftgröße). */
	@media (max-width: 340px) {
		.topbar {
			padding-left: 8px;
			padding-right: 8px;
		}

		.quick-pay {
			margin-left: 4px;
		}
	}

	/* Tischübergreifender Warnpunkt am Status-Knopf (früher vier einzelne
	   Marker am "Bestellungen"-Bottom-Nav-Knopf, siehe Script). Ein einzelner
	   Punkt statt vier Marker (hands-on korrigiert, per Screenshot: vier
	   Marker liefen selbst zentriert in die Beschriftung dieses schmalen,
	   zweizeiligen Knopfes hinein) -- eigene Ecke oben links (openCount
	   belegt bereits oben rechts), `position: absolute` kann die Breite von
	   `.status-toggle` dabei NIE vergrößern (der historische Grund für diese
	   Vorsicht: "Topbar endet bei 390px exakt am Rand", siehe Kommentar am
	   Zurück-Knopf). */
	.status-dot {
		position: absolute;
		top: -0.2em;
		left: -0.2em;
		width: 0.85em;
		height: 0.85em;
		border-radius: 999px;
		box-shadow: 0 0 0 1px var(--color-surface);
	}

	.status-dot.icon-warn {
		background: var(--color-warn);
	}

	/* Geld in die eine oder andere Richtung (unbezahlt trotz Sofortabrechnung
	   bzw. offene Rückerstattung) -- die kräftigste Farbe, höchste Priorität
	   (siehe warnFarbe im Script). */
	.status-dot.icon-crit {
		background: var(--color-crit);
	}

	/* Rein informativ (noch in Zubereitung) -- bewusst zurückhaltend, keine
	   Handlung der Bedienung nötig, siehe waiterHistory.svelte.ts. */
	.status-dot.icon-muted {
		background: var(--color-text-muted);
	}

	/* Kürzer statt 0.4s (hands-on gemeldet, 2026-08-07: "die Warenkorb-
	   Animation soll so schnell sein, dass sie beim schnellen Tappen auch
	   nachkommt") -- bei 0.4s lag beim zügigen Hintereinander-Antippen jeder
	   Bums noch mitten im vorherigen, wodurch die Animation dem tatsächlichen
	   Antipp-Tempo sichtbar hinterherhing. `triggerCartPulse()` (siehe
	   Script) entfernt/setzt die Klasse pro Tap neu, ein kürzerer Zyklus ist
	   dadurch auch bei mehreren Taps pro Sekunde bereits wieder fertig. */
	.icon-toggle.pulse {
		animation: cart-pulse 0.18s ease;
	}

	@keyframes cart-pulse {
		0% {
			transform: scale(1);
		}
		35% {
			transform: scale(1.22);
		}
		100% {
			transform: scale(1);
		}
	}

	/*
	 * Weiß auf Gelb war kaum zu lesen (am Handy gemeldet, 2026-08-13: "die
	 * zahlen zb im Bezahlen und Status öffnen button haben mit weisser schrift
	 * auf gelben grund einen schlechten kontrast"). Jetzt umgekehrt: heller
	 * Grund, dunkle Schrift -- rund 15:1 statt gut 2:1, und in beiden
	 * Themes gleich. Bewusst feste Farben statt Theme-Token: dieses Feld ist
	 * eine kleine Zahl auf einer farbigen Fläche und muss auch bei Sonne im
	 * Zelt lesbar bleiben.
	 */
	/*
	 * Größen hands-on vorgegeben (2026-09-07): "ist es auch denkbar, dass du
	 * die icons so skalierst, dass diese sich mit den blasen nicht
	 * überlappen? die icons sollen alle gleich groß sein." Zwei Überlappungen
	 * auf einmal, beide über die Größenverhältnisse gelöst statt durch
	 * Weglassen von Information:
	 *
	 * 1. Blase über Icon: Die Icons sitzen jetzt einheitlich bei 18px (vorher
	 *    20px) in einem 44px-Knopf -- der freie Rand oben reicht damit, dass
	 *    die Blase ÜBER der Oberkante des Icons endet statt auf ihm zu liegen.
	 *    Bewusst alle sechs gleich groß, auch die ohne Blase (siehe Fall 3 der
	 *    Topbar-Historie: uneinheitliche Größen sahen kaputter aus als
	 *    gleichmäßig kompakte).
	 * 2. Blase über Nachbar-Blase: 0.62rem statt 0.72rem und schmaleres
	 *    Innenpolster halten die Betrags-Blase bei üblichen Festbeträgen
	 *    INNERHALB ihres Knopfes -- sie kann den Nachbarn damit gar nicht mehr
	 *    erreichen, unabhängig vom Abstand (der bei rechtsbündiger Anordnung
	 *    wieder nur 4px beträgt, siehe `.topbar`). Erst dreistellige Beträge
	 *    ragen wieder heraus; dafür hält `.quick-pay` (unten) einen eigenen
	 *    Sicherheitsabstand frei.
	 *
	 * Weiß auf Gelb war kaum zu lesen (am Handy gemeldet, 2026-08-13: "die
	 * zahlen zb im Bezahlen und Status öffnen button haben mit weisser schrift
	 * auf gelben grund einen schlechten kontrast"). Deshalb heller Grund,
	 * dunkle Schrift -- rund 15:1 statt gut 2:1, und in beiden Themes gleich.
	 * Bewusst feste Farben statt Theme-Token: dieses Feld ist eine kleine Zahl
	 * auf einer farbigen Fläche und muss auch bei Sonne im Zelt lesbar
	 * bleiben.
	 */
	.badge {
		position: absolute;
		/* Nach OBEN darf sie herausragen (dort ist nur Luft), zur SEITE nicht
		   mehr (dort steht der Nachbar-Knopf mit seiner eigenen Blase). */
		top: -0.55em;
		right: 0;
		background: #fff;
		color: #1b1b1b;
		box-shadow: 0 0 0 1px rgb(0 0 0 / 25%);
		border-radius: 999px;
		min-width: 1.4em;
		height: 1.4em;
		padding: 0 0.25em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		/* px wie die Knöpfe selbst: eine mitwachsende Blase würde bei großer
		   Schrift breiter als ihr 44px-Knopf und wieder in den Nachbarn
		   ragen (siehe oben). Der Betrag steht ohnehin noch einmal groß in
		   der Tischzeile darunter. */
		font-size: 10px;
		font-weight: 700;
		border: 2px solid var(--color-bg);
	}

	/* Leicht abgesetzter Hintergrund, solange der Status ausgeklappt ist — sonst
	   nicht auf den ersten Blick klar, dass man sich gerade in diesem Bereich
	   befindet statt schon wieder in der Essensauswahl darunter. */
	.status-view {
		padding: var(--space-3) var(--space-4) var(--space-4);
		background: var(--color-accent-soft);
		border-bottom: 1px solid var(--color-border);
		margin-bottom: var(--space-2);
	}

	.alle-bestellungen {
		display: block;
		margin-top: var(--space-3);
		padding: var(--space-3);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		color: var(--color-accent);
		font-weight: 600;
		text-align: center;
		text-decoration: none;
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	/* min-height, damit die Wischgeste (`use:swipeTabs`) im ganzen Bereich
	   unterhalb der Reiter funktioniert, nicht nur dort, wo tatsächlich Text
	   steht (hands-on gemeldet, 2026-08-06, zum wiederholten Mal) -- ohne das
	   zieht sich `.list` nur so hoch wie die tatsächlichen Zeilen (bei wenigen
	   Produkten in einer Kategorie deutlich weniger als der Bildschirm), ein
	   Touch-Start außerhalb dieser Box löst den `touchstart`-Listener gar
	   nicht erst aus. */
	.list {
		display: flex;
		flex-direction: column;
		border-top: 1px solid var(--color-border);
		min-height: 60vh;
		/* Nur senkrechtes Wischen ist eine native Browser-Geste (hands-on
		   gemeldet, 2026-09-01: "wenn ich stark links rechts swipe, dann
		   wechselt teilweise die seite") -- waagerecht bleibt exklusiv
		   `swipeTabs.ts`, das ruft nie preventDefault auf und lässt die
		   Browser-eigene Zurück/Vor-Geste bei einem starken Wisch sonst
		   parallel mitlaufen. Reines Scrollen (senkrecht) bleibt unberührt.
		   Ergänzt `overscroll-behavior-x: none` in tokens.css, das für
		   dieselbe Geste den Rest der App abdeckt. */
		touch-action: pan-y;
	}

	/* Nur im Startbildschirm-Modus: `.scroll-region` hat dort eine ECHTE, bis
	   zur Bedienleiste reichende Höhe (siehe deren eigene Regel unten,
	   `flex: 1`) -- 100% davon schließt die Lücke, die eine kurze
	   Schnellsuche-Trefferliste sonst offen ließe, weil `.dock` (siehe
	   ProduktSchnellsuche.svelte, `margin-top: auto`) sich dann bis zum Ende
	   dieser Liste durchschiebt statt mittendrin hängenzubleiben (hands-on
	   gemeldet, per iPhone-Screenshot: "Tische und Bestellungen bitte wieder
	   ganz runter um Platz zu sparen"). Im Browser-Tab hat `.scroll-region`
	   keine definite Höhe -- ein Prozentwert griffe dort ins Leere, deshalb
	   bewusst nur hier und nicht an der Grundregel oben (bleibt bei 60vh). */
	:global(html[data-standalone]) .list {
		min-height: 100%;
	}

	/* Suche-Modus braucht eine BESTIMMTE (nicht nur minimale) Höhe -- die neue
	   Aufteilung in ProduktSchnellsuche.svelte (`.wrap`/`.results`, hands-on
	   gewünscht 2026-09-03: "die scrollliste nur zwischen der table-line und
	   dem dock legen") lässt dort NUR noch die Trefferliste selbst scrollen,
	   dafür braucht ihr unmittelbarer Rahmen eine feste Bezugsgröße --
	   `min-height:100%` reicht dafür NICHT (eine Mindesthöhe macht die
	   eigene Höhe nicht "bestimmt" im CSS-Sinne, per Playwright real
	   nachgemessen: ohne dieses `height:100%` blieb `.results` unscrollbar,
	   der ganze Inhalt wuchs stattdessen frei nach unten durch). Der
	   Kacheln-Modus bleibt bei `min-height:100%` (braucht das Wachsen über
	   100% hinaus, wenn eine Kategorie mehr Produkte hat als der Bildschirm
	   hoch ist -- dort scrollt `.scroll-region` als Ganzes). */
	:global(html[data-standalone]) .list.suche-modus {
		height: 100%;
		min-height: 0;
	}

	/* 100% galt aber dem GANZEN Scrollbereich -- steht darüber noch
	   "Gerade abgeschickt", ragte die Tastatur um genau dessen Höhe unten aus
	   dem Bild (hands-on gemeldet 2026-12-03 per iPhone-Screenshot, Bestellung
	   hing auf "wartet auf Anmeldung"). Deshalb im Suche-Modus Flex-Spalte:
	   die Suche bekommt den REST nach dem Abgeschickt-Block, nicht 100%. Eine
	   Flex-Höhe gilt fürs Prozent darunter ebenfalls als bestimmt. */
	:global(html[data-standalone]) .scroll-region:has(> .list.suche-modus) {
		display: flex;
		flex-direction: column;
	}
	:global(html[data-standalone]) .scroll-region:has(> .list.suche-modus) > :not(.list) {
		flex-shrink: 0;
	}
	:global(html[data-standalone]) .scroll-region > .list.suche-modus {
		height: auto;
		flex: 1;
	}

	/* Der Rahmen um die Schnellsuche (seit dem Rundgang, 3a67bbd, nur da,
	   um `data-rundgang` zu tragen) unterbrach die Höhenkette: `.wrap` in
	   ProduktSchnellsuche.svelte rechnet `height:100%` von hier aus, und ein
	   Block ohne eigene Höhe ergibt `auto`. Folge im Startbildschirm-Modus:
	   die Trefferliste wuchs frei auf ~7000px, und die Tastatur stand erst
	   ganz unten (hands-on gemeldet, 2026-11-19: "die tastatur kommt erst
	   wenn ich nach unten scrolle"). Kein `display: contents`, weil der
	   Rundgang die Box des Rahmens ausmisst. */
	:global(html[data-standalone]) .suche-rahmen {
		height: 100%;
	}

	.product-row {
		width: 100%;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--tap-min);
		padding: var(--space-2) var(--space-4);
		border: none;
		background: none;
		text-align: left;
		font: inherit;
		color: inherit;
		cursor: pointer;
	}

	.product-zeile {
		display: flex;
		align-items: stretch;
		border-bottom: 1px solid var(--color-border);
	}

	.product-zeile .product-row {
		flex: 1;
		min-width: 0;
	}

	/* Was schon im Bon liegt, ist auf einen Blick zu sehen -- nicht nur an
	   der kleinen Mengenblase. */
	.product-zeile.im-bon {
		background: var(--color-accent-soft);
	}

	.weniger-hinweis {
		position: fixed;
		/* Unter der Kopfleiste, damit Menü, Zurück und Warenkorb bedienbar bleiben. */
		top: calc(var(--safe-top) + 4.5rem);
		left: var(--space-3);
		right: var(--space-3);
		/* Am Desktop nicht über die ganze Breite: Text und Knopf gehören zusammen. */
		max-width: 32rem;
		margin-inline: auto;
		z-index: 60;
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: var(--tap-min);
		padding: var(--space-1) var(--space-1) var(--space-1) var(--space-4);
		border-radius: var(--radius);
		background: #b23a3a;
		/* Fest statt --color-crit: Im dunklen Schema ist das Rot dort hell, weiße
		   Schrift wäre darauf kaum lesbar. */
		color: #fff;
		font-weight: 600;
		box-shadow: 0 6px 18px rgb(0 0 0 / 25%);
		animation: weniger-rein 0.18s ease-out;
	}

	@keyframes weniger-rein {
		from {
			opacity: 0;
			transform: translateY(-0.5rem);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}

	.weniger-text {
		flex: 1;
		min-width: 0;
		/* Umbrechen statt abschneiden: "entfernt" steht am Ende. */
		overflow-wrap: anywhere;
		line-height: 1.25;
	}

	.weniger-rueckgaengig {
		flex-shrink: 0;
		min-height: calc(var(--tap-min) - 0.5rem);
		padding: 0 var(--space-3);
		border: none;
		border-radius: var(--radius-sm);
		background: #fff;
		color: #b23a3a;
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}

	.eins-weniger {
		flex-shrink: 0;
		width: 56px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: none;
		border-left: 1px solid var(--color-border);
		background: none;
		color: var(--color-accent);
		cursor: pointer;
	}

	.product-row:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.product-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 0.15em;
	}

	.product-main .title {
		font-size: 1.05rem;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.product-main .subtitle {
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.product-main .subtitle.low-stock {
		color: var(--color-warn);
		font-weight: 600;
	}

	.qty-badge {
		flex-shrink: 0;
		background: var(--color-ok);
		color: white;
		border-radius: 999px;
		min-width: 2em;
		height: 2em;
		padding: 0 0.5em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.9rem;
		font-weight: 700;
	}

	.price {
		flex-shrink: 0;
		font-weight: 600;
	}

	/* Steht jetzt oben statt unten -- Trennlinie deshalb nach unten. */
	.orders {
		padding: var(--space-3) var(--space-4);
		border-bottom: 1px solid var(--color-border);
	}

	.orders h2 {
		font-size: 1rem;
		margin: 0 0 var(--space-3);
	}

	.order {
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		padding: var(--space-3);
		margin-bottom: var(--space-3);
	}

	.order-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: var(--space-2);
	}

	.order-line {
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-size: 0.95rem;
		padding: var(--space-1) 0;
	}

	.dismiss {
		border: none;
		background: none;
		color: var(--color-crit);
		font-weight: 600;
		cursor: pointer;
	}

	.order-error {
		margin: 0 0 var(--space-2);
		font-size: 0.82rem;
		color: var(--color-crit);
	}

	.sold-out-actions {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}

	.ersatz-inline {
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid transparent;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font: inherit;
		font-size: 0.82rem;
		font-weight: 700;
		cursor: pointer;
	}

	.ersatz-inline:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.ersatz-hinweis {
		margin: var(--space-2) 0 0;
		font-size: 0.82rem;
		font-weight: 600;
		color: var(--color-crit);
	}

	.cart-backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 40%);
		/* Ohne das: `ProduktSchnellsuche.svelte`s fest angedockte Tastatur
		   (z-index 30, siehe dort) malte sich beim Öffnen des Warenkorbs
		   darüber -- der Warenkorb war technisch offen, aber unsichtbar
		   dahinter versteckt (real per Screenshot gefunden). Gleicher Wert wie
		   LineEditor/MixSheet/PaymentDialog/ErsatzSheet -- der Warenkorb ist
		   strukturell dasselbe (Backdrop + Sheet), hatte nur bisher gar keinen
		   z-index, weil bis jetzt nichts anderes mit gesetztem z-index
		   gleichzeitig sichtbar sein konnte. */
		z-index: 40;
	}

	.cart-drawer {
		position: fixed;
		left: 0;
		right: 0;
		z-index: 41;
		/* Muss exakt auf der Bottom-Nav aufsitzen -- via
		   --bottom-nav-total-height ((bedienung)/+layout.svelte), das
		   automatisch mitwächst, egal wie hoch die Nav gerade ist. Echter Bug
		   (hands-on gemeldet 2026-08-29, per Screenshot): "Bestellung senden"
		   verschwand unter der Nav, weil hier noch mit der alten, zu kurzen
		   --tap-min gerechnet wurde -- ein Wert, der beim Umbau der Nav auf
		   --nav-content-height (2026-08-29, breiterer Umbau der beiden
		   Nav-Buttons) an dieser zweiten, unabhängig gepflegten Stelle nicht
		   mitgezogen wurde. */
		bottom: var(--bottom-nav-total-height, calc(var(--tap-min) + var(--safe-bottom)));
		max-height: calc(80vh - var(--bottom-nav-total-height, calc(var(--tap-min) + var(--safe-bottom))));
		overflow-y: auto;
		/* Hintergrund kommt von .scroll-shadows (tokens.css) -- eigene
		   background-Deklaration hier würde die Scroll-Schatten-Verläufe
		   wegen Svelte-Scoping-Spezifität überschreiben. */
		border-radius: var(--radius) var(--radius) 0 0;
		padding: var(--space-4);
		box-shadow: 0 -4px 20px rgb(0 0 0 / 15%);
	}

	.cart-drawer h2 {
		margin: 0 0 var(--space-3);
	}

	.empty {
		color: var(--color-text-muted);
	}

	.cart-line {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: var(--space-2) 0;
		border-bottom: 1px solid var(--color-border);
	}

	/* Zutaten eines gemischten Getränks (Migration 0037) -- kräftiger als der
	   Sonderwunsch darunter: Sie sind das Unterscheidungsmerkmal der Zeile,
	   keine Randnotiz. */
	.zutaten {
		display: block;
		font-size: 0.82rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.einzelpreis {
		font-size: 0.82rem;
		color: var(--color-text-muted);
		font-variant-numeric: tabular-nums;
	}

	.cart-line-info {
		display: flex;
		flex-direction: column;
		gap: 0.15em;
		flex: 1;
		min-width: 0;
	}

	.title-row {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-2);
		min-width: 0;
	}

	.line-title {
		min-width: 0;
		flex: 1 1 auto;
		/* Umbruch statt Abschneiden -- siehe Kommentar im Template. Ein
		   einzelnes langes Wort ohne Trennstelle würde sonst ebenso seitlich
		   herauslaufen, siehe dieselbe Falle in der Ausgabeansicht
		   (StationOpenOrders.svelte, 2026-08-16). */
		overflow-wrap: anywhere;
		font-weight: 600;
	}

	.note {
		font-size: 0.82rem;
		color: var(--color-text-muted);
		font-style: italic;
	}

	.price {
		flex-shrink: 0;
		font-weight: 600;
	}

	.cart-line-actions {
		flex-shrink: 0;
		display: flex;
		gap: var(--space-2);
	}

	.cart-line-actions button {
		min-width: var(--tap-min);
		min-height: var(--tap-min);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		cursor: pointer;
	}

	.edit {
		color: var(--color-accent);
	}

	.remove {
		color: var(--color-crit);
	}

	.cart-total {
		display: flex;
		justify-content: space-between;
		font-weight: 700;
		font-size: 1.1rem;
		padding: var(--space-3) 0;
	}

	/* Startbildschirm-Modus: Kopf steht fest, gescrollt wird nur die Box
	   darunter -- Begründung und Abgrenzung zum Browser-Tab in
	   (bedienung)/+layout.svelte. Im Browser-Tab greift nichts davon, dort
	   bleibt es beim Dokument-Scroll mit sticky-Kopf. */
	:global(html[data-standalone]) .page-shell {
		display: flex;
		flex-direction: column;
		height: 100%;
	}

	:global(html[data-standalone]) .sticky-head {
		/* `relative` statt `sticky`: der Kopf liegt hier strukturell außerhalb
		   der scrollenden Box, muss also gar nicht mehr kleben. `z-index`
		   bleibt nötig, damit er über dem Warenkorb-Backdrop klickbar bleibt
		   (2026-08-29/2026-09-02, siehe Begründung an der Grundregel oben --
		   derselbe Wert wie dort, damit beide Modi denselben Schutz haben). */
		position: relative;
		top: auto;
		flex-shrink: 0;
		z-index: 45;
	}

	/* .scroll-shadows (tokens.css) braucht den tatsaechlichen Hintergrund
	   hinter der Liste als Deckflaeche, nicht die Sheet-Oberflaeche, die der
	   Utility-Default annimmt -- Zeilen liegen hier direkt auf --color-bg,
	   nicht auf --color-surface (hands-on gewuenscht, 2026-08-29: "wenn man
	   in der scrollliste nicht ganz oben ist, eine kleine andeutung, dass es
	   weiter oben noch was gibt"). Wirkt nur, wo diese Box selbst scrollt
	   (Startbildschirm-Modus) -- im Browser-Tab scrollt das Dokument, die
	   Verlaeufe bleiben dann unbewegt oben liegen und zeigen nichts, ohne
	   etwas kaputtzumachen. */
	.scroll-region {
		--scroll-shadow-bg: var(--color-bg);
	}

	/* Daumenzone: im Browser-Tab fest am unteren Bildschirmrand (`fixed`,
	   nicht `sticky` -- sticky klebt nur, solange die Seite länger als der
	   Bildschirm ist; bei einer kurzen Artikelliste stand die Leiste sonst
	   mitten im Bild, real im Test gefunden), die Seite hält unten Platz
	   dafür frei. Im Startbildschirm-Modus steht sie als normales Flex-Kind
	   unter der scrollenden Box. Die Schnellsuche-Tastatur klebt
	   im Browser-Tab ebenfalls unten (`.dock`, bottom über
	   --bottom-nav-total-height) -- deshalb rückt sie per derselben Variable
	   über die Leiste, statt darunter zu verschwinden. */
	.page-shell:has(.daumenleiste) {
		--bottom-nav-total-height: calc(var(--daumenleiste-hoehe) + var(--safe-bottom));
	}

	.daumenleiste {
		/* Feste Höhe statt "was der Inhalt ergibt": die Schnellsuche-Tastatur
		   rechnet mit genau diesem Wert (s. o.), sonst überlappen sich beide
		   um ein paar Pixel (real nachgemessen). In rem, damit die Leiste mit
		   der persönlichen Schriftgröße mitwächst. */
		box-sizing: border-box;
		height: calc(var(--daumenleiste-hoehe) + var(--safe-bottom));
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 2;
		flex-shrink: 0;
		padding: var(--space-2) var(--space-3) calc(var(--space-2) + var(--safe-bottom));
		background: var(--color-bg);
		border-top: 1px solid var(--color-border);
	}

	.page-shell {
		--daumenleiste-hoehe: 4.75rem;
	}

	.bon-pruefen {
		width: 100%;
		height: 100%;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-4);
		border: none;
		border-radius: var(--radius);
		background: var(--color-accent);
		color: var(--color-accent-contrast, #fff);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.bon-pruefen-text {
		display: flex;
		flex-direction: column;
		line-height: 1.2;
	}

	.bon-pruefen-text strong {
		font-size: 1.15rem;
	}

	:global(html:not([data-standalone])) .page-shell:has(.daumenleiste) {
		padding-bottom: calc(var(--daumenleiste-hoehe) + var(--safe-bottom));
	}

	:global(html[data-standalone]) .daumenleiste {
		position: relative;
	}

	:global(html[data-standalone]) .scroll-region {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior-y: contain;
		/* KEINE Nav-Reserve nötig: die Leiste steht hier im Fluss (siehe
		   (bedienung)/+layout.svelte), diese Box endet also ohnehin exakt an
		   ihr. Nur etwas Luft, damit die letzte Zeile nicht anstößt. */
		padding-bottom: var(--space-4);
	}
</style>
