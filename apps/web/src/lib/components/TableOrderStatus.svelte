<script lang="ts">
	import StatusChip from '$lib/components/StatusChip.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import {
		compareByUrgency,
		compareOrdersByUrgency,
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
		onCancel,
		showFilter = true,
		showTable = false,
		emptyMessage = 'Für diesen Tisch ist noch nichts bestellt.'
	}: {
		orders: ServerOrder[];
		onServe: (lineId: string) => void;
		onCancel: (lineId: string) => void;
		/** Aus/an je nach Kontext: in "Meine Bestellungen" sind ohnehin schon alle Bestellungen die eigenen — der Filter wäre dort ein wirkungsloses Bedienelement. */
		showFilter?: boolean;
		/** Tischname statt Kellnername in der Kopfzeile — in einer tischübergreifenden Ansicht ist der Tisch die relevante Zusatzinfo, nicht "ich selbst". */
		showTable?: boolean;
		emptyMessage?: string;
	} = $props();

	// Sekündlich neu rendern, damit die Wartezeit-Anzeige und der
	// Änderungsfenster-Hinweis mitlaufen.
	let now = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});

	function formatTime(ts: number) {
		return new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
	}

	/** Kompakt für die immer sichtbare Meta-Zeile, ohne Sekunden — die Zeitleiste unten ist für die genauen Zeiten da. */
	function formatTimeShort(ts: number) {
		return new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
	}

	function orderTime(order: ServerOrder) {
		return new Date(order.createdAt).toLocaleTimeString('de-DE', {
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	let filter = $state<'alle' | 'meine'>('alle');
	// Unerledigte Positionen zuerst, sowohl auf Bestell- als auch auf Positionsebene —
	// beim schnellen Überblick soll nicht erst gescrollt werden müssen.
	let visibleOrders = $derived(
		[...(filter === 'alle' || !showFilter ? orders : orders.filter((o) => o.waiterName === session.currentUser))].sort(
			compareOrdersByUrgency
		)
	);

	function sortedLines(order: ServerOrder) {
		return [...order.lines].sort(compareByUrgency);
	}

	function editHint(line: ServerLine): string | null {
		if (line.status === 'serviert' || line.status === 'storniert') return null;
		return isBeforeRelease(line, now) ? 'noch änderbar' : 'schon an der Station · nur stornierbar';
	}

	// Zeiten auf Abruf statt immer sichtbar — für "wo bleibt mein Essen"-Nachfragen,
	// ohne die Zeile im Normalfall zuzumüllen.
	let expandedLineIds = $state(new Set<string>());
	function toggleDetails(lineId: string) {
		const next = new Set(expandedLineIds);
		if (next.has(lineId)) next.delete(lineId);
		else next.add(lineId);
		expandedLineIds = next;
	}

	const timelineSteps: { key: keyof ServerLine; label: string }[] = [
		{ key: 'orderedAt', label: 'bestellt' },
		{ key: 'startedAt', label: 'gestartet' },
		{ key: 'finishedAt', label: 'fertig' },
		{ key: 'servedAt', label: 'serviert' },
		{ key: 'cancelledAt', label: 'storniert' }
	];
</script>

{#if showFilter}
	<div class="filter-switch">
		<button class:active={filter === 'alle'} onclick={() => (filter = 'alle')}>Alle</button>
		<button class:active={filter === 'meine'} onclick={() => (filter = 'meine')}>Nur meine</button>
	</div>
{/if}

{#if visibleOrders.length === 0}
	<p class="empty">
		{orders.length === 0 ? emptyMessage : 'Keine eigenen Bestellungen an diesem Tisch.'}
	</p>
{:else}
	<div class="orders">
		{#each visibleOrders as order (order.id)}
			{@const overall = overallStatus(order.lines)}
			<section class="order">
				<header class="order-head">
					<span class="time">
						{orderTime(order)}
						{#if showTable}
							· {order.tableLabel}
						{:else if order.waiterName}
							· {order.waiterName}
						{/if}
					</span>
					<StatusChip variant={statusVariant[overall]} label={statusLabel[overall]} />
				</header>

				{#each sortedLines(order) as line (line.lineId)}
					<div class="line" class:done={line.status === 'serviert'} class:cancelled={line.status === 'storniert'}>
						<button class="line-main" onclick={() => toggleDetails(line.lineId)}>
							<span class="qty-name">{line.qty}× {line.name}</span>
							{#if line.note}
								<span class="note">{line.note}</span>
							{/if}
							<span class="meta">
								{catalog.stationLabel(line.stationId)} · bestellt {formatTimeShort(line.orderedAt)} · wartet {waitMinutes(line, now)}&nbsp;Min
								{#if editHint(line)}
									· {editHint(line)}
								{/if}
							</span>
							{#if expandedLineIds.has(line.lineId)}
								<span class="timeline">
									{#each timelineSteps as step (step.key)}
										{@const ts = line[step.key]}
										{#if typeof ts === 'number'}
											<span class="timeline-step">{step.label} {formatTime(ts)}</span>
										{/if}
									{/each}
								</span>
							{/if}
						</button>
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
		flex: 1;
		border: none;
		background: none;
		font: inherit;
		color: inherit;
		text-align: left;
		cursor: pointer;
		padding: 0;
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

	.timeline {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin-top: var(--space-1);
	}

	.timeline-step {
		font-size: 0.78rem;
		color: var(--color-text-muted);
		background: var(--color-bg);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		padding: 0.1em 0.5em;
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
