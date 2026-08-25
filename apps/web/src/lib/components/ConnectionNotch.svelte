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
	let online = $derived(connectionStatus.online && connectionStatus.sseConnected);
</script>

<span class="notch-group">
	<span
		class="status-notch"
		class:online
		role="status"
		aria-label={online ? 'Verbindung zum Server: online' : 'Verbindung zum Server: offline'}
		title={online ? 'Verbindung zum Server steht' : 'Keine Verbindung zum Server'}
	></span>
	{#if !online}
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

	.status-notch.online {
		background: var(--color-ok);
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
