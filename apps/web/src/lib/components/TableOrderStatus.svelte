<script lang="ts">
	import StatusChip from '$lib/components/StatusChip.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import {
		isBeforeRelease,
		overallStatus,
		statusLabel,
		statusVariant,
		waitMinutes,
		type ServerLine,
		type ServerOrder
	} from '$lib/orderstate/orderStatus';
	import { session } from '$lib/session.svelte';

	let {
		orders,
		onServe,
		onCancel
	}: {
		orders: ServerOrder[];
		onServe: (lineId: string) => void;
		onCancel: (lineId: string) => void;
	} = $props();

	// Sekündlich neu rendern, damit die Wartezeit-Anzeige und der
	// Änderungsfenster-Hinweis mitlaufen.
	let now = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});

	function orderTime(order: ServerOrder) {
		return new Date(order.createdAt).toLocaleTimeString('de-DE', {
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	let filter = $state<'alle' | 'meine'>('alle');
	let visibleOrders = $derived(
		filter === 'alle' ? orders : orders.filter((o) => o.waiterName === session.currentUser)
	);

	function editHint(line: ServerLine): string | null {
		if (line.status === 'serviert' || line.status === 'storniert') return null;
		return isBeforeRelease(line, now) ? 'noch änderbar' : 'schon an der Station · nur stornierbar';
	}
</script>

<div class="filter-switch">
	<button class:active={filter === 'alle'} onclick={() => (filter = 'alle')}>Alle</button>
	<button class:active={filter === 'meine'} onclick={() => (filter = 'meine')}>Nur meine</button>
</div>

{#if visibleOrders.length === 0}
	<p class="empty">
		{orders.length === 0 ? 'Für diesen Tisch ist noch nichts bestellt.' : 'Keine eigenen Bestellungen an diesem Tisch.'}
	</p>
{:else}
	<div class="orders">
		{#each visibleOrders as order (order.id)}
			{@const overall = overallStatus(order.lines)}
			<section class="order">
				<header class="order-head">
					<span class="time">
						{orderTime(order)}
						{#if order.waiterName}
							· {order.waiterName}
						{/if}
					</span>
					<StatusChip variant={statusVariant[overall]} label={statusLabel[overall]} />
				</header>

				{#each order.lines as line (line.lineId)}
					<div class="line" class:done={line.status === 'serviert'} class:cancelled={line.status === 'storniert'}>
						<div class="line-main">
							<span class="qty-name">{line.qty}× {line.name}</span>
							{#if line.note}
								<span class="note">{line.note}</span>
							{/if}
							<span class="meta">
								{catalog.stationLabel(line.stationId)} · wartet {waitMinutes(line, now)}&nbsp;Min
								{#if editHint(line)}
									· {editHint(line)}
								{/if}
							</span>
						</div>
						<div class="line-right">
							<StatusChip variant={statusVariant[line.status]} label={statusLabel[line.status]} />
							{#if line.status === 'fertig'}
								<button class="served" onclick={() => onServe(line.lineId)}>serviert</button>
							{/if}
							{#if line.status !== 'serviert' && line.status !== 'storniert'}
								<button class="cancel" onclick={() => onCancel(line.lineId)}>stornieren</button>
							{/if}
						</div>
					</div>
				{/each}
			</section>
		{/each}
	</div>
{/if}

<style>
	.filter-switch {
		display: flex;
		gap: var(--space-2);
		margin-bottom: var(--space-3);
	}

	.filter-switch button {
		flex: 1;
		min-height: 2.4em;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		font-size: 0.85rem;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.filter-switch button.active {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	.empty {
		color: var(--color-text-muted);
		margin: 0;
	}

	.orders {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.order {
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		overflow: hidden;
	}

	.order-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
		background: var(--color-bg);
		border-bottom: 1px solid var(--color-border);
	}

	.time {
		font-size: 0.85rem;
		color: var(--color-text-muted);
		font-weight: 600;
	}

	.line {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-3);
		border-bottom: 1px solid var(--color-border);
	}

	.line:last-child {
		border-bottom: none;
	}

	.line.done {
		opacity: 0.55;
	}

	.line.cancelled {
		opacity: 0.7;
		background: var(--color-crit-bg);
	}

	.line-main {
		display: flex;
		flex-direction: column;
		gap: 0.15em;
		min-width: 0;
	}

	.qty-name {
		font-weight: 600;
	}

	.note {
		font-size: 0.82rem;
		font-style: italic;
		color: var(--color-text-muted);
	}

	.meta {
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.line-right {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: var(--space-2);
		flex-shrink: 0;
	}

	.served {
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}

	.cancel {
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: none;
		background: none;
		color: var(--color-crit);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}
</style>
