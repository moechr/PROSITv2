<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import type { TextSchluessel } from '$lib/i18n/de';
	import { connectionStatus } from '$lib/connectionStatus.svelte';

	/**
	 * Grün/rote Verbindungs-Notch, seit 2026-08-25 mit kurzem erklärendem
	 * Text bei Offline statt nur einem stummen Punkt (hands-on: "der
	 * rote/grüne punkt ggfs in allen betroffenen ansichten mit der offline
	 * warnung kominieren? wenn offline, dann den erklärenden text dazu? so
	 * dass es in jedem fall platz hat").
	 *
	 * Ausgelöst durch den Vorfall direkt davor: der Zahldialog
	 * (PaymentDialog.svelte) ist ein blickdichtes Vollbild-Sheet und verdeckt
	 * damit den globalen Verbindungs-Hinweisstreifen (ConnectionBanner.svelte,
	 * rendert nur im Root-Layout, dahinter) komplett -- ohne eigenes Signal
	 * dort sah die Bedienung im Fehlerfall nur eine unerklärte "Failed to
	 * fetch"-Meldung, ohne zu wissen, DASS das Gerät gerade offline ist.
	 *
	 * Eigene Komponente statt weiterhin in AppMenuButton.svelte dupliziert:
	 * die Topbars UND vollflächige Sheets ohne eigene Topbar (PaymentDialog,
	 * ProductEditor) brauchen dasselbe Signal, aber nicht zwingend den
	 * Menü-Button drumherum. Immer nur der Punkt allein wechselt seine
	 * Breite nicht zwischen online/offline (kein Layout-Sprung); der Text
	 * kommt nur bei Offline dazu -- genau dann, wenn er gebraucht wird.
	 */
	/**
	 * Drei Stufen statt zwei (hands-on gewünscht, 2026-08-29/30): Grün, Orange
	 * für "wackelt gerade", Rot für "eindeutig weg". Orange ist der leise
	 * Kanal -- kurze Aussetzer sollen SICHTBAR sein, ohne dass deshalb ein
	 * Streifen aufgeht und Platz beansprucht (der kommt erst, wenn die
	 * Störung anhält, siehe `bannerFaellig` in connectionStatus.svelte.ts).
	 *
	 * Sekündlich neu bewertet: `stufe()` hängt an Zeitschwellen, ohne Ticker
	 * bliebe der Punkt sonst auf dem Stand des letzten Zustandswechsels stehen.
	 */
	let now = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});
	let stufe = $derived(connectionStatus.stufe(now));

	/**
	 * `compact` (hands-on gewünscht, 2026-09-01: "zum 'offline' text an den
	 * stellen wo platz ist ... ein 'online' dazu und noch einen passenden
	 * text für orange") -- Standard AUS: Grün/Orange bekommen jetzt ebenfalls
	 * ein Wort, nicht nur Rot. Die drei Einbindungen mit wenig umgebendem
	 * Platz (AppMenuButton -- jede Topbar teilt sich die Zeile mit
	 * Menü-Icon/Broadcast-Punkt; PaymentDialog -- Kopfzeile neben dem
	 * Schließen-Kreuz) setzen `compact` weiterhin explizit, damit dort beim
	 * genau DIESEM Umbau kein neuer Layout-Sprung entsteht -- die ursprüngliche
	 * Begründung dafür (keine Breitenänderung zwischen online/offline) gilt in
	 * diesen beiden engen Stellen unverändert weiter. Nur die ruhige,
	 * alleinstehende Statuszeile der Anmeldeseite bekommt den vollen Text.
	 */
	let { compact = false }: { compact?: boolean } = $props();

	// Schlüssel statt fertiger Texte -- übersetzt wird erst beim Anzeigen,
	// damit ein Sprachwechsel auch den gerade sichtbaren Punkt erreicht.
	const beschriftung: Record<typeof stufe, TextSchluessel> = {
		ok: 'verbindung.titel.ok',
		instabil: 'verbindung.titel.instabil',
		gestoert: 'verbindung.titel.gestoert'
	};

	const wort: Record<typeof stufe, TextSchluessel> = {
		ok: 'verbindung.wort.ok',
		instabil: 'verbindung.wort.instabil',
		gestoert: 'verbindung.wort.gestoert'
	};

	const aria: Record<typeof stufe, TextSchluessel> = {
		ok: 'verbindung.aria.ok',
		instabil: 'verbindung.aria.instabil',
		gestoert: 'verbindung.aria.gestoert'
	};

	// Im knappen Modus (siehe oben) bleibt es beim bisherigen Verhalten: nur
	// Rot bekommt ein Wort dazu, Grün/Orange bleiben reiner Punkt.
	let zeigeWort = $derived(!compact || stufe === 'gestoert');
</script>

<span class="notch-group">
	<span
		class="status-notch {stufe}"
		role="status"
		aria-label={t(aria[stufe])}
		title={t(beschriftung[stufe])}
	></span>
	{#if zeigeWort}
		<span class="notch-label {stufe}">{t(wort[stufe])}</span>
	{/if}
</span>

<style>
	.notch-group {
		display: inline-flex;
		align-items: center;
		gap: 0.35em;
		flex-shrink: 0;
	}

	.status-notch {
		/* px statt rem (vorher 0.7rem): ein Statuspunkt wird mit größerer
		   Schrift nicht besser lesbar, nur die Kopfzeile breiter (2026-11-17). */
		width: 11px;
		height: 11px;
		border-radius: 999px;
		background: var(--color-crit);
		box-shadow: 0 0 0 2px var(--color-surface);
		flex-shrink: 0;
	}

	.status-notch.ok {
		background: var(--color-ok);
	}

	/* Dritte Ampelfarbe für "wackelt gerade" (hands-on gewünscht,
	   2026-08-29/30) -- bewusst dieselbe Warnfarbe wie der frühere dezente
	   Streifen, damit derselbe Zustand nicht plötzlich anders aussieht, nur
	   weil er jetzt am Punkt statt im Streifen hängt. */
	.status-notch.instabil {
		background: var(--color-warn);
	}

	/* Schnelles Pulsieren nur bei "eindeutig weg" (hands-on gewünscht,
	   2026-09-03: "Wenn offline, kann der rote Punkt dann auch schnell
	   pulsieren?") -- Grün/Orange bleiben ruhig, das ist kein Alarmzustand.
	   `prefers-reduced-motion` ist bereits global in tokens.css abgedeckt
	   (Animationen dort komplett deaktiviert), hier keine eigene Ausnahme
	   nötig. */
	.status-notch.gestoert {
		background: var(--color-crit);
		animation: notch-pulse 0.8s ease-in-out infinite;
	}

	@keyframes notch-pulse {
		0%,
		100% {
			opacity: 1;
		}
		50% {
			opacity: 0.35;
		}
	}

	/* Farbe allein ist im Sonnenlicht am Zelt nicht immer verlässlich zu
	   unterscheiden (gleiche Überlegung wie in ConnectionBanner.svelte) --
	   deshalb zusätzlich als Wort, nicht nur als title/aria-label. Farbe
	   folgt derselben Ampel wie der Punkt (siehe .status-notch oben), damit
	   Wort und Punkt nie Unterschiedliches behaupten. */
	.notch-label {
		font-size: 0.75rem;
		font-weight: 700;
		white-space: nowrap;
	}

	.notch-label.ok {
		color: var(--color-ok);
	}

	.notch-label.instabil {
		color: var(--color-warn);
	}

	.notch-label.gestoert {
		color: var(--color-crit);
	}
</style>
