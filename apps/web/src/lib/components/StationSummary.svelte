<script lang="ts">
	import type { StationLine } from '$lib/orderstate/api';
	import { formatWaitTime, type LineStatus } from '$lib/orderstate/orderStatus';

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

	/** Ein Klick arbeitet immer die älteste Position der Gruppe ab — FIFO über alle Tische hinweg. */
	function advanceOldest(group: ProductGroup) {
		if (!onSetStatus) return;
		const oldest = group.lines[0].line;
		onSetStatus(oldest.lineId, oldest.status === 'offen' ? 'in_arbeit' : 'fertig');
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
						<span class="wait">seit {formatWaitTime(minutesSince(group.oldestOrderedAt))}</span>
					</button>
				{:else}
					<span class="qty">{group.qty}×</span>
					<span class="name">
						{group.name}
						{#if group.note}<span class="note">{group.note}</span>{/if}
					</span>
					<span class="wait">seit {formatWaitTime(minutesSince(group.oldestOrderedAt))}</span>
				{/if}
			</div>
		{/each}
	</div>
{/if}

{#if finished.length > 0}
	<!-- Bewusst nur hier (rechte/Gesamt-Seite), nicht zusätzlich in
	     StationOpenOrders — sonst taucht dieselbe Historie im Splitscreen
	     zweimal auf. Pro Position statt pro Produkt gruppiert (anders als die
	     Liste oben), weil hier auch Stornos sichtbar bleiben müssen (Ebene 1:
	     "ein Storno verschwindet an der Station nie kommentarlos") — eine
	     Aggregation nach Produkt würde das mit den fertigen Positionen vermischen. -->
	<h2 class="finished-head" class:big={!interactive}>Zuletzt fertig / storniert</h2>
	{#each finished as { order, line } (line.lineId)}
		<div class="finished-row" class:cancelled={line.status === 'storniert'} class:big={!interactive}>
			<span>
				{line.qty}× {line.name}
				<span class="muted">· {order.tableLabel}{order.waiterName ? ` · ${order.waiterName}` : ''}</span>
			</span>
			{#if line.status === 'storniert'}
				<span class="storno-marker">storniert</span>
			{:else if interactive}
				<button class="undo" onclick={() => onSetStatus?.(line.lineId, 'offen')}>
					<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M3 7v6h6" />
						<path d="M3.51 13a9 9 0 1 0 2.13-9.36L3 7" />
					</svg>
					zurückholen
				</button>
			{/if}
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

	.finished-row.big {
		font-size: 1.3rem;
		padding: var(--space-3);
	}

	.finished-row.cancelled {
		opacity: 1;
		background: var(--color-crit-bg);
	}

	.muted {
		color: var(--color-text-muted);
	}

	.storno-marker {
		flex-shrink: 0;
		font-size: 0.8rem;
		font-weight: 700;
		color: var(--color-crit);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.undo {
		display: inline-flex;
		align-items: center;
		gap: 0.3em;
		flex-shrink: 0;
		border: none;
		background: none;
		color: var(--color-accent);
		font-weight: 600;
		cursor: pointer;
		min-height: 2.2em;
	}
</style>
