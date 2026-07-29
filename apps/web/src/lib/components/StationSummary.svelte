<script lang="ts">
	import type { StationLine } from '$lib/orderstate/api';
	import type { LineStatus } from '$lib/orderstate/orderStatus';

	/**
	 * `interactive` löst die Spannung aus der Backlog-Notiz (Ebene 7) auf: als
	 * eigenständige "Gesamt"-Vollbildansicht (weit entfernter Monitor) bleibt
	 * die Ansicht bewusst reine Information ohne Bedienelemente, große Schrift.
	 * Im Splitscreen ("beide", direkt an einem bedienbaren Touchscreen) wird
	 * sie zusätzlich bedienbar — Abarbeiten direkt von hier aus, ohne den Umweg
	 * über die tischweise Ansicht.
	 */
	let {
		open,
		finished = [],
		now,
		interactive = false,
		onSetStatus
	}: {
		open: StationLine[];
		finished?: StationLine[];
		now: number;
		interactive?: boolean;
		onSetStatus?: (lineId: string, status: LineStatus) => void;
	} = $props();

	function minutesSince(timestamp: number) {
		return Math.max(0, Math.round((now - timestamp) / 60000));
	}

	interface ProductGroup {
		name: string;
		note?: string;
		lines: StationLine[];
		qty: number;
		oldestOrderedAt: number;
	}

	function groupByProduct(entries: StationLine[]): ProductGroup[] {
		const byProduct = new Map<string, { name: string; note?: string; lines: StationLine[] }>();
		for (const entry of entries) {
			// Sonderwünsche bewusst als eigene Zeile: "3× Pommes" und
			// "1× Pommes ohne Salz" sind in der Küche zwei verschiedene Aufgaben.
			const key = `${entry.line.productId}|${entry.line.note ?? ''}`;
			const existing = byProduct.get(key);
			if (existing) existing.lines.push(entry);
			else byProduct.set(key, { name: entry.line.name, note: entry.line.note, lines: [entry] });
		}
		return [...byProduct.values()].map((group) => {
			const sortedLines = [...group.lines].sort((a, b) => a.line.orderedAt - b.line.orderedAt);
			return {
				...group,
				lines: sortedLines,
				qty: sortedLines.reduce((sum, { line }) => sum + line.qty, 0),
				oldestOrderedAt: sortedLines[0].line.orderedAt
			};
		});
	}

	/** Sortiert nach der ältesten wartenden Position je Produkt — die dringendste Gruppe steht oben. */
	let summary = $derived(groupByProduct(open).sort((a, b) => a.oldestOrderedAt - b.oldestOrderedAt));
	let totalItems = $derived(summary.reduce((sum, entry) => sum + entry.qty, 0));

	// Für "zurückholen" hier auch aggregiert statt pro Tisch (wie in
	// StationOpenOrders) — hier zählt "welches Produkt", nicht "welcher Tisch".
	let finishedSummary = $derived(groupByProduct(finished.filter(({ line }) => line.status === 'fertig')));

	/** Ein Klick arbeitet immer die älteste Position der Gruppe ab — FIFO über alle Tische hinweg. */
	function advanceOldest(group: ProductGroup) {
		if (!onSetStatus) return;
		const oldest = group.lines[0].line;
		onSetStatus(oldest.lineId, oldest.status === 'offen' ? 'in_arbeit' : 'fertig');
	}

	function finishAll(group: ProductGroup) {
		if (!onSetStatus) return;
		for (const { line } of group.lines) onSetStatus(line.lineId, 'fertig');
	}
</script>

<h2 class:big={!interactive}>
	Insgesamt herzustellen
	{#if totalItems > 0}
		<span class="total" class:big={!interactive}>{totalItems}</span>
	{/if}
</h2>

{#if summary.length === 0}
	<p class="empty" class:big={!interactive}>Nichts offen.</p>
{:else}
	<div class="rows">
		{#each summary as group (group.name + (group.note ?? ''))}
			<div class="row" class:big={!interactive}>
				{#if interactive}
					<button class="row-main" onclick={() => advanceOldest(group)}>
						<span class="qty">{group.qty}×</span>
						<span class="name">
							{group.name}
							{#if group.note}<span class="note">{group.note}</span>{/if}
						</span>
						<span class="wait">seit {minutesSince(group.oldestOrderedAt)}&nbsp;Min</span>
					</button>
					<button class="finish-group" onclick={() => finishAll(group)}>alle fertig</button>
				{:else}
					<span class="qty">{group.qty}×</span>
					<span class="name">
						{group.name}
						{#if group.note}<span class="note">{group.note}</span>{/if}
					</span>
					<span class="wait">seit {minutesSince(group.oldestOrderedAt)}&nbsp;Min</span>
				{/if}
			</div>
		{/each}
	</div>
{/if}

{#if interactive && finishedSummary.length > 0}
	<h2 class="finished-head">Zuletzt fertig</h2>
	{#each finishedSummary as group (group.name + (group.note ?? ''))}
		<div class="finished-row">
			<span>{group.qty}× {group.name}</span>
			<button class="undo" onclick={() => group.lines.forEach(({ line }) => onSetStatus?.(line.lineId, 'offen'))}>
				zurück
			</button>
		</div>
	{/each}
{/if}

<style>
	h2 {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: 1.05rem;
		margin: 0 0 var(--space-3);
	}

	/* Standalone "Gesamt"-Ansicht: reine Infoanzeige für einen entfernten Monitor,
	   entsprechend groß und bildschirmfüllend statt für Fingertipp-Bedienung. */
	h2.big {
		font-size: 2.2rem;
	}

	.finished-head {
		margin-top: var(--space-5);
	}

	.total {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-radius: 999px;
		min-width: 1.8em;
		height: 1.8em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.85rem;
		font-weight: 700;
	}

	.total.big {
		font-size: 1.4rem;
	}

	.empty {
		color: var(--color-text-muted);
	}

	.empty.big {
		font-size: 1.8rem;
	}

	.rows {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.row {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.row.big {
		padding: var(--space-5) var(--space-4);
	}

	.row-main {
		flex: 1;
		display: flex;
		align-items: baseline;
		gap: var(--space-3);
		min-width: 0;
		border: none;
		background: none;
		font: inherit;
		color: inherit;
		text-align: left;
		cursor: pointer;
		padding: 0;
		min-height: var(--tap-min);
	}

	.finish-group {
		flex-shrink: 0;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
	}

	.qty {
		font-size: 1.4rem;
		font-weight: 700;
		min-width: 2.5ch;
		flex-shrink: 0;
	}

	.row.big .qty {
		font-size: 3rem;
		min-width: 3ch;
	}

	.name {
		flex: 1;
		font-size: 1.1rem;
		font-weight: 600;
		min-width: 0;
	}

	.row.big .name {
		font-size: 2rem;
	}

	.note {
		display: block;
		font-size: 0.82rem;
		font-style: italic;
		font-weight: 400;
		color: var(--color-text-muted);
	}

	.row.big .note {
		font-size: 1.2rem;
	}

	.wait {
		flex-shrink: 0;
		font-size: 0.82rem;
		color: var(--color-text-muted);
	}

	.row.big .wait {
		font-size: 1.3rem;
	}

	.finished-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
		border-bottom: 1px solid var(--color-border);
		font-size: 0.92rem;
		opacity: 0.75;
	}

	.undo {
		border: none;
		background: none;
		color: var(--color-accent);
		font-weight: 600;
		cursor: pointer;
		min-height: 2.2em;
	}
</style>
