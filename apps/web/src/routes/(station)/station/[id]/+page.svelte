<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/stores';
	import { replaceState } from '$app/navigation';
	import StationOpenOrders from '$lib/components/StationOpenOrders.svelte';
	import StationSummary from '$lib/components/StationSummary.svelte';
	import { stationLabel } from '$lib/data/mock';
	import { mockServer } from '$lib/orderstate/mockServer.svelte';

	let stationId = $derived($page.params.id ?? '');

	/**
	 * Beide Ansichten (Ebene 7): tischweise für die Essensausgabe, Gesamtübersicht
	 * für alle am Herd. Per URL wählbar, damit zwei getrennte Bildschirme jeweils
	 * ihre eigene Ansicht als Lesezeichen speichern können — nicht nur ein Toggle.
	 */
	type ViewMode = 'beide' | 'tische' | 'gesamt';

	let mode = $state<ViewMode>('beide');

	// Startwert aus der URL übernehmen (?ansicht=tische) und Änderungen zurückschreiben.
	$effect(() => {
		const fromUrl = $page.url.searchParams.get('ansicht');
		if (fromUrl === 'tische' || fromUrl === 'gesamt' || fromUrl === 'beide') {
			if (mode !== fromUrl) mode = fromUrl;
		}
	});

	function setMode(next: ViewMode) {
		mode = next;
		const url = new URL($page.url);
		url.searchParams.set('ansicht', next);
		replaceState(url, {});
	}

	// Uhrzeit für Wartezeiten, sekündlich.
	let now = $state(Date.now());

	// Sichtbares Signal bei einer neuen Bestellung (Ebene 7). Bewusst andere Farbe
	// als die Veraltet-Warnung, damit "neue Bestellung" nicht wie "Verbindung weg" wirkt.
	let flash = $state(false);
	let knownLineIds = new Set<string>();
	let initialized = false;

	let openLines = $derived(mockServer.openLinesForStation(stationId));

	$effect(() => {
		const current = new Set(openLines.map(({ line }) => line.lineId));

		if (!initialized) {
			knownLineIds = current;
			initialized = true;
			return;
		}

		let hasNew = false;
		for (const id of current) {
			if (!knownLineIds.has(id)) {
				hasNew = true;
				break;
			}
		}
		knownLineIds = current;

		if (hasNew) {
			flash = true;
			const timer = setTimeout(() => (flash = false), 2500);
			return () => clearTimeout(timer);
		}
	});

	// Veraltet-Warnung: hier nur simulierbar, weil ohne echten Server kein SSE existiert.
	let stale = $state(false);

	onMount(() => {
		mockServer.init();
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});

	const modes: { id: ViewMode; label: string }[] = [
		{ id: 'beide', label: 'Beides' },
		{ id: 'tische', label: 'Nach Tisch' },
		{ id: 'gesamt', label: 'Gesamt' }
	];
</script>

<div class="station" class:stale class:flash>
	<header class="topbar">
		<h1>{stationLabel(stationId)}</h1>
		<div class="modeswitch">
			{#each modes as m (m.id)}
				<button class:active={mode === m.id} onclick={() => setMode(m.id)}>{m.label}</button>
			{/each}
		</div>
		<button class="stale-toggle" onclick={() => (stale = !stale)}>
			{stale ? 'Verbindung ok' : 'Abriss simulieren'}
		</button>
	</header>

	{#if stale}
		<p class="stale-banner">
			Keine frischen Daten seit über einer Minute — Anzeige könnte veraltet sein.
		</p>
	{/if}

	<div class="columns" class:single={mode !== 'beide'}>
		{#if mode === 'beide' || mode === 'tische'}
			<section><StationOpenOrders {stationId} {now} /></section>
		{/if}
		{#if mode === 'beide' || mode === 'gesamt'}
			<section><StationSummary {stationId} {now} /></section>
		{/if}
	</div>
</div>

<style>
	.station {
		min-height: 100vh;
		transition: background-color 0.3s;
	}

	/* Veraltet: dauerhaft rot, solange das Problem besteht. */
	.station.stale {
		background: var(--color-crit-bg);
	}

	/* Neue Bestellung: kurzes Pulsieren in Akzentfarbe, klingt von selbst ab. */
	.station.flash {
		animation: pulse 0.6s ease-in-out 4;
	}

	@keyframes pulse {
		0%,
		100% {
			background-color: transparent;
		}
		50% {
			background-color: var(--color-accent-soft);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.station.flash {
			animation: none;
			outline: 4px solid var(--color-accent);
			outline-offset: -4px;
		}
	}

	.topbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--space-3);
		padding: var(--space-4);
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
	}

	.modeswitch {
		display: flex;
		gap: var(--space-1);
	}

	.modeswitch button {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.modeswitch button.active {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	.stale-toggle {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px dashed var(--color-border);
		background: transparent;
		font-size: 0.85rem;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.stale-banner {
		margin: 0 var(--space-4) var(--space-4);
		font-weight: 700;
		color: var(--color-crit);
	}

	.columns {
		display: grid;
		grid-template-columns: 1fr;
		gap: var(--space-5);
		padding: 0 var(--space-4) var(--space-4);
	}

	@media (min-width: 800px) {
		.columns {
			grid-template-columns: 1fr 1fr;
		}

		.columns.single {
			grid-template-columns: 1fr;
			max-width: 46rem;
		}
	}
</style>
