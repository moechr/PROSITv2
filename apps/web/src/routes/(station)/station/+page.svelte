<script lang="ts">
	import { goto } from '$app/navigation';
	import ListRow from '$lib/components/ListRow.svelte';
	import { catalog } from '$lib/catalog.svelte';
</script>

<header class="topbar">
	<h1>Ausgabestelle wählen</h1>
</header>

<div class="list">
	{#if !catalog.loaded}
		<p class="empty">Lädt…</p>
	{:else if catalog.stations.length === 0}
		<p class="empty">Keine Ausgabestellen konfiguriert.</p>
	{:else}
		{#each catalog.stations as station (station.id)}
			<ListRow title={station.name} onclick={() => goto(`/station/${station.id}`)} />
		{/each}
	{/if}
</div>

<style>
	.topbar {
		padding: var(--space-4);
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
	}

	.list {
		border-top: 1px solid var(--color-border);
	}

	.empty {
		padding: var(--space-4);
		color: var(--color-text-muted);
	}
</style>
