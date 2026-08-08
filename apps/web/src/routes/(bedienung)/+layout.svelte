<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/stores';
	import SettingsSheet from '$lib/components/SettingsSheet.svelte';
	import SoldOutAlert from '$lib/components/SoldOutAlert.svelte';
	import { broadcast } from '$lib/broadcast.svelte';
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
		<!-- Zahnrad -> Hamburger (hands-on gemeldet, 2026-08-07): das Sheet
		     dahinter enthält jetzt auch den Ansichtswechsel, nicht mehr nur
		     Einstellungen -- ein Zahnrad-Icon dafür wäre irreführend. -->
		<button class="settings" onclick={() => (settingsOpen = true)} aria-label="Menü">
			<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M4 6h16" />
				<path d="M4 12h16" />
				<path d="M4 18h16" />
			</svg>
			{#if broadcast.unreadCount > 0}
				<span class="unread-dot"></span>
			{/if}
		</button>
	</nav>
</div>

{#if settingsOpen}
	<SettingsSheet onClose={() => (settingsOpen = false)} />
{/if}

<SoldOutAlert />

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
		position: relative;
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

	/* Ungelesen-Punkt für den Broadcast-Chat (Ebene 11, Backlog) -- sitzt
	   direkt auf dem Menü-Icon, damit eine neue Nachricht auch ohne das Menü
	   erst zu öffnen auffällt. */
	.unread-dot {
		position: absolute;
		top: 0.4em;
		right: 0.6em;
		width: 0.55em;
		height: 0.55em;
		border-radius: 999px;
		background: var(--color-warn);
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
