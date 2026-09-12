<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { broadcast } from '$lib/broadcast.svelte';
	import ConnectionNotch from './ConnectionNotch.svelte';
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
</script>

<div class="app-chrome">
	<button class="menu-btn" onclick={() => (settingsOpen = true)} aria-label={t('allgemein.menue')}>
		<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M4 6h16" />
			<path d="M4 12h16" />
			<path d="M4 18h16" />
		</svg>
		{#if broadcast.unreadCount > 0}
			<span class="unread-dot"></span>
		{/if}
	</button>
	<!-- compact: diese Topbar teilt sich die Zeile mit Seitentitel und
	     weiteren Aktionen -- hier bleibt es beim knappen Punkt (Rot weiterhin
	     mit "Offline"-Wort, siehe ConnectionNotch.svelte), damit online/
	     instabil keinen neuen Platz beanspruchen. -->
	<ConnectionNotch compact />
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
</style>
