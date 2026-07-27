<script lang="ts">
	import StatusChip from '$lib/components/StatusChip.svelte';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import type { OutboxState } from '$lib/outbox/types';

	let sorted = $derived([...outbox.orders].sort((a, b) => a.createdAt - b.createdAt));

	const stateLabel: Record<OutboxState, string> = {
		entwurf: 'Entwurf',
		wartend: 'wird gesendet',
		uebertragen: 'wird gesendet',
		bestaetigt: 'bestätigt',
		abgelehnt: 'ausverkauft'
	};

	const stateVariant: Record<OutboxState, 'ok' | 'warn' | 'crit'> = {
		entwurf: 'warn',
		wartend: 'warn',
		uebertragen: 'warn',
		bestaetigt: 'ok',
		abgelehnt: 'crit'
	};

	function waitSeconds(order: (typeof sorted)[number]) {
		return Math.round((Date.now() - order.createdAt) / 1000);
	}
</script>

<header class="topbar">
	<h1>Meine offenen Bestellungen</h1>
</header>

{#if sorted.length === 0}
	<p class="empty">Aktuell keine offenen Bestellungen.</p>
{:else}
	<div class="list">
		{#each sorted as order (order.id)}
			<div class="row">
				<div class="row-main">
					<span class="table-label">{order.tableLabel}</span>
					<span class="wait">~{waitSeconds(order)}s</span>
					<StatusChip variant={stateVariant[order.state]} label={stateLabel[order.state]} />
				</div>
				<div class="lines">
					{#each order.lines as line (line.lineId)}
						<span>{line.qty}× {line.name}</span>
					{/each}
				</div>
				{#if order.state !== 'bestaetigt'}
					<button class="cancel" onclick={() => outbox.dismiss(order.id)}>Stornieren</button>
				{/if}
			</div>
		{/each}
	</div>
{/if}

<style>
	.topbar {
		padding: var(--space-4);
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
	}

	.empty {
		padding: var(--space-4);
		color: var(--color-text-muted);
	}

	.list {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: 0 var(--space-4) var(--space-4);
	}

	.row {
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		padding: var(--space-3);
	}

	.row-main {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		margin-bottom: var(--space-2);
	}

	.table-label {
		font-weight: 700;
		flex: 1;
	}

	.wait {
		color: var(--color-text-muted);
		font-size: 0.9rem;
	}

	.lines {
		display: flex;
		flex-direction: column;
		font-size: 0.92rem;
		color: var(--color-text-muted);
		gap: 0.2em;
	}

	.cancel {
		margin-top: var(--space-2);
		border: none;
		background: none;
		color: var(--color-crit);
		font-weight: 600;
		cursor: pointer;
		padding: 0;
	}
</style>
