<script lang="ts">
	import StatusChip from '$lib/components/StatusChip.svelte';
	import { connectionStatus } from '$lib/connectionStatus.svelte';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import type { OutboxOrder, OutboxState } from '$lib/outbox/types';

	let sorted = $derived([...outbox.orders].sort((a, b) => a.createdAt - b.createdAt));

	// "Braucht Handlung": noch nicht raus (wartend/uebertragen/entwurf) oder mit
	// mindestens einer ausverkauften Position, die noch bestätigt werden muss.
	// "Bestätigt" ist rein informativ — verschwindet ohnehin ~2s nach Erfolg von
	// selbst, verdient aber keine Extra-Aufmerksamkeit, solange es sichtbar ist.
	let needsAction = $derived(sorted.filter((o) => o.state !== 'bestaetigt'));
	let informational = $derived(sorted.filter((o) => o.state === 'bestaetigt'));

	const stateLabel: Record<OutboxState, string> = {
		entwurf: 'Entwurf',
		wartend: 'wird gesendet',
		uebertragen: 'wird gesendet',
		bestaetigt: 'bestätigt',
		abgelehnt: 'teils ausverkauft'
	};

	const stateVariant: Record<OutboxState, 'ok' | 'warn' | 'crit'> = {
		entwurf: 'warn',
		wartend: 'warn',
		uebertragen: 'warn',
		bestaetigt: 'ok',
		abgelehnt: 'crit'
	};

	function waitSeconds(order: OutboxOrder) {
		return Math.round((Date.now() - order.createdAt) / 1000);
	}
</script>

<header class="topbar">
	<h1>Meine offenen Bestellungen</h1>
</header>

{#if sorted.length === 0}
	{#if connectionStatus.online}
		<p class="empty ok">✓ Alles gesendet — keine offenen Bestellungen.</p>
	{:else}
		<p class="empty offline">
			Keine bekannten offenen Bestellungen — aber die Verbindung ist gerade unterbrochen, das ist
			also nicht sicher aktuell.
		</p>
	{/if}
{:else}
	{#if needsAction.length > 0}
		<div class="list">
			{#each needsAction as order (order.id)}
				<div class="row">
					<div class="row-main">
						<span class="table-label">{order.tableLabel}</span>
						<span class="wait">~{waitSeconds(order)}s</span>
						<StatusChip variant={stateVariant[order.state]} label={stateLabel[order.state]} />
					</div>

					{#if order.state === 'abgelehnt'}
						<!-- Teilablehnung: nur die tatsächlich ausverkauften Positionen brauchen
						     eine Bestätigung. Gebuchte Positionen derselben Bestellung sind bereits
						     serverseitig gebucht und stehen hier nur noch zur Information. -->
						<div class="lines">
							{#each order.lines as line (line.lineId)}
								<div class="line-row">
									<span class:struck={line.result === 'gebucht'}>
										{line.qty}× {line.name}
										{#if line.note}<span class="note">{line.note}</span>{/if}
									</span>
									{#if line.result === 'ausverkauft'}
										<button class="ack" onclick={() => outbox.dismissLine(order.id, line.lineId)}>
											ausverkauft · bestätigen
										</button>
									{:else}
										<span class="ok-marker">gebucht</span>
									{/if}
								</div>
							{/each}
						</div>
					{:else}
						<div class="lines">
							{#each order.lines as line (line.lineId)}
								<span>
									{line.qty}× {line.name}
									{#if line.note}<span class="note">{line.note}</span>{/if}
								</span>
							{/each}
						</div>
						<button class="cancel" onclick={() => outbox.dismiss(order.id)}>Stornieren</button>
					{/if}
				</div>
			{/each}
		</div>
	{/if}

	{#if informational.length > 0}
		<h2 class="info-head">Gerade bestätigt</h2>
		<div class="list">
			{#each informational as order (order.id)}
				<div class="row info">
					<div class="row-main">
						<span class="table-label">{order.tableLabel}</span>
						<StatusChip variant={stateVariant[order.state]} label={stateLabel[order.state]} />
					</div>
					<div class="lines">
						{#each order.lines as line (line.lineId)}
							<span>
								{line.qty}× {line.name}
								{#if line.note}<span class="note">{line.note}</span>{/if}
							</span>
						{/each}
					</div>
				</div>
			{/each}
		</div>
	{/if}
{/if}

<style>
	.topbar {
		padding: var(--space-4);
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
	}

	.info-head {
		margin: var(--space-4) var(--space-4) var(--space-2);
		font-size: 0.9rem;
		color: var(--color-text-muted);
	}

	.empty {
		padding: var(--space-4);
		color: var(--color-text-muted);
	}

	.empty.ok {
		color: var(--color-ok);
		font-weight: 600;
	}

	.empty.offline {
		color: var(--color-warn);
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

	.row.info {
		opacity: 0.7;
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

	.note {
		font-size: 0.85rem;
		font-style: italic;
	}

	.line-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: var(--space-1) 0;
	}

	.struck {
		text-decoration: line-through;
		opacity: 0.7;
	}

	.ok-marker {
		flex-shrink: 0;
		font-size: 0.78rem;
		font-weight: 600;
		color: var(--color-ok);
		text-transform: uppercase;
		letter-spacing: 0.03em;
	}

	.ack {
		flex-shrink: 0;
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-crit);
		background: var(--color-crit-bg);
		color: var(--color-crit);
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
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
