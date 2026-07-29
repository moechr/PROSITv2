<script lang="ts">
	import type { StationLine } from '$lib/orderstate/api';
	import { statusLabel, waitMinutes, type LineStatus, type ServerLine } from '$lib/orderstate/orderStatus';

	let {
		open,
		finished,
		now,
		onSetStatus
	}: {
		open: StationLine[];
		finished: StationLine[];
		now: number;
		onSetStatus: (lineId: string, status: LineStatus) => void;
	} = $props();

	interface GroupedLine {
		line: ServerLine;
		waiterName: string | null;
	}

	/**
	 * Nach Tisch gruppiert, aber die Reihenfolge der Tische richtet sich nach der
	 * am längsten wartenden Position darin — der dringendste Tisch steht oben.
	 *
	 * Die Kellner-Zuordnung hängt bewusst an jeder einzelnen Zeile, nicht am
	 * Tisch: Haben zwei Bedienungen gleichzeitig offene Bestellungen an
	 * demselben Tisch, gehören die Zeilen zu unterschiedlichen `order`-Objekten
	 * mit unterschiedlichem `waiterName` — ein einzelner "Tisch gehört
	 * Kellner X"-Wert wäre hier schlicht falsch.
	 */
	let groups = $derived.by(() => {
		const byTable = new Map<string, { tableLabel: string; lines: GroupedLine[] }>();
		for (const { order, line } of open) {
			const entry: GroupedLine = { line, waiterName: order.waiterName };
			const existing = byTable.get(order.tableId);
			if (existing) {
				existing.lines.push(entry);
			} else {
				byTable.set(order.tableId, { tableLabel: order.tableLabel, lines: [entry] });
			}
		}
		return [...byTable.entries()]
			.map(([tableId, { tableLabel, lines }]) => ({ tableId, tableLabel, lines }))
			.sort((a, b) => {
				const oldestA = Math.min(...a.lines.map(({ line }) => line.orderedAt));
				const oldestB = Math.min(...b.lines.map(({ line }) => line.orderedAt));
				return oldestA - oldestB;
			});
	});
</script>

<h2>Offene Bestellungen</h2>

{#if groups.length === 0}
	<p class="empty">Nichts offen.</p>
{:else}
	{#each groups as group (group.tableId)}
		<div class="table-group">
			<div class="lines">
				{#each group.lines as { line, waiterName } (line.lineId)}
					<div class="line" class:working={line.status === 'in_arbeit'}>
						<button
							class="line-main"
							onclick={() =>
								onSetStatus(line.lineId, line.status === 'offen' ? 'in_arbeit' : 'fertig')}
						>
							<span class="wait">{waitMinutes(line, now)}&nbsp;Min</span>
							<span class="name">
								{line.qty}× {line.name}
								{#if line.note}
									<span class="note">{line.note}</span>
								{/if}
								{#if waiterName}
									<span class="waiter">{waiterName}</span>
								{/if}
							</span>
							<span class="action">
								{line.status === 'offen' ? 'starten' : 'fertig'}
							</span>
						</button>
					</div>
				{/each}
			</div>
			<!-- Eigene rechte Spalte statt Kopfzeile über den Positionen — bei vielen
			     Bestellungen für einen Tisch wird die Positionsliste lang, ein "Tisch
			     fertig" oben würde beim Scrollen aus dem Blick geraten. `sticky` hält
			     ihn zusätzlich sichtbar. -->
			<div class="table-side">
				<span class="table-name">{group.tableLabel}</span>
				<button
					class="finish-all"
					onclick={() => group.lines.forEach(({ line }) => onSetStatus(line.lineId, 'fertig'))}
				>
					Tisch fertig
				</button>
			</div>
		</div>
	{/each}
{/if}

{#if finished.length > 0}
	<h2 class="finished-head">Zuletzt fertig / storniert</h2>
	{#each finished as { order, line } (line.lineId)}
		<div class="finished-line" class:cancelled={line.status === 'storniert'}>
			<span>
				{line.qty}× {line.name}
				<span class="muted">· {order.tableLabel}{order.waiterName ? ` · ${order.waiterName}` : ''}</span>
			</span>
			{#if line.status === 'storniert'}
				<span class="storno-marker">storniert</span>
			{:else}
				<button class="undo" onclick={() => onSetStatus(line.lineId, 'offen')}>zurück</button>
			{/if}
		</div>
	{/each}
{/if}

<style>
	h2 {
		font-size: 1.05rem;
		margin: 0 0 var(--space-3);
	}

	.finished-head {
		margin-top: var(--space-5);
	}

	.empty {
		color: var(--color-text-muted);
	}

	.table-group {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: start;
		gap: var(--space-3);
		margin-bottom: var(--space-4);
	}

	.lines {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
	}

	.table-side {
		position: sticky;
		top: var(--space-2);
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		flex-shrink: 0;
		min-width: 8rem;
	}

	.table-name {
		font-size: 0.9rem;
		font-weight: 700;
		color: var(--color-text-muted);
		text-align: right;
	}

	.finish-all {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
	}

	.line {
		margin-bottom: 0;
	}

	.line-main {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		width: 100%;
		min-height: var(--tap-min);
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		font: inherit;
		color: inherit;
		text-align: left;
		cursor: pointer;
	}

	.line.working .line-main {
		border-color: var(--color-warn);
		background: var(--color-warn-bg);
	}

	.wait {
		flex-shrink: 0;
		font-size: 0.85rem;
		font-weight: 700;
		color: var(--color-text-muted);
		min-width: 4.5ch;
	}

	.name {
		flex: 1;
		font-size: 1.05rem;
		font-weight: 600;
		min-width: 0;
	}

	.note {
		display: block;
		font-size: 0.8rem;
		font-style: italic;
		font-weight: 400;
		color: var(--color-text-muted);
	}

	.waiter {
		display: block;
		font-size: 0.78rem;
		font-weight: 600;
		color: var(--color-accent);
	}

	.action {
		flex-shrink: 0;
		font-size: 0.85rem;
		font-weight: 700;
		color: var(--color-accent);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.finished-line {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
		border-bottom: 1px solid var(--color-border);
		font-size: 0.92rem;
		opacity: 0.75;
	}

	.finished-line.cancelled {
		opacity: 1;
		background: var(--color-crit-bg);
	}

	.muted {
		color: var(--color-text-muted);
	}

	.undo {
		border: none;
		background: none;
		color: var(--color-accent);
		font-weight: 600;
		cursor: pointer;
		min-height: 2.2em;
	}

	.storno-marker {
		flex-shrink: 0;
		font-size: 0.8rem;
		font-weight: 700;
		color: var(--color-crit);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
</style>
