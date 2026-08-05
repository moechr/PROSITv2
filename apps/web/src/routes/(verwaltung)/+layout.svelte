<script lang="ts">
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import { session } from '$lib/session.svelte';

	let { children } = $props();

	function logout() {
		session.currentUser = null;
		goto('/');
	}

	const tabs = [
		{ href: '/verwaltung', label: 'Drucker' },
		{ href: '/verwaltung/bon', label: 'Bon-Layout' }
	];
</script>

<div class="shell">
	<header class="topbar">
		<div class="titles">
			<h1>Verwaltung</h1>
			<p class="subtitle">Angemeldet als <strong>{session.currentUser ?? '–'}</strong></p>
		</div>
		<button class="logout" onclick={logout}>Abmelden</button>
	</header>

	<nav class="tabs">
		{#each tabs as tab (tab.href)}
			<a href={tab.href} class:active={$page.url.pathname === tab.href}>{tab.label}</a>
		{/each}
	</nav>

	<div class="content">
		{@render children()}
	</div>
</div>

<style>
	.shell {
		min-height: 100vh;
	}

	.topbar {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-4);
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
	}

	.subtitle {
		margin: 0.2em 0 0;
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.logout {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.tabs {
		display: flex;
		gap: var(--space-1);
		padding: 0 var(--space-4);
		border-bottom: 1px solid var(--color-border);
	}

	.tabs a {
		padding: var(--space-3) var(--space-4);
		text-decoration: none;
		font-weight: 600;
		color: var(--color-text-muted);
		border-bottom: 3px solid transparent;
	}

	.tabs a.active {
		color: var(--color-accent);
		border-bottom-color: var(--color-accent);
	}

	.content {
		padding: var(--space-4);
		max-width: 40rem;
	}
</style>
