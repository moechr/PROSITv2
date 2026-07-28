<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/stores';
	import ConnectionBanner from '$lib/components/ConnectionBanner.svelte';
	import { connectionStatus } from '$lib/connectionStatus.svelte';
	import { outbox } from '$lib/outbox/outbox.svelte';

	let { children } = $props();

	onMount(() => {
		outbox.init();
		connectionStatus.init();
	});

	let waitingCount = $derived(outbox.orders.filter((o) => o.state !== 'bestaetigt').length);
</script>

<div class="shell">
	<ConnectionBanner />
	<div class="content">
		{@render children()}
	</div>
	<nav class="bottom-nav">
		<a href="/tables" class:active={$page.url.pathname.startsWith('/tables')}>Sitzplan</a>
		<a href="/my-orders" class:active={$page.url.pathname === '/my-orders'}>
			Meine Bestellungen
			{#if waitingCount > 0}
				<span class="badge">{waitingCount}</span>
			{/if}
		</a>
	</nav>
</div>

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
		text-decoration: none;
		color: var(--color-text-muted);
		font-weight: 600;
		font-size: 0.95rem;
	}

	.bottom-nav a.active {
		color: var(--color-accent);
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
