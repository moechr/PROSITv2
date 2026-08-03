<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/stores';
	import SettingsSheet from '$lib/components/SettingsSheet.svelte';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import { initWakeLock } from '$lib/wakeLock';

	let { children } = $props();

	// connectionStatus.init() läuft inzwischen im Root-Layout (Ebene 1: auch
	// die Login-Ansicht braucht den Banner), hier nur noch das, was
	// tatsächlich Bedienung-spezifisch ist.
	onMount(() => {
		outbox.init();
		return initWakeLock();
	});

	let waitingCount = $derived(outbox.orders.filter((o) => o.state !== 'bestaetigt').length);

	// Dauerhaft sichtbare SessionBar nahm auf jeder Seite Platz weg — jetzt
	// stattdessen kompakt hinter einem Einstellungs-Icon im Bottom-Nav.
	let settingsOpen = $state(false);
</script>

<div class="shell">
	<div class="content">
		{@render children()}
	</div>
	<nav class="bottom-nav">
		<a href="/tables" class:active={$page.url.pathname.startsWith('/tables')}>Tische</a>
		<a href="/my-orders" class:active={$page.url.pathname === '/my-orders'}>
			Meine Bestellungen
			{#if waitingCount > 0}
				<span class="badge">{waitingCount}</span>
			{/if}
		</a>
		<button class="settings" onclick={() => (settingsOpen = true)} aria-label="Einstellungen">
			<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<circle cx="12" cy="12" r="3" />
				<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
			</svg>
		</button>
	</nav>
</div>

{#if settingsOpen}
	<SettingsSheet onClose={() => (settingsOpen = false)} />
{/if}

<style>
	.shell {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
	}

	.content {
		flex: 1;
		padding-bottom: calc(var(--tap-min) + var(--space-4));
	}

	.bottom-nav {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		display: flex;
		background: var(--color-surface);
		border-top: 1px solid var(--color-border);
	}

	.bottom-nav a {
		flex: 1;
		min-height: var(--tap-min);
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		border: none;
		text-decoration: none;
		background: none;
		color: var(--color-text-muted);
		font-weight: 600;
		font-size: 0.95rem;
		cursor: pointer;
	}

	/* Fixe, schmale Breite statt eines vollen Drittels wie die beiden
	   Navigations-Tabs — ist keine gleichwertige dritte Zieldestination,
	   sondern nur ein Zugang zu den Einstellungen. */
	.bottom-nav .settings {
		flex: 0 0 var(--tap-min);
		min-height: var(--tap-min);
		display: flex;
		align-items: center;
		justify-content: center;
		border: none;
		background: none;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	/* Sichtbare Trennung zwischen den beiden Menü-Tabs. */
	.bottom-nav a + a {
		border-left: 1px solid var(--color-border);
	}

	/* Eigener, deutlicherer Querstrich vor dem Einstellungs-Icon — grenzt es
	   sichtbar vom eigentlichen Menü (Tische/Meine Bestellungen) ab, statt
	   wie eine dritte gleichwertige Tab-Option daherzukommen. */
	.bottom-nav .settings {
		margin-left: var(--space-1);
		border-left: 1px solid var(--color-border);
	}

	.bottom-nav a.active {
		color: var(--color-accent);
		background: var(--color-accent-soft);
	}

	.badge {
		background: var(--color-warn);
		color: white;
		border-radius: 999px;
		min-width: 1.5em;
		height: 1.5em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.78rem;
	}
</style>
