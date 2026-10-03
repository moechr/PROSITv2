<script lang="ts">
	import { onMount } from 'svelte';
	import RundgangOverlay from '$lib/components/RundgangOverlay.svelte';
	import SoldOutAlert from '$lib/components/SoldOutAlert.svelte';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import { rundgang } from '$lib/rundgang/rundgang.svelte';
	import { waiterHistory } from '$lib/waiterHistory.svelte';
	import { initWakeLock } from '$lib/wakeLock';

	let { children } = $props();

	// connectionStatus.init() läuft inzwischen im Root-Layout (Ebene 1: auch
	// die Login-Ansicht braucht den Banner), hier nur noch das, was
	// tatsächlich Bedienung-spezifisch ist.
	onMount(() => {
		outbox.init();
		waiterHistory.init();
		// Ein laufender Rundgang überlebt das Neuladen der Seite (sessionStorage,
		// siehe rundgang.svelte.ts) -- hier wird er wieder aufgenommen. Hier und
		// nicht im Wurzel-Layout: Alle seine Schritte stehen in der Bedienung.
		rundgang.init();

		/**
		 * Markiert, dass GERADE die Bedienung offen ist -- nur dann darf das
		 * Dokument festgesetzt werden (siehe `.bedienung-fest` im CSS unten).
		 *
		 * Warum eine Klasse und nicht einfach `:global(html[data-standalone])`
		 * allein: Component-CSS wird gebündelt ausgeliefert und bleibt nach dem
		 * Wegnavigieren geladen. Eine Regel, die `body` festsetzt, würde sonst
		 * in der Verwaltung weiterwirken -- und die muss scrollen. Die Klasse
		 * verschwindet beim Verlassen der Route und macht die Regel damit
		 * zuverlässig wirkungslos.
		 */
		document.documentElement.classList.add('bedienung-fest');

		const wakeLockAufraeumen = initWakeLock();
		return () => {
			document.documentElement.classList.remove('bedienung-fest');
			wakeLockAufraeumen();
		};
	});

</script>

<div class="shell">
	<div class="content">
		{@render children()}
	</div>
</div>

<SoldOutAlert />

<!-- Der geführte Rundgang (Migration 0051). Liegt über ALLEN drei
     Bedienungs-Seiten, weil er über sie hinwegführt -- deshalb hier im
     Layout und nicht in einer der Seiten. Zeigt nichts an, solange keiner
     läuft. -->
<RundgangOverlay />

<style>
	.shell {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
		/* Kein Bottom-Nav mehr (hands-on gemeldet, per Screenshot aus der
		   Schnellsuche: "Tische"/"Bestellungen" fraßen sehr viel Platz --
		   "Bestellungen" ging im Status-Knopf jeder Tisch-Seite bzw. einem
		   neuen Kopf-Knopf auf der Tischliste auf, siehe dort). Der NAME bleibt
		   trotzdem bestehen: LineEditor/ServerLineEditor/MixSheet/PaymentDialog/
		   ErsatzSheet/der Warenkorb-Drawer/ProduktSchnellsuche docken alle über
		   `var(--bottom-nav-total-height, ...)` "über der Nav" an -- ohne die
		   Variable bräuchte jede dieser Stellen eine eigene Änderung. Jetzt
		   nur noch die Aussparung selbst (Home-Indicator-Streifen). */
		--bottom-nav-total-height: var(--safe-bottom);
	}

	.content {
		flex: 1;
		/* Sicherheitsabstand zum unteren Bildschirmrand (Home-Indicator) --
		   ohne fixe Nav mehr braucht es keine Nav-Höhe einzurechnen. */
		padding-bottom: calc(var(--bottom-nav-total-height) + var(--space-4));
	}

	/*
	 * Startbildschirm-Modus: die Seite steht fest, gescrollt wird nur noch
	 * INNERHALB der jeweiligen Ansicht (deren `.scroll-region`). Damit gehört
	 * der graue Scroll-Indikator genau dem Bereich, der auch wirklich scrollt,
	 * statt über den festen Kopf und hinter die Leiste zu laufen (hands-on
	 * gemeldet, 2026-08-29: "die scrolleiste ist auch ausserhalb des bereichs
	 * in dem überhaupt gescrollt wird").
	 *
	 * Bewusst NUR hier und nicht generell: Im Safari-Tab hängt das Einklappen
	 * der Browser-Leisten daran, dass das DOKUMENT scrollt. Genau daran ist
	 * der erste Anlauf gescheitert (Commit 6dfbb9e, zurückgenommen mit
	 * 10379c7): Safaris Leisten blieben dauerhaft stehen und die untere
	 * Adressleiste lag über der Bedienleiste, "Tische" war nicht mehr
	 * antippbar. Vom Startbildschirm gestartet gibt es diese Leisten gar
	 * nicht -- dort ist die Ursache des damaligen Fehlers strukturell weg.
	 *
	 * `.content` gibt seine Reserve unten ab: die trägt jetzt die
	 * `.scroll-region` der Ansicht, sonst läge sie doppelt an.
	 */
	/*
	 * Das Dokument selbst festsetzen, nicht nur "nichts zu scrollen" lassen
	 * (hands-on gemeldet, 2026-08-29: "der sticky head ist aber noch nicht
	 * festgetackert ... das gesamte fenster kann verschoben werden").
	 *
	 * `.shell` bildschirmhoch zu machen reicht dafür NICHT: iOS lässt das
	 * Dokument trotzdem am Gummiband mitziehen, sobald eine Geste auf einer
	 * nicht scrollbaren Fläche beginnt -- der Kopf wandert dann mit, obwohl es
	 * gar nichts zu scrollen gibt. `overscroll-behavior` allein hilft hier
	 * ebenfalls nicht zuverlässig. Ein festgesetzter `body` schon: was
	 * `position: fixed` ist, kann nicht mitgezogen werden.
	 *
	 * Die `.bedienung-fest`-Klasse (gesetzt/entfernt in onMount oben) ist
	 * dabei kein Beiwerk: ohne sie wirkte diese Regel nach dem Wegnavigieren
	 * weiter und würde die Verwaltung unscrollbar machen.
	 */
	:global(html[data-standalone].bedienung-fest),
	:global(html[data-standalone].bedienung-fest body) {
		overflow: hidden;
		overscroll-behavior: none;
	}

	:global(html[data-standalone].bedienung-fest body) {
		position: fixed;
		inset: 0;
		display: flex;
		flex-direction: column;
		/*
		 * Flex-Spalte, damit ein Geschwister VOR der Shell (der
		 * Verbindungs-Streifen aus dem Root-Layout, ConnectionBanner.svelte)
		 * seinen Platz bekommt und die Shell entsprechend schrumpft, statt
		 * die Bedienleiste unten aus dem Bild zu drücken (hands-on gemeldet,
		 * 2026-08-29: "die verbindung instabil meldung ... schiebt nun auch
		 * die bottom-nav raus").
		 *
		 * Der `display: contents`-Wrapper aus app.html erzeugt selbst keine
		 * Box -- Streifen und `.shell` werden dadurch direkt zu Flex-Kindern
		 * von `body`, ohne dass dort etwas angepasst werden müsste.
		 */
	}

	:global(html[data-standalone]) .shell {
		/* `100%` (also: genau so hoch wie der oben festgesetzte `body`) statt
		   `100dvh` -- hands-on gemeldet (2026-08-29): "das bottom-nav ist nun
		   halb abgeschnitten". `100dvh` ist auf iOS im Startbildschirm-Modus
		   mit `viewport-fit=cover` nicht verlässlich deckungsgleich mit der
		   tatsächlich sichtbaren Fläche; war die Shell auch nur ein paar Pixel
		   zu hoch, rutschte die Leiste als letztes Kind unten heraus. `body`
		   ist durch `position: fixed; inset: 0` per Definition exakt der
		   sichtbare Bereich -- daran gemessen kann nichts mehr überstehen. */
		/*
		 * `flex: 1` statt `height: 100%`: `body` ist jetzt eine Flex-Spalte
		 * (s. o.), damit der Verbindungs-Streifen davor seinen Platz bekommen
		 * kann. `height: 100%` würde die volle Body-Höhe beanspruchen und den
		 * Streifen wieder nach unten hinausdrücken -- `flex: 1` nimmt genau
		 * den Rest.
		 */
		flex: 1;
		/*
		 * `min-height` MUSS hier zurückgenommen werden: die Grundregel oben
		 * setzt `min-height: 100vh`, und `min-height` schlägt `height`. Auf
		 * iOS ist `100vh` die GROSSE Variante der Viewport-Höhe (rechnet
		 * Browser-/Systemleisten heraus, als wären sie eingeklappt) -- also
		 * mehr als der `body`, an dem wir uns hier messen. Die Shell wurde
		 * dadurch höher als der sichtbare Bereich und schob die Leiste als
		 * letztes Kind unten hinaus (hands-on gemeldet, 2026-08-29: "die
		 * buttons unten sind abgeschnitten"). In Chromium sind beide Werte
		 * gleich, deshalb war davon in den Tests nichts zu sehen.
		 */
		min-height: 0;
		overflow: hidden;
	}

	:global(html[data-standalone]) .content {
		min-height: 0;
		overflow: hidden;
		padding-bottom: 0;
	}

</style>
