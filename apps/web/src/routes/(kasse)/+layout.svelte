<script lang="ts">
	import { onMount } from 'svelte';
	import SettingsSheet from '$lib/components/SettingsSheet.svelte';
	import { broadcast } from '$lib/broadcast.svelte';
	import { initWakeLock } from '$lib/wakeLock';
	import AnsichtSperre from '$lib/components/AnsichtSperre.svelte';

	/**
	 * Eigene Routengruppe für die Direktkasse (Ebene 11, hands-on gemeldet,
	 * 2026-08-09: "die direktkasse sollte ein eigener screen werden ... das
	 * ist dann eher auch nur auf desktops/tablets zu verwenden als an
	 * mobilen endgeräten") -- gleiches Muster wie (station): kein Bottom-Nav
	 * wie in (bedienung) ("Tische"/"Meine Bestellungen" ergäben an einem
	 * Kassenplatz keinen Sinn), stattdessen ein kleiner Settings-FAB.
	 *
	 * Wake-Lock bleibt (ein Kassenbildschirm soll nicht einschlafen), aber
	 * KEIN outbox.init() -- die Kasse bucht bewusst nicht über die Outbox
	 * (siehe Kommentar in kasse/+page.svelte), hat also nie etwas davon
	 * gebraucht.
	 */
	let { children } = $props();

	onMount(() => initWakeLock());

	let settingsOpen = $state(false);
</script>

<!-- Kritischer Bereich: hier wird Geld angefasst (Migration 0031, hands-on
     gewünscht 2026-08-16: "Kritische bereiche bedürfen einer pin"). Die
     Sperre prüft erst die Berechtigung, dann -- falls hinterlegt -- den PIN. -->
<AnsichtSperre view="kasse" titel="POS-Kasse">
	{@render children()}
</AnsichtSperre>

<button class="settings-fab" onclick={() => (settingsOpen = true)} aria-label="Menü">
	<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<path d="M4 6h16" />
		<path d="M4 12h16" />
		<path d="M4 18h16" />
	</svg>
	{#if broadcast.unreadCount > 0}
		<span class="unread-dot"></span>
	{/if}
</button>

{#if settingsOpen}
	<SettingsSheet onClose={() => (settingsOpen = false)} />
{/if}

<style>
	.settings-fab {
		position: fixed;
		top: var(--space-3);
		right: var(--space-3);
		z-index: 30;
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
