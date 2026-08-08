import { browser } from '$app/environment';
import { apiBase } from './api';

export type ServerEvent = { type: 'orders' } | { type: 'menu' } | { type: 'broadcast' };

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
export type ConnectionState = 'connected' | 'disconnected';

export function subscribeToEvents(
	onEvent: (event: ServerEvent) => void,
	onStatusChange?: (status: ConnectionState) => void
): () => void {
	if (!browser) return () => {};

	let source: EventSource | null = null;
	let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	let attempts = 0;
	let stopped = false;

	function connect() {
		if (stopped) return;
		source = new EventSource(`${apiBase}/events`);

		source.onopen = () => {
			attempts = 0;
			onStatusChange?.('connected');
			onEvent({ type: 'orders' });
			onEvent({ type: 'menu' });
			onEvent({ type: 'broadcast' });
		};

		source.onmessage = (msg) => {
			try {
				onEvent(JSON.parse(msg.data) as ServerEvent);
			} catch {
				// Kommentarzeilen (": ping"/": connected") lösen kein onmessage aus —
				// nur zur Sicherheit, falls sich das serverseitig mal ändert.
			}
		};

		source.onerror = () => {
			source?.close();
			source = null;
			onStatusChange?.('disconnected');
			scheduleReconnect();
		};
	}

	function scheduleReconnect() {
		if (stopped || reconnectTimer) return;
		const delay = Math.min(BACKOFF_BASE_MS * 2 ** attempts, BACKOFF_MAX_MS);
		attempts += 1;
		reconnectTimer = setTimeout(() => {
			reconnectTimer = null;
			connect();
		}, delay);
	}

	function forceReconnect() {
		if (stopped) return;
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

	connect();
	window.addEventListener('online', forceReconnect);
	document.addEventListener('visibilitychange', onVisible);

	return () => {
		stopped = true;
		if (reconnectTimer) clearTimeout(reconnectTimer);
		source?.close();
		window.removeEventListener('online', forceReconnect);
		document.removeEventListener('visibilitychange', onVisible);
	};
}
