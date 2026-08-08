<script lang="ts">
	import SettingsSheet from '$lib/components/SettingsSheet.svelte';
	import { broadcast } from '$lib/broadcast.svelte';

	let { children } = $props();

	let settingsOpen = $state(false);
</script>

{@render children()}

<!-- Zahnrad -> Hamburger (hands-on gemeldet, 2026-08-07): das Sheet dahinter
     enthält jetzt auch den Ansichtswechsel, nicht mehr nur Einstellungen --
     ein Zahnrad-Icon dafür wäre irreführend. -->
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
	/* Kein Bottom-Nav in dieser Rolle wie bei (bedienung) — eigener, kleiner
	   Fixed-Button in der Ecke statt eines ganzen Leisten-Layouts nur für
	   dieses eine Icon. */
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

	/* Ungelesen-Punkt für den Broadcast-Chat (Ebene 11, Backlog), gleiches Prinzip wie in (bedienung)/+layout.svelte. */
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
