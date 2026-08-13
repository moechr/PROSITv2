<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate, preloadCode } from '$app/navigation';
	import { meldeAnsichtswechsel } from '$lib/sse';
	import '$lib/styles/tokens.css';
	import ConnectionBanner from '$lib/components/ConnectionBanner.svelte';
	import BroadcastToast from '$lib/components/BroadcastToast.svelte';
	import { broadcast } from '$lib/broadcast.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { connectionStatus } from '$lib/connectionStatus.svelte';
	import { theme } from '$lib/theme.svelte';

	let { children } = $props();

	// Noch vor onMount (also so früh wie möglich, kein zusätzlicher
	// Render-Frame mit falschem Farbschema): setzt bei Bedarf sofort
	// data-theme, bevor überhaupt etwas sichtbar wird -- diese App rendert
	// ohnehin komplett clientseitig (ssr=false), es gibt also kein
	// serverseitig vorgerendertes Markup, das kurz "falsch" aufblitzen könnte.
	theme.init();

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
		document.addEventListener('gesturestart', preventGesture, { passive: false });
		document.addEventListener('gesturechange', preventGesture, { passive: false });
		document.addEventListener('touchmove', preventPinchMove, { passive: false });

		connectionStatus.init();
		catalog.init();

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
		import('virtual:pwa-register').then(({ registerSW }) =>
			registerSW({
				immediate: true,
				/**
				 * Von selbst nach neuen Ständen sehen (hands-on gemeldet,
				 * 2026-08-13: "die app ist nun so super persistent, dass ich diese
				 * komplett schließen und öffnen musste"). Ohne diesen Anstoß prüft
				 * ein Browser erst beim nächsten echten Seitenaufruf -- und den gibt
				 * es auf einem Gerät, das tagelang offen im Kioskmodus steht, nie.
				 *
				 * Zusätzlich beim Aufwachen: genau dann kommt ein Tablet aus dem
				 * Standby zurück, und genau dann fällt auf, dass es alt ist.
				 */
				onRegisteredSW(_url, registrierung) {
					if (!registrierung) return;
					const pruefen = () => registrierung.update().catch(() => {});
					setInterval(pruefen, 15 * 60 * 1000);
					document.addEventListener('visibilitychange', () => {
						if (document.visibilityState === 'visible') pruefen();
					});
				}
			})
		);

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
	afterNavigate(() => meldeAnsichtswechsel());
</script>

<ConnectionBanner />
<BroadcastToast />
{@render children()}
