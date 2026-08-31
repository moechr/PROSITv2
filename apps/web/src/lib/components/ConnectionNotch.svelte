<script lang="ts">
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

	const beschriftung: Record<typeof stufe, string> = {
		ok: 'Verbindung zum Server steht',
		instabil: 'Verbindung wackelt gerade -- wird automatisch weiterversucht',
		gestoert: 'Keine Verbindung zum Server'
	};
</script>

<span class="notch-group">
	<span
		class="status-notch {stufe}"
		role="status"
		aria-label="Verbindung zum Server: {stufe === 'ok' ? 'online' : stufe === 'instabil' ? 'instabil' : 'offline'}"
		title={beschriftung[stufe]}
	></span>
	{#if stufe === 'gestoert'}
		<span class="notch-label">Offline</span>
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
		width: 0.7rem;
		height: 0.7rem;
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

	.status-notch.gestoert {
		background: var(--color-crit);
	}

	/* Farbe allein ist im Sonnenlicht am Zelt nicht immer verlässlich zu
	   unterscheiden (gleiche Überlegung wie in ConnectionBanner.svelte) --
	   deshalb zusätzlich als Wort, nicht nur als title/aria-label. */
	.notch-label {
		font-size: 0.75rem;
		font-weight: 700;
		color: var(--color-crit);
		white-space: nowrap;
	}
</style>
