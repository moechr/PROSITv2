import { browser } from '$app/environment';
import { apiBase } from './api';
import { deviceId, deviceName } from './deviceId';
import { session } from './session.svelte';
import { telemetrie } from './telemetrie';

export type ServerEvent =
	| { type: 'orders' }
	| { type: 'menu' }
	| { type: 'broadcast' }
	/** Ein Gerät ist gekommen oder gegangen -- nur die Geräte-Übersicht hört zu (Ebene 11). */
	| { type: 'devices' };
export type ConnectionState = 'connected' | 'disconnected';

const BACKOFF_BASE_MS = 1500;
const BACKOFF_MAX_MS = 20000;

/**
 * Dünner Wrapper um EventSource statt eines eigenen Protokolls: `EventSource`
 * bringt zwar schon eingebautes Reconnect mit, das reicht hier aber nicht —
 * Hintergrund-Tabs/PWAs (v. a. iOS) drosseln/frieren auch offene
 * Netzwerkverbindungen ein, nicht nur Timer (siehe poll.ts). Deshalb dasselbe
 * Muster wie überall sonst in diesem Projekt: eigener Exponential-Backoff
 * plus erzwungenes Neuverbinden bei `online`/`visibilitychange`.
 *
 * Events sind bewusst grobkörnig (siehe apps/server/src/events/bus.ts) — der
 * Aufrufer bekommt nur "orders" oder "menu" und ruft seinerseits den ohnehin
 * vorhandenen GET-Endpunkt neu auf. Bei jedem (Wieder-)Verbinden wird
 * zusätzlich einmal beides ausgelöst — deckt sowohl den Erststart als auch
 * "in der Verbindungslücke könnten Events verpasst worden sein" ab, exakt die
 * dokumentierte Reconnect-Strategie (kompletter Refetch statt Events
 * nachzuvollziehen).
 *
 * EINE geteilte Verbindung für die ganze Tab (Ebene 11, echter Bug gefunden
 * beim manuellen Testen des Broadcast-Chats, 2026-08-08): `subscribeToEvents`
 * öffnete früher bei JEDEM Aufruf eine eigene neue `EventSource` --
 * catalog.svelte.ts, connectionStatus.svelte.ts und (seit dem Broadcast-Chat)
 * broadcast.svelte.ts rufen es aber alle unabhängig voneinander auf und
 * lassen ihre Verbindung absichtlich für die ganze Session offen (kein
 * Unsubscribe). Schon 3 dauerhaft offene SSE-Verbindungen PRO TAB, und
 * Browser deckeln HTTP/1.1-Verbindungen pro Origin auf 6 (Chrome) --
 * zwei gleichzeitig offene Tabs (genau der reale Test: "zwei Tabs mit zwei
 * Usern") reichten damit schon aus, um das Limit auszuschöpfen. Jede weitere
 * Anfrage zum selben Origin (z. B. `POST /broadcasts` beim Senden einer
 * Nachricht) blieb dann unbegrenzt in der Warteschlange hängen, ohne
 * Fehlermeldung -- sah aus wie "Senden tut einfach nichts mehr". Jetzt: genau
 * EINE `EventSource` pro Tab, alle Aufrufer teilen sie sich über eine
 * modul-weite Listener-Menge; erst wenn der letzte Abonnent sich abmeldet,
 * wird die Verbindung wirklich geschlossen.
 *
 * Sendet nichts, ist rein lesend — die Bestellung-abschickbar-bleiben-
 * Garantie der Outbox (Ebene 1) hängt an keiner Stelle von dieser Verbindung
 * ab, auch nicht indirekt: `Outbox.createOrder` schreibt lokal nach
 * IndexedDB und kehrt zurück, komplett unabhängig davon, ob SSE gerade
 * verbunden ist oder nicht.
 *
 * Der optionale `onStatusChange` ist der zuverlässigere Ersatz/Ergänzung zu
 * `navigator.onLine` für `connectionStatus.svelte.ts`: `navigator.onLine`
 * erkennt nur "Netzwerk-Interface weg", nicht "WLAN da, Server nicht
 * erreichbar" (auf iOS Safari faktisch nie verlässlich) — eine echte,
 * fehlschlagende Verbindung zu unserem eigenen Server ist das robustere
 * Signal.
 */
type EventListener = (event: ServerEvent) => void;
type StatusListener = (status: ConnectionState) => void;

const eventListeners = new Set<EventListener>();
const statusListeners = new Set<StatusListener>();

let source: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let attempts = 0;
let windowListenersAttached = false;

function dispatch(event: ServerEvent) {
	for (const listener of eventListeners) listener(event);
}

function dispatchStatus(status: ConnectionState) {
	for (const listener of statusListeners) listener(status);
}

/**
 * Rolle dieses Geräts aus der gerade offenen Ansicht (Ebene 11,
 * Geräte-Übersicht). Bewusst aus dem Pfad abgeleitet statt aus einem
 * eigenen Zustand: die Ansicht IST die Rolle, und beides auseinanderlaufen
 * zu lassen wäre eine Fehlerquelle ohne Nutzen.
 */
function aktuelleRolle(): string {
	if (!browser) return 'unbekannt';
	const pfad = window.location.pathname;
	if (pfad.startsWith('/station')) return 'station';
	if (pfad.startsWith('/kasse')) return 'kasse';
	if (pfad.startsWith('/verwaltung')) return 'verwaltung';
	if (pfad.startsWith('/tables') || pfad.startsWith('/my-orders')) return 'bedienung';
	return 'unbekannt';
}

/**
 * Name dieses Geräts für die Übersicht: ein selbst vergebener Gerätename hat
 * Vorrang ("Theke links"), sonst das gerade angemeldete Personal (hands-on
 * gewünscht, 2026-08-13: "ggfs. die zuordnung/ausfindig machen des namens
 * über den angemeldeten namen ... machen?"). Wer an der Ausgabe steht, sucht
 * "Heino", nicht eine Zufallskennung. Woher das Gerät kommt (iPhone, Android)
 * ergänzt der Server aus dem User-Agent, der ohnehin mitkommt.
 */
function gemeldeterName(): string | null {
	return deviceName() ?? session.currentUser ?? null;
}

/** Zuletzt gemeldete Angaben -- ändern sie sich, wird die Verbindung erneuert. */
let gemeldeteRolle = '';
let gemeldeterNameZuletzt: string | null = null;

function verbindungsAdresse(): string {
	const id = deviceId();
	if (!id) return `${apiBase}/events`;
	gemeldeteRolle = aktuelleRolle();
	gemeldeterNameZuletzt = gemeldeterName();
	const params = new URLSearchParams({ deviceId: id, role: gemeldeteRolle });
	if (gemeldeterNameZuletzt) params.set('name', gemeldeterNameZuletzt);
	return `${apiBase}/events?${params.toString()}`;
}

/**
 * Nach einem Ansichtswechsel neu verbinden, damit die Geräte-Übersicht die
 * aktuelle Rolle zeigt. Die Verbindung selbst überlebt clientseitige
 * Navigation -- ohne diesen Anstoß stünde ein Gerät für immer in der Rolle,
 * in der es einmal gestartet ist. Kostet einen Verbindungsaufbau pro
 * Rollenwechsel, und das passiert im Betrieb selten.
 */
export function meldeAnsichtswechsel(): void {
	if (!source || !browser) return;
	if (aktuelleRolle() === gemeldeteRolle && gemeldeterName() === gemeldeterNameZuletzt) return;
	source.close();
	source = null;
	connect();
}

function connect() {
	source = new EventSource(verbindungsAdresse());

	source.onopen = () => {
		attempts = 0;
		telemetrie.live(true);
		dispatchStatus('connected');
		dispatch({ type: 'orders' });
		dispatch({ type: 'menu' });
		dispatch({ type: 'broadcast' });
	};

	source.onmessage = (msg) => {
		try {
			dispatch(JSON.parse(msg.data) as ServerEvent);
		} catch {
			// Kommentarzeilen (": ping"/": connected") lösen kein onmessage aus —
			// nur zur Sicherheit, falls sich das serverseitig mal ändert.
		}
	};

	source.onerror = () => {
		source?.close();
		source = null;
		telemetrie.live(false);
		dispatchStatus('disconnected');
		scheduleReconnect();
	};
}

function scheduleReconnect() {
	// Kein Abonnent mehr da (letzter subscribeToEvents-Aufrufer hat sich schon
	// abgemeldet) -- kann passieren, wenn ein onerror einer bereits
	// geschlossenen alten Verbindung noch nachträglich feuert (der lokale
	// `source`-Verweis ist dann schon `null`, das JS-Objekt selbst behält
	// seinen Handler aber). Sonst würde genau das den ganzen Sinn des
	// Referenzzählens oben unterlaufen und die Verbindung trotz "niemand
	// hört mehr zu" wieder aufleben lassen.
	if (eventListeners.size === 0) return;
	if (reconnectTimer) return;
	const delay = Math.min(BACKOFF_BASE_MS * 2 ** attempts, BACKOFF_MAX_MS);
	attempts += 1;
	reconnectTimer = setTimeout(() => {
		reconnectTimer = null;
		connect();
	}, delay);
}

function forceReconnect() {
	if (reconnectTimer) {
		clearTimeout(reconnectTimer);
		reconnectTimer = null;
	}
	attempts = 0;
	source?.close();
	source = null;
	connect();
}

/**
 * Nur erzwingen, wenn die Verbindung tatsächlich nicht (mehr) offen ist --
 * sonst reißt jeder bloße Tab-/Fenster-Wechsel eine völlig gesunde
 * Verbindung unnötig neu auf (real beobachtet: Dutzende Reconnects in
 * wenigen Minuten trotz durchgehend derselben Seite, jeder mit vollem
 * TCP+TLS-Handshake UND dem onopen-Refetch von Menü/Bestellungen --
 * hands-on gemeldet als "träge Demo", per Caddy-Log auf dieses Muster
 * zurückgeführt, 2026-08-07). `EventSource.OPEN` heißt: Verbindung steht
 * und empfängt bereits, `CONNECTING` heißt: ein Reconnect läuft schon
 * (z. B. der reguläre Backoff) -- in beiden Fällen nichts zu tun.
 */
function onVisible() {
	if (document.visibilityState !== 'visible') return;
	if (source && source.readyState !== EventSource.CLOSED) return;
	forceReconnect();
}

export function subscribeToEvents(onEvent: EventListener, onStatusChange?: StatusListener): () => void {
	if (!browser) return () => {};

	eventListeners.add(onEvent);
	if (onStatusChange) statusListeners.add(onStatusChange);

	if (!windowListenersAttached) {
		windowListenersAttached = true;
		window.addEventListener('online', forceReconnect);
		document.addEventListener('visibilitychange', onVisible);
	}

	if (!source) connect();
	// Steht die Verbindung schon (CONNECTING oder OPEN), wenn dieser Abonnent
	// dazukommt, bekommt er bewusst KEINEN sofortigen Nachlade-Ruf hier --
	// jeder bisherige Aufrufer (catalog.svelte.ts, PaymentDialog.svelte, ...)
	// lädt seinen Anfangszustand ohnehin selbst und unabhängig von SSE (siehe
	// dort). Ein hier zusätzlich ausgelöster, davon unabhängiger zweiter
	// Ladevorgang lief real gegen den ersten: bei PaymentDialog konnte der
	// eigene load() beim Öffnen noch laufen, während der Nutzer schon "Alles
	// auswählen" antippte -- kam der eigentlich überflüssige zweite Ladevorgang
	// (ausgelöst durch genau diesen sofortigen Replay) DANACH zurück, setzte er
	// die gerade getroffene Auswahl kommentarlos wieder auf 0 zurück (hands-on
	// gemeldet, 2026-08-08, beim Testen des Broadcast-Chats über zwei Tabs
	// gefunden -- ein Nachrichten-Feature deckte einen SSE-Bug auf, keine
	// Verbindung zueinander inhaltlich). Wer wirklich sofort den aktuellen
	// Stand braucht, ruft seinen eigenen GET-Endpunkt selbst auf, statt sich
	// auf das erste SSE-Event zu verlassen -- ein reiner "es gab eine
	// Änderung"-Kanal für alles danach reicht.

	return () => {
		eventListeners.delete(onEvent);
		if (onStatusChange) statusListeners.delete(onStatusChange);

		if (eventListeners.size === 0) {
			if (reconnectTimer) {
				clearTimeout(reconnectTimer);
				reconnectTimer = null;
			}
			source?.close();
			source = null;
			windowListenersAttached = false;
			window.removeEventListener('online', forceReconnect);
			document.removeEventListener('visibilitychange', onVisible);
		}
	};
}
