<script lang="ts">
	import { broadcast } from '$lib/broadcast.svelte';
	import { connectionStatus } from '$lib/connectionStatus.svelte';
	import SettingsSheet from './SettingsSheet.svelte';

	/**
	 * Menü-Icon + Verbindungsnotch, überall an derselben Stelle: ganz vorn
	 * (links) in der Topbar jeder Seite (hands-on gemeldet, 2026-08-24:
	 * "das hamburger menü springt in den einzelnen ansichten. das ist
	 * störend" -- erst fest oben links schwebend gelöst, dann 2026-08-25
	 * zunächst nur für die Bestellansicht, direkt danach für alle Ansichten:
	 * "das hamburgermenü kann eigentlich immer in die topbar - nicht nur in
	 * der bestellansicht"). Reiht sich normal in die jeweils umgebende
	 * Topbar ein (`display:flex`, kein `position:fixed` mehr) --
	 * jede der vier `(bedienung|station|kasse|verwaltung)`-Ansichten bindet
	 * diese Komponente als erstes Element ihrer eigenen Topbar ein, keine
	 * separate Platzreservierung mehr nötig.
	 */
	let settingsOpen = $state(false);

	/**
	 * Mini-Notch für die Serververbindung (hands-on gewünscht, 2026-08-24) --
	 * dasselbe robuste Signal wie in ConnectionBanner.svelte: der SSE-Kanal
	 * ist die echte, eigene Verbindung zum Server und erkennt "WLAN da,
	 * Server tot" zuverlässig (anders als `navigator.onLine` allein, das auf
	 * iOS dafür praktisch nie greift). `connectionStatus` läuft bereits
	 * global (init() im Root-Layout), hier nur gelesen, keine eigene
	 * Zustandsführung.
	 */
	let online = $derived(connectionStatus.online && connectionStatus.sseConnected);
</script>

<div class="app-chrome">
	<button class="menu-btn" onclick={() => (settingsOpen = true)} aria-label="Menü">
		<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M4 6h16" />
			<path d="M4 12h16" />
			<path d="M4 18h16" />
		</svg>
		{#if broadcast.unreadCount > 0}
			<span class="unread-dot"></span>
		{/if}
	</button>
	<!-- Farbe allein ist im Sonnenlicht am Zelt nicht immer verlässlich zu
	     unterscheiden (gleiche Überlegung wie in ConnectionBanner.svelte) --
	     deshalb zusätzlich per title/aria-label benannt. -->
	<span
		class="status-notch"
		class:online
		role="status"
		aria-label={online ? 'Verbindung zum Server: online' : 'Verbindung zum Server: offline'}
		title={online ? 'Verbindung zum Server steht' : 'Keine Verbindung zum Server'}
	></span>
</div>

{#if settingsOpen}
	<SettingsSheet onClose={() => (settingsOpen = false)} />
{/if}

<style>
	.app-chrome {
		display: flex;
		align-items: center;
		flex-shrink: 0;
		gap: var(--space-2);
	}

	.menu-btn {
		position: relative;
		flex-shrink: 0;
		width: 2.6rem;
		height: 2.6rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		cursor: pointer;
		box-shadow: 0 2px 6px rgb(0 0 0 / 12%);
	}

	/* Ungelesen-Punkt für den Broadcast-Chat (Ebene 11, Backlog) -- sitzt
	   direkt auf dem Menü-Icon, damit eine neue Nachricht auch ohne das Menü
	   erst zu öffnen auffällt. */
	.unread-dot {
		position: absolute;
		top: 0.3em;
		right: 0.3em;
		width: 0.55em;
		height: 0.55em;
		border-radius: 999px;
		background: var(--color-warn);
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
</style>
