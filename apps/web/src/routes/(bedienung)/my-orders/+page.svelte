<script lang="ts">
	import StatusChip from '$lib/components/StatusChip.svelte';
	import TableOrderStatus from '$lib/components/TableOrderStatus.svelte';
	import { connectionStatus } from '$lib/connectionStatus.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import type { OutboxOrder, OutboxState } from '$lib/outbox/types';
	import { cancelLine, editLine, fetchWaiterOrders, POLL_INTERVAL_MS } from '$lib/orderstate/api';
	import type { ServerOrder } from '$lib/orderstate/orderStatus';
	import { startPolling } from '$lib/poll';
	import { session } from '$lib/session.svelte';
	import { subscribeToEvents } from '$lib/sse';

	let sorted = $derived([...outbox.orders].sort((a, b) => a.createdAt - b.createdAt));

	// "Braucht Handlung": noch nicht raus (wartend/uebertragen/entwurf) oder mit
	// mindestens einer ausverkauften Position, die noch bestätigt werden muss.
	// 'bestaetigt' braucht hier keine eigene Sektion mehr — die Outbox räumt sie
	// ohnehin ~2s nach Erfolg automatisch weg; die dauerhafte, Reload/Geräte-
	// wechsel überstehende Sicht ist der Server-Verlauf unten.
	let needsAction = $derived(sorted.filter((o) => o.state !== 'bestaetigt'));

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

	// Server-gestützter Verlauf (Ebene 1, lange offener Punkt): übersteht
	// Reload/Geräte-/App-Wechsel, anders als die rein lokale, transiente
	// Outbox oben. SSE treibt die Aktualisierung, Poll bleibt Fallback —
	// gleiches Muster wie tables/[id] und station/[id].
	let history = $state<ServerOrder[]>([]);
	let historyError = $state<string | null>(null);

	// Ersetzt den früheren Status-Umschalter auf der Tischseite (Ebene 1):
	// "Status pro Tisch" ist hier jetzt ein Filter statt einer eigenen
	// Ansicht, "Gesamt" bleibt der Default. Nur Tische mit tatsächlichem
	// Verlauf stehen zur Auswahl, keine leere Sitzplan-Liste.
	let tableFilter = $state<'alle' | string>('alle');
	let historyTables = $derived(
		[...new Map(history.map((o) => [o.tableId, o.tableLabel])).entries()].sort((a, b) =>
			a[1].localeCompare(b[1], 'de')
		)
	);
	let filteredHistory = $derived(
		tableFilter === 'alle' ? history : history.filter((o) => o.tableId === tableFilter)
	);

	async function reloadHistory() {
		if (!session.currentUser) return;
		try {
			history = await fetchWaiterOrders(session.currentUser);
			historyError = null;
		} catch (err) {
			historyError = friendlyError(err, 'Verlauf konnte nicht geladen werden');
		}
	}

	$effect(() => startPolling(reloadHistory, POLL_INTERVAL_MS));
	$effect(() =>
		subscribeToEvents((event) => {
			if (event.type === 'orders') reloadHistory();
		})
	);

	async function cancelOrderLine(lineId: string) {
		try {
			await cancelLine(lineId);
			await reloadHistory();
		} catch (err) {
			historyError = friendlyError(err, 'Stornieren fehlgeschlagen');
		}
	}

	async function editOrderLine(lineId: string, edit: { note: string | null; priceOverride: number | null }) {
		try {
			await editLine(lineId, edit);
			await reloadHistory();
		} catch (err) {
			historyError = friendlyError(err, 'Bearbeiten fehlgeschlagen');
		}
	}

	/**
	 * Sicherheitsabfrage vor jedem Stornieren (hands-on gemeldet, 2026-08-06:
	 * "das Stornieren soll immer eine Sicherheitsabfrage beinhalten") -- auch
	 * hier, obwohl serverseitig noch nichts gebucht ist: ein Fehltipp würde
	 * sonst eine echte, noch nicht gesendete Bestellung ungefragt endgültig
	 * verwerfen.
	 */
	function confirmDismiss(order: (typeof needsAction)[number]) {
		if (confirm('Diese noch nicht gesendete Bestellung wirklich verwerfen?')) outbox.dismiss(order.id);
	}
</script>

<header class="topbar">
	<h1>Meine Bestellungen</h1>
</header>

{#if needsAction.length === 0}
	{#if connectionStatus.online}
		<p class="empty ok">✓ Alles gesendet — keine offenen Bestellungen.</p>
	{:else}
		<p class="empty offline">
			Keine bekannten offenen Bestellungen — aber die Verbindung ist gerade unterbrochen, das ist
			also nicht sicher aktuell.
		</p>
	{/if}
{:else}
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
					<button class="cancel" onclick={() => confirmDismiss(order)}>Stornieren</button>
				{/if}
			</div>
		{/each}
	</div>
{/if}

<section class="history">
	<div class="history-head-row">
		<h2 class="history-head">Verlauf</h2>
		{#if historyTables.length > 0}
			<select class="table-filter" bind:value={tableFilter}>
				<option value="alle">Alle Tische</option>
				{#each historyTables as [id, label] (id)}
					<option value={id}>{label}</option>
				{/each}
			</select>
		{/if}
	</div>
	{#if historyError}
		<p class="error">{historyError}</p>
	{/if}
	<TableOrderStatus
		orders={filteredHistory}
		onCancel={cancelOrderLine}
		onEdit={editOrderLine}
		showFilter={false}
		showTable={tableFilter === 'alle'}
		emptyMessage="Noch keine Bestellungen in dieser Schicht."
	/>
</section>

<style>
	.topbar {
		padding: var(--space-4);
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
	}

	.history {
		padding: 0 var(--space-4) var(--space-4);
	}

	.history-head-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		margin: var(--space-4) 0 var(--space-2);
	}

	.history-head {
		margin: 0;
		font-size: 0.9rem;
		color: var(--color-text-muted);
	}

	.table-filter {
		min-height: 2.2em;
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-size: 0.85rem;
		color: var(--color-text);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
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
