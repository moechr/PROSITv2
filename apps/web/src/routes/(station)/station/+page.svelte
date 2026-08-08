<script lang="ts">
	import { goto } from '$app/navigation';
	import ListRow from '$lib/components/ListRow.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { SUPERVISION_STATION_ID } from '$lib/orderstate/api';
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
		<!-- Supervision (Ebene 11, hands-on gemeldet, 2026-08-08: "die
		     supervisions ansicht soll auch mit aufgenommen werden") -- alle
		     Stationen gleichzeitig, handlungsfähig wie eine echte Station,
		     für Überblick oder kurzfristiges Einspringen. -->
		<ListRow title="Alle Stationen (Supervision)" onclick={() => goto(`/station/${SUPERVISION_STATION_ID}`)} />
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
