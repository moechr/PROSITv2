<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/stores';
	import SoldOutAlert from '$lib/components/SoldOutAlert.svelte';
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
	</nav>
</div>

<SoldOutAlert />

<style>
	.shell {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
	}

	.content {
		flex: 1;
		/* Muss um denselben Betrag wachsen, um den die Leiste unten durch
		   --safe-bottom höher wird -- sonst verschwindet der letzte Inhalt
		   genau in dem neu entstandenen Zwischenraum. */
		padding-bottom: calc(var(--tap-min) + var(--space-4) + var(--safe-bottom));
	}

	.bottom-nav {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		display: flex;
		background: var(--color-surface);
		border-top: 1px solid var(--color-border);
		/* Wächst um die Aussparung unten (Home-Indicator-Streifen), statt die
		   Beschriftung "Tische"/"Meine Bestellungen" darunter zu verstecken
		   (hands-on gemeldet, 2026-08-25: "unten wird manchmal text
		   beschnitten"). Der Hintergrund reicht damit bis in die Aussparung,
		   kein sichtbarer Schnitt/Spalt am unteren Rand. */
		padding-bottom: var(--safe-bottom);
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

	/* Sichtbare Trennung zwischen den beiden Menü-Tabs. Das frühere dritte
	   Element (Einstellungs-Icon) sitzt jetzt in der Topbar jeder Seite
	   (AppMenuButton.svelte, hands-on gemeldet 2026-08-24/25) statt hier im
	   Bottom-Nav -- es "sprang" sonst zwischen den Ansichten. */
	.bottom-nav a + a {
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
