<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate, goto, preloadCode } from '$app/navigation';
	import { meldeAnsichtswechsel } from '$lib/sse';
	import '$lib/styles/tokens.css';
	import ConnectionBanner from '$lib/components/ConnectionBanner.svelte';
	import HaBanner from '$lib/components/HaBanner.svelte';
	import InstanzMarkierung from '$lib/components/InstanzMarkierung.svelte';
	import Bildschirmtastatur from '$lib/components/Bildschirmtastatur.svelte';
	import BroadcastToast from '$lib/components/BroadcastToast.svelte';
	import { broadcast } from '$lib/broadcast.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { connectionStatus } from '$lib/connectionStatus.svelte';
	import { haStatus } from '$lib/haStatus.svelte';
	import { kiosk } from '$lib/kiosk.svelte';
	import { i18n } from '$lib/i18n/index.svelte';
	import { session } from '$lib/session.svelte';
	import { theme } from '$lib/theme.svelte';
	import { telemetrie } from '$lib/telemetrie';
	import { telemetrieStarten } from '$lib/telemetrieStart';
	import { festgefahrenesUpdateHeilen, starteUpdateWache, updateVersuchMerken } from '$lib/appUpdate';

	let { children } = $props();

	// So früh wie möglich, damit auch Fehler beim Start im Protokoll landen.
	telemetrieStarten();

	// Noch vor onMount (also so früh wie möglich, kein zusätzlicher
	// Render-Frame mit falschem Farbschema): setzt bei Bedarf sofort
	// data-theme, bevor überhaupt etwas sichtbar wird -- diese App rendert
	// ohnehin komplett clientseitig (ssr=false), es gibt also kein
	// serverseitig vorgerendertes Markup, das kurz "falsch" aufblitzen könnte.
	theme.init();
	// Dieselbe Überlegung für die persönliche Schriftgröße (Ebene 11,
	// session.svelte.ts) -- der Wert selbst ist schon synchron aus
	// localStorage geladen (wie `session.token`/`allowedViews`), hier wird er
	// nur noch aufs DOM angewendet.
	session.wendeFontScaleAn();

	// Das `lang`-Attribut folgt der gültigen Sprache (fest stand hier "de"):
	// Screenreader lesen danach vor, und der Browser trennt Wörter danach --
	// ein englischer Text mit deutscher Aussprache wäre unverständlich.
	$effect(() => {
		document.documentElement.lang = i18n.sprache;
	});

	// Pinch-to-Zoom zusätzlich zur viewport-meta (app.html) unterdrücken --
	// die meta-Einstellung allein wird v. a. von iOS Safari nur
	// unzuverlässig respektiert. `gesturestart`/`gesturechange` sind
	// Safari-eigene Events für die Zwei-Finger-Geste; der touchmove-Handler
	// deckt den Rest ab (>1 gleichzeitiger Kontaktpunkt = Pinch-Versuch).
	// Muss `passive: false` sein, sonst greift `preventDefault()` nicht.
	function preventGesture(event: Event) {
		event.preventDefault();
	}
	function preventPinchMove(event: TouchEvent) {
		if (event.touches.length > 1) event.preventDefault();
	}

	// App-weit statt nur in (bedienung): die Login-Ansicht braucht die
	// Stationsliste bereits fürs Springen zu /station/:id, und ein
	// gescheiterter Login/Katalog-Ladeversuch ohne Verbindung soll nicht mehr
	// stillschweigend passieren (Backlog: "kein Hinweis beim Anmelden
	// offline", v. a. auf iOS beobachtet) -- ConnectionBanner lief bisher nur
	// im (bedienung)-Layout, hatte also für die Login-Ansicht (außerhalb
	// dieser Route-Gruppe) gar keinen Slot.
	onMount(() => {
		/**
		 * Markiert am <html>, ob die App vom Startbildschirm aus läuft (also
		 * ohne jede Browser-Leiste) -- das entscheidet über das Scroll-Modell
		 * der Bedienung, siehe (bedienung)/+layout.svelte.
		 *
		 * Warum ein Attribut und keine reine `@media (display-mode: ...)`-
		 * Regel: `navigator.standalone` ist auf iOS das verlässliche Signal
		 * (die App startet dort über `apple-mobile-web-app-capable`, nicht
		 * über das Manifest), und ältere iOS-Versionen melden `display-mode`
		 * nicht zuverlässig. Zweiter, ebenso wichtiger Grund: ein Attribut
		 * lässt sich im Test beidseitig erzwingen -- `display-mode` kann
		 * Playwright nicht emulieren, der Standalone-Fall wäre also gar nicht
		 * prüfbar. Genau das hat beim ersten Anlauf gefehlt und den Fehler
		 * erst auf dem Gerät auffliegen lassen.
		 */
		const standalone =
			(navigator as Navigator & { standalone?: boolean }).standalone === true ||
			window.matchMedia('(display-mode: standalone)').matches ||
			window.matchMedia('(display-mode: fullscreen)').matches;
		if (standalone) document.documentElement.dataset.standalone = '';

		document.addEventListener('gesturestart', preventGesture, { passive: false });
		document.addEventListener('gesturechange', preventGesture, { passive: false });
		document.addEventListener('touchmove', preventPinchMove, { passive: false });

		// Zuerst: Ob das ein Stationsdisplay ist, entscheidet ueber Zeiger und
		// Bildschirmtastatur -- beides soll schon beim allerersten Bild stimmen
		// (siehe kiosk.svelte.ts).
		kiosk.init();
		connectionStatus.init();
		catalog.init();
		// Redundanz-Lage des Verbunds (Ebene 10) -- siehe haStatus.svelte.ts:
		// meldet, wenn nach einem Failover die Reserve fehlt. Auf einem
		// Einzelserver (Demo, Werkbank) bleibt das dauerhaft still.
		haStatus.init();

		// App-weit wie catalog/connectionStatus oben (Ebene 11, Backlog:
		// Broadcast-Chat/Inbox) -- der ungelesen-Badge auf dem Menü-Icon soll
		// schon vor dem ersten Öffnen des Menüs stimmen.
		broadcast.init();
		broadcast.load();

		// Service-Worker-Registrierung (Ebene 9): @vite-pwa/sveltekit injiziert
		// das übliche <svelte:head>-Manifest-Link-Tag NICHT automatisch -- und
		// bei dieser App (siehe +layout.ts: `export const ssr = false`, bewusst
		// rein clientseitig gerendert) würde serverseitiges <svelte:head>
		// ohnehin nie im ersten Response landen. Die Registrierung selbst ist
		// aber reiner Client-Code und läuft hier unabhängig davon ganz normal;
		// das Manifest-Link-Tag selbst steht deshalb statisch in app.html statt
		// dynamisch injiziert zu werden.
		/**
		 * Von selbst aktuell bleiben (hands-on gewünscht, 2026-08-14: "kann die
		 * app nicht bei verbindung mit dem server selber abprüfen, ob eine neue
		 * version vorliegt und diese dann laden?").
		 *
		 * Ohne eigenen Anstoß prüft ein Browser erst beim nächsten echten
		 * Seitenaufruf -- und den gibt es auf einem Gerät, das tagelang im
		 * Kioskmodus offen steht, nie. Angestoßen wird deshalb bei
		 * zurückkehrender Verbindung, beim Aufwachen und im Intervall; das
		 * Neuladen selbst wartet auf einen Moment, in dem niemand mitten in
		 * einer Eingabe ist (siehe appUpdate.ts).
		 */
		import('virtual:pwa-register').then(({ registerSW }) => {
			let standBereit: (() => void) | null = null;

			const neuLaden = registerSW({
				immediate: true,
				onNeedRefresh() {
					// Der neue Stand liegt fertig auf dem Gerät und wartet.
					standBereit?.();
				},
				onRegisteredSW(_url, registrierung) {
					if (!registrierung) return;
					standBereit = starteUpdateWache({
						pruefen: () => void registrierung.update().catch(() => {}),
						anwenden: () => {
							// Festhalten, von welchem Stand aus -- kommt danach dieselbe
							// Kennung zurück, hat der Service Worker den alten Stand
							// weitergereicht und `festgefahrenesUpdateHeilen()` greift
							// beim nächsten Start ein.
							updateVersuchMerken();
							void neuLaden(true);
						}
					});
					// Ein Stand, der schon vor dem Start dieser Wache bereitlag.
					if (registrierung.waiting) standBereit();
				}
			});

			void festgefahrenesUpdateHeilen();
		});

		// SvelteKit lädt den JS-Code jeder Route erst beim ersten Aufruf nach
		// (im Dev-Server sichtbar, aber ohne Service-Worker-Precache genauso im
		// Produktionsbuild) — bricht das WLAN, bevor eine Route in dieser
		// Sitzung je besucht wurde, schlägt die Navigation dorthin mit einem
		// harten "500 Internal Error" fehl, obwohl Outbox und Katalog-Cache die
		// App sonst offlinefähig machen. Alle Routen direkt beim Start
		// vorladen schließt genau diese Lücke, unabhängig davon, welche Rolle
		// zuerst dran ist oder welchen Tisch die Bedienung zuerst öffnet — die
		// Platzhalter-IDs lösen nur den Routen-Code auf, laden keine echten
		// Daten. Ergänzt (nicht ersetzt) den Service-Worker-Precache oben: der
		// Precache deckt den kompletten Kaltstart ab (App-Shell inkl. HTML),
		// dieser Vorlade-Mechanismus greift zusätzlich sofort nach dem
		// Erststart, noch bevor der Service Worker sich das erste Mal aktiviert
		// hat.
		for (const path of ['/tables', '/tables/preload', '/my-orders', '/station', '/station/preload']) {
			preloadCode(path).catch(() => {});
		}
	});

	// Nach jedem Ansichtswechsel die Rolle dieses Geräts neu melden
	// (Geräte-Übersicht, Ebene 11). Die SSE-Verbindung überlebt clientseitige
	// Navigation -- ohne diesen Anstoß stünde ein Gerät für immer in der
	// Rolle, in der es gestartet ist.
	afterNavigate(({ to }) => {
		meldeAnsichtswechsel();
		telemetrie.ansicht(to?.route.id ?? null);
	});

	/**
	 * Ohne Anmeldung keine Ansicht (hands-on gemeldet 2026-12-03): Auf dem
	 * iPhone startet die zum Startbildschirm hinzugefügte App mit LEEREM
	 * Speicher, aber an der Adresse, die beim Hinzufügen offen war (iOS nimmt
	 * die aktuelle Seite, nicht `start_url`) -- also mitten im Tisch. Die
	 * Seite lud, man konnte bestellen, und erst der Server lehnte ab: die
	 * Bestellung hing als "wartet auf Anmeldung", ohne dass vorher irgendwas
	 * nach Anmeldung gefragt hätte.
	 *
	 * Geprüft wird nur, ob überhaupt jemand angemeldet ist bzw. eine echte
	 * Person (staffId) ohne Token dasteht -- ob das Token noch GÜLTIG ist,
	 * weiß nur der Server, und offline muss ein vorhandenes Token reichen.
	 * Die Freitext-Anmeldung ohne Personalliste (kein staffId) bleibt offen.
	 */
	afterNavigate(({ to }) => {
		if (!to || to.url.pathname === '/') return;
		if (!session.currentUser || (session.staffId && !session.token)) {
			goto('/', { replaceState: true });
		}
	});
</script>

<!-- Über dem Verbindungs-Streifen: Der hier meldet einen Zustand, der NICHT
     von selbst weggeht und jemanden erfordert -- der darunter einen, der sich
     meist von selbst erledigt. -->
<!-- Ganz oben: Übung/Demo/Entwicklung statt Festbetrieb (Feedback
     Weihnachtsfeier 2026-12-19) -- vor allem anderen, weil es entscheidet, ob
     irgendetwas hier überhaupt in der Küche ankommt. -->
<InstanzMarkierung />
<HaBanner />
<ConnectionBanner />
<BroadcastToast />
<Bildschirmtastatur />
{@render children()}
