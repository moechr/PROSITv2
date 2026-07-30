<script lang="ts">
	import { goto } from '$app/navigation';
	import CategoryTabs from '$lib/components/CategoryTabs.svelte';
	import ListRow from '$lib/components/ListRow.svelte';
	import NumericKeypad from '$lib/components/NumericKeypad.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { fetchOpenTotals, POLL_INTERVAL_MS } from '$lib/orderstate/api';
	import { startPolling } from '$lib/poll';
	import { subscribeToEvents } from '$lib/sse';

	let activeRoomId = $state('');
	let quickJumpOpen = $state(false);
	let quickJumpError = $state('');

	// Direktzugriff aus dem Sitzplan (Ebene 1, Bassist-Vorbild S.20): jeder
	// Tisch mit offenem Betrag zeigt ihn direkt als Chip, ein Tap springt
	// direkt in den Zahldialog statt erst über Status öffnen -> Bezahlen.
	let openTotals = $state<Record<string, number>>({});
	async function reloadTotals() {
		try {
			openTotals = await fetchOpenTotals();
		} catch {
			// Verbindung kurz weg — bleibt einfach beim letzten bekannten Stand.
		}
	}
	$effect(() => startPolling(reloadTotals, POLL_INTERVAL_MS));
	$effect(() =>
		subscribeToEvents((event) => {
			if (event.type === 'orders') reloadTotals();
		})
	);

	// catalog.rooms ist beim ersten Render evtl. noch leer (Fetch läuft im
	// Root-Layout) — activeRoomId zieht nach, sobald Daten da sind.
	$effect(() => {
		if (!activeRoomId && catalog.rooms.length > 0) {
			activeRoomId = catalog.rooms[0].id;
		}
	});

	const roomTabs = $derived(catalog.rooms.map((r) => ({ id: r.id, label: r.label })));
	let activeRoom = $derived(catalog.rooms.find((r) => r.id === activeRoomId));

	// Tischnummern sind eventweit eindeutig (Ebene 1/11), daher reicht die Nummer
	// allein, um raumübergreifend direkt zum Tisch zu springen. Die Schnellsuche
	// vergleicht hier gegen die Tischnummer, nicht die (UUID-)Tisch-ID.
	function jumpToTable(number: string) {
		const match = catalog.rooms
			.flatMap((r) => r.tables)
			.find((t) => String(t.tableNumber) === number);
		if (match) {
			quickJumpError = '';
			goto(`/tables/${match.id}`);
		} else {
			quickJumpError = `Tisch ${number} nicht gefunden`;
		}
	}
</script>

<header class="topbar">
	<h1>Tische</h1>
	<button class="quick-jump-toggle" onclick={() => (quickJumpOpen = !quickJumpOpen)}>
		# Tischnummer
	</button>
</header>

{#if quickJumpOpen}
	<div class="quick-jump">
		<NumericKeypad label="Tischnummer" maxLength={3} onConfirm={jumpToTable} />
		{#if quickJumpError}
			<p class="error">{quickJumpError}</p>
		{/if}
	</div>
{/if}

<CategoryTabs tabs={roomTabs} activeId={activeRoomId} onSelect={(id) => (activeRoomId = id)} />

<div class="list">
	{#if !catalog.loaded}
		<p class="empty">Lädt…</p>
	{:else if activeRoom}
		{#each activeRoom.tables as table (table.id)}
			{@const openTotal = openTotals[table.id]}
			{#if openTotal > 0}
				<div class="table-row">
					<button class="table-main" onclick={() => goto(`/tables/${table.id}`)}>{table.label}</button>
					<button class="pay-chip" onclick={() => goto(`/tables/${table.id}?pay=1`)}>
						{openTotal.toFixed(2)}&nbsp;€
					</button>
				</div>
			{:else}
				<ListRow title={table.label} onclick={() => goto(`/tables/${table.id}`)} />
			{/if}
		{/each}
	{/if}
</div>

<style>
	.topbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--space-4);
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
	}

	.quick-jump-toggle {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		cursor: pointer;
	}

	.quick-jump {
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: var(--space-4);
		gap: var(--space-2);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.list {
		border-top: 1px solid var(--color-border);
	}

	/* Eigene Zeile statt ListRow, sobald ein Bezahlen-Chip dazukommt -- zwei
	   unabhängige Tap-Ziele nebeneinander lassen sich nicht als verschachtelte
	   Buttons bauen (ungültiges HTML), deshalb zwei Geschwister-Buttons statt
	   ListRows eigenem, die ganze Zeile umschließendem Button. */
	.table-row {
		display: flex;
		align-items: stretch;
		border-bottom: 1px solid var(--color-border);
	}

	.table-main {
		flex: 1;
		min-height: var(--tap-min);
		padding: var(--space-3) var(--space-4);
		border: none;
		background: var(--color-surface);
		text-align: left;
		font-size: 1.05rem;
		font-weight: 600;
		color: var(--color-text);
		cursor: pointer;
	}

	.pay-chip {
		flex-shrink: 0;
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border: none;
		border-left: 1px solid var(--color-border);
		background: var(--color-ok-bg);
		color: var(--color-ok);
		font-weight: 700;
		font-size: 0.95rem;
		cursor: pointer;
	}

	.empty {
		padding: var(--space-4);
		color: var(--color-text-muted);
	}
</style>
