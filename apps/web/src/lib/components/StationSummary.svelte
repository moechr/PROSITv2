<script lang="ts">
	import { mockServer } from '$lib/orderstate/mockServer.svelte';

	let { stationId, now }: { stationId: string; now: number } = $props();

	function minutesSince(timestamp: number) {
		return Math.max(0, Math.round((now - timestamp) / 60000));
	}

	let open = $derived(mockServer.openLinesForStation(stationId));

	/**
	 * Über alle Tische aggregiert: was insgesamt noch hergestellt werden muss.
	 * Für alle am Herd — die brauchen die Gesamtmenge, nicht die Tischzuordnung.
	 * Sortiert nach der ältesten wartenden Position je Produkt.
	 */
	let summary = $derived.by(() => {
		const byProduct = new Map<
			string,
			{ name: string; note?: string; qty: number; oldestOrderedAt: number }
		>();

		for (const { line } of open) {
			// Sonderwünsche bewusst als eigene Zeile: "3× Pommes" und
			// "1× Pommes ohne Salz" sind in der Küche zwei verschiedene Aufgaben.
			const key = `${line.productId}|${line.note ?? ''}`;
			const existing = byProduct.get(key);
			if (existing) {
				existing.qty += line.qty;
				existing.oldestOrderedAt = Math.min(existing.oldestOrderedAt, line.orderedAt);
			} else {
				byProduct.set(key, {
					name: line.name,
					note: line.note,
					qty: line.qty,
					oldestOrderedAt: line.orderedAt
				});
			}
		}

		return [...byProduct.values()].sort((a, b) => a.oldestOrderedAt - b.oldestOrderedAt);
	});

	let totalItems = $derived(summary.reduce((sum, entry) => sum + entry.qty, 0));
</script>

<h2>
	Insgesamt herzustellen
	{#if totalItems > 0}
		<span class="total">{totalItems}</span>
	{/if}
</h2>

{#if summary.length === 0}
	<p class="empty">Nichts offen.</p>
{:else}
	<div class="rows">
		{#each summary as entry (entry.name + (entry.note ?? ''))}
			<div class="row">
				<span class="qty">{entry.qty}×</span>
				<span class="name">
					{entry.name}
					{#if entry.note}
						<span class="note">{entry.note}</span>
					{/if}
				</span>
				<span class="wait">seit {minutesSince(entry.oldestOrderedAt)}&nbsp;Min</span>
			</div>
		{/each}
	</div>
{/if}

<style>
	h2 {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: 1.05rem;
		margin: 0 0 var(--space-3);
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

	.empty {
		color: var(--color-text-muted);
	}

	.rows {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.row {
		display: flex;
		align-items: baseline;
		gap: var(--space-3);
		padding: var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.qty {
		font-size: 1.4rem;
		font-weight: 700;
		min-width: 2.5ch;
		flex-shrink: 0;
	}

	.name {
		flex: 1;
		font-size: 1.1rem;
		font-weight: 600;
		min-width: 0;
	}

	.note {
		display: block;
		font-size: 0.82rem;
		font-style: italic;
		font-weight: 400;
		color: var(--color-text-muted);
	}

	.wait {
		flex-shrink: 0;
		font-size: 0.82rem;
		color: var(--color-text-muted);
	}
</style>
