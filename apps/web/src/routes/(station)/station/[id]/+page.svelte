<script lang="ts">
	import { page } from '$app/stores';

	let stationId = $derived($page.params.id);

	// Statische Demo-Daten für dieses Grundgerüst. Die echte Anbindung (offene
	// Bestellungen live per SSE, Ebene 4/7) kommt erst mit apps/server.
	interface OpenLine {
		id: string;
		table: string;
		name: string;
		waitMin: number;
	}

	let openLines = $state<OpenLine[]>([
		{ id: '1', table: 'Vereinsheim - Tisch 1', name: 'Weizen', waitMin: 5 },
		{ id: '2', table: 'Vereinsheim - Tisch 1', name: 'Radler', waitMin: 5 },
		{ id: '3', table: 'Sporthalle - Tisch 20', name: 'Radler', waitMin: 3 },
		{ id: '4', table: 'Sporthalle - Tisch 20', name: 'Weizen', waitMin: 3 },
		{ id: '5', table: 'Sporthalle - Tisch 20', name: 'Weizen', waitMin: 3 }
	]);

	let stale = $state(false);

	let grouped = $derived.by(() => {
		const byTable = new Map<string, OpenLine[]>();
		for (const line of openLines) {
			const list = byTable.get(line.table) ?? [];
			list.push(line);
			byTable.set(line.table, list);
		}
		return [...byTable.entries()];
	});

	let overview = $derived.by(() => {
		const counts = new Map<string, number>();
		for (const line of openLines) {
			counts.set(line.name, (counts.get(line.name) ?? 0) + 1);
		}
		return [...counts.entries()];
	});

	function complete(id: string) {
		openLines = openLines.filter((l) => l.id !== id);
	}
</script>

<div class="station" class:stale>
	<header class="topbar">
		<h1>{stationId}</h1>
		<button class="stale-toggle" onclick={() => (stale = !stale)}>
			{stale ? 'Verbindung wiederherstellen' : 'Verbindung simulieren verloren'}
		</button>
	</header>

	{#if stale}
		<p class="stale-banner">
			Keine frischen Daten seit über einer Minute — Anzeige könnte veraltet sein.
		</p>
	{/if}

	<div class="columns">
		<section>
			<h2>Offene Bestellungen</h2>
			{#each grouped as [table, lines] (table)}
				<div class="table-group">
					<h3>{table}</h3>
					{#each lines as line (line.id)}
						<button class="line" onclick={() => complete(line.id)}>
							<span>~{line.waitMin} Min &nbsp;{line.name}</span>
							<span class="done">✓</span>
						</button>
					{/each}
				</div>
			{/each}
			{#if grouped.length === 0}
				<p class="empty">Keine offenen Bestellungen.</p>
			{/if}
		</section>

		<section>
			<h2>Bestellübersicht</h2>
			{#each overview as [name, count] (name)}
				<div class="overview-row">
					<span>{count}× {name}</span>
				</div>
			{/each}
		</section>
	</div>
</div>

<style>
	.station {
		min-height: 100vh;
		transition: background-color 0.3s;
	}

	.station.stale {
		background: var(--color-crit-bg);
	}

	.topbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--space-4);
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
		text-transform: capitalize;
	}

	.stale-toggle {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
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
		gap: var(--space-4);
		padding: 0 var(--space-4) var(--space-4);
	}

	@media (min-width: 700px) {
		.columns {
			grid-template-columns: 1fr 1fr;
		}
	}

	h2 {
		font-size: 1.05rem;
		margin: 0 0 var(--space-3);
	}

	.table-group {
		margin-bottom: var(--space-3);
	}

	.table-group h3 {
		font-size: 0.9rem;
		color: var(--color-text-muted);
		margin: 0 0 var(--space-1);
	}

	.line {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		margin-bottom: var(--space-1);
		font-size: 1rem;
		cursor: pointer;
	}

	.done {
		color: var(--color-ok);
		font-weight: 700;
	}

	.overview-row {
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		margin-bottom: var(--space-1);
		font-weight: 600;
	}

	.empty {
		color: var(--color-text-muted);
	}
</style>
