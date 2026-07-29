<script lang="ts">
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import Button from '$lib/components/Button.svelte';
	import CategoryTabs from '$lib/components/CategoryTabs.svelte';
	import LineEditor from '$lib/components/LineEditor.svelte';
	import StatusChip from '$lib/components/StatusChip.svelte';
	import TableOrderStatus from '$lib/components/TableOrderStatus.svelte';
	import {
		addUnit,
		applyLineChanges,
		cartCount as countUnits,
		cartTotal as sumCart,
		lineTotal,
		removeLine,
		unitPrice,
		type CartLine,
		type LineChanges
	} from '$lib/cart';
	import { catalog, isLowStock, type Product } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { newId } from '$lib/id';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import type { OutboxState } from '$lib/outbox/types';
	import { cancelLine, fetchTableOrders, setLineStatus, POLL_INTERVAL_MS } from '$lib/orderstate/api';
	import { startPolling } from '$lib/poll';
	import type { ServerOrder } from '$lib/orderstate/orderStatus';
	import { session } from '$lib/session.svelte';

	let tableId = $derived($page.params.id ?? '');
	let table = $derived.by(() => {
		const found = catalog.tableById(tableId);
		return found ? { ...found.table, roomLabel: found.roomLabel } : undefined;
	});

	let view = $state<'bestellen' | 'status'>('bestellen');

	// catalog.categories ist beim ersten Render evtl. noch leer (Fetch läuft im
	// Root-Layout) — activeCategory zieht nach, sobald Daten da sind.
	let activeCategory = $state('');
	$effect(() => {
		if (!activeCategory && catalog.categories.length > 0) {
			activeCategory = catalog.categories[0];
		}
	});
	let categoryTabs = $derived(catalog.categories.map((c) => ({ id: c, label: c })));
	let visibleProducts = $derived(catalog.products.filter((p) => p.category === activeCategory));

	// Kein SSE (Ebene 4 noch offen) — Status wird gepollt, siehe orderstate/api.ts.
	let serverOrders = $state<ServerOrder[]>([]);
	let statusError = $state<string | null>(null);

	async function reloadStatus() {
		if (!tableId) return;
		try {
			serverOrders = await fetchTableOrders(tableId);
			statusError = null;
		} catch (err) {
			statusError = friendlyError(err);
		}
	}

	$effect(() => startPolling(reloadStatus, POLL_INTERVAL_MS));

	async function serveLine(lineId: string) {
		try {
			await setLineStatus(lineId, 'serviert');
			await reloadStatus();
		} catch (err) {
			statusError = friendlyError(err, 'Status konnte nicht gesetzt werden');
		}
	}

	async function cancelOrderLine(lineId: string) {
		try {
			await cancelLine(lineId);
			await reloadStatus();
		} catch (err) {
			statusError = friendlyError(err, 'Stornieren fehlgeschlagen');
		}
	}

	/** Noch nicht servierte/stornierte Positionen dieses Tisches — Badge am Status-Umschalter. */
	let openCount = $derived(
		serverOrders
			.flatMap((o) => o.lines)
			.filter((l) => l.status !== 'serviert' && l.status !== 'storniert').length
	);

	let cart = $state<CartLine[]>([]);
	let cartOpen = $state(false);
	let editingLineId = $state<string | null>(null);

	// TODO: kommt später aus der Rolle/Berechtigung des angemeldeten Personals
	// (OrderSprinter gated das über ein eigenes Recht `rightchangeprice`).
	const mayChangePrice = true;

	let cartCount = $derived(countUnits(cart));
	let cartTotal = $derived(sumCart(cart));
	let editingLine = $derived(cart.find((l) => l.lineId === editingLineId));

	function addToCart(product: Product) {
		if (!product.available) return;
		cart = addUnit(cart, product);
	}

	function applyChanges(changes: LineChanges, scope: 'one' | 'all') {
		if (!editingLineId) return;
		cart = applyLineChanges(cart, editingLineId, changes, scope);
	}

	// Die gerade gesendete Bestellung, solange noch nicht klar ist, ob sie
	// durchgeht — `createOrder` löst schon nach dem lokalen IndexedDB-Schreiben
	// auf (Outbox-Prinzip, Ebene 1), nicht erst nach der Server-Antwort, daher
	// hier separat per $effect auf das Ergebnis warten statt zu blockieren.
	let sendingOrderId = $state<string | null>(null);

	async function sendOrder() {
		if (!table || cart.length === 0) return;
		const lines = cart.map((l) => ({
			lineId: newId(),
			productId: l.productId,
			name: l.name,
			price: unitPrice(l),
			qty: l.qty,
			note: l.note
		}));
		sendingOrderId = await outbox.createOrder(
			table.id,
			`${table.roomLabel} - ${table.label}`,
			lines,
			session.currentUser
		);
		cart = [];
	}

	let sendingOrder = $derived(
		sendingOrderId ? outbox.orders.find((o) => o.id === sendingOrderId) : undefined
	);
	let sending = $derived(
		sendingOrder !== undefined && (sendingOrder.state === 'wartend' || sendingOrder.state === 'uebertragen')
	);

	// Schließt den Warenkorb automatisch, sobald das Ergebnis feststeht — auch
	// bei Ablehnung (ausverkauft): der Warenkorb selbst ist zu dem Zeitpunkt
	// schon leer (siehe sendOrder), ein offener Warenkorb zeigt dann nur einen
	// nichtssagenden Leerzustand UND verdeckt als Overlay die "Gerade
	// abgeschickt"-Sektion darunter, wo die Bedienung die ausverkaufte Position
	// tatsächlich sieht und bestätigen kann.
	$effect(() => {
		if (!sendingOrderId) return;
		if (sendingOrder === undefined) {
			// Schon wieder aus der Outbox entfernt (schnell bestätigt + aufgeräumt).
			sendingOrderId = null;
			cartOpen = false;
			return;
		}
		if (sendingOrder.state === 'bestaetigt' || sendingOrder.state === 'abgelehnt') {
			cartOpen = false;
			sendingOrderId = null;
		}
	});

	let tableOrders = $derived(outbox.orders.filter((o) => o.tableId === tableId));

	const stateLabel: Record<OutboxState, string> = {
		entwurf: 'Entwurf',
		wartend: 'wird gesendet',
		uebertragen: 'wird gesendet',
		bestaetigt: 'bestätigt',
		abgelehnt: 'gerade ausverkauft'
	};

	const stateVariant: Record<OutboxState, 'ok' | 'warn' | 'crit'> = {
		entwurf: 'warn',
		wartend: 'warn',
		uebertragen: 'warn',
		bestaetigt: 'ok',
		abgelehnt: 'crit'
	};
</script>

{#if !table}
	<p class="missing">Tisch nicht gefunden. <a href="/tables">Zurück zum Sitzplan</a></p>
{:else}
	<header class="topbar">
		<button class="back" onclick={() => goto('/tables')} aria-label="Zurück">&#8617;</button>
		<h1>{table.roomLabel} – {table.label}</h1>
		<button class="cart-toggle" onclick={() => (cartOpen = !cartOpen)}>
			🛒 {cartCount}
		</button>
	</header>

	<div class="viewswitch">
		<button class:active={view === 'bestellen'} onclick={() => (view = 'bestellen')}>
			Bestellen
		</button>
		<button class:active={view === 'status'} onclick={() => (view = 'status')}>
			Status
			{#if openCount > 0}
				<span class="open-badge">{openCount}</span>
			{/if}
		</button>
	</div>

	{#if view === 'bestellen'}
		<CategoryTabs
			tabs={categoryTabs}
			activeId={activeCategory}
			onSelect={(id) => (activeCategory = id)}
		/>

		<div class="list">
			{#each visibleProducts as product (product.id)}
				{@const inCartQty = cart
					.filter((l) => l.productId === product.id)
					.reduce((sum, l) => sum + l.qty, 0)}
				<div class="product-row">
					<button
						class="product-main"
						disabled={!product.available}
						onclick={() => addToCart(product)}
					>
						<span class="title">{product.name}</span>
						{#if !product.available}
							<span class="subtitle">Aus</span>
						{:else if isLowStock(product)}
							<span class="subtitle low-stock">nur noch {product.stock}×</span>
						{/if}
					</button>
					{#if inCartQty > 0}
						<span class="qty-badge">{inCartQty}</span>
					{/if}
					<span class="price">{product.price.toFixed(2)}&nbsp;€</span>
				</div>
			{/each}
		</div>
	{:else}
		<section class="status-view">
			{#if statusError}
				<p class="error">{statusError}</p>
			{/if}
			<TableOrderStatus orders={serverOrders} onServe={serveLine} onCancel={cancelOrderLine} />
		</section>
	{/if}

	{#if editingLine}
		<LineEditor
			line={editingLine}
			{mayChangePrice}
			onApply={applyChanges}
			onRemove={() => {
				cart = removeLine(cart, editingLine.lineId);
				editingLineId = null;
			}}
			onClose={() => (editingLineId = null)}
		/>
	{/if}

	{#if view === 'bestellen' && tableOrders.length > 0}
		<section class="orders">
			<h2>Gerade abgeschickt</h2>
			{#each tableOrders as order (order.id)}
				<div class="order">
					<div class="order-head">
						<StatusChip variant={stateVariant[order.state]} label={stateLabel[order.state]} />
						{#if order.state === 'abgelehnt'}
							<button class="dismiss" onclick={() => outbox.dismiss(order.id)}>Entfernen</button>
						{/if}
					</div>
					{#each order.lines as line (line.lineId)}
						<div class="order-line">
							<span>
								{line.qty}× {line.name}
								{#if line.note}
									<span class="note">{line.note}</span>
								{/if}
							</span>
							{#if line.result === 'ausverkauft'}
								<StatusChip variant="crit" label="ausverkauft" />
							{/if}
						</div>
					{/each}
				</div>
			{/each}
		</section>
	{/if}

	{#if cartOpen}
		<div class="cart-backdrop" onclick={() => (cartOpen = false)} role="presentation"></div>
		<div class="cart-drawer">
			<h2>Warenkorb</h2>
			{#if sending}
				<p class="sending-label">Wird gesendet …</p>
				<div class="progress" role="progressbar" aria-label="Bestellung wird gesendet"><div class="progress-bar"></div></div>
			{:else if cart.length === 0}
				<p class="empty">Noch nichts ausgewählt.</p>
			{:else}
				{#each cart as line (line.lineId)}
					<div class="cart-line">
						<button class="cart-line-label" onclick={() => (editingLineId = line.lineId)}>
							<span>{line.qty}× {line.name}</span>
							{#if line.note}
								<span class="note">{line.note}</span>
							{/if}
							{#if line.priceOverride != null}
								<span class="note">
									Preis geändert: {line.priceOverride.toFixed(2)}&nbsp;€ statt
									{line.basePrice.toFixed(2)}&nbsp;€
								</span>
							{/if}
						</button>
						<span class="cart-line-right">
							{lineTotal(line).toFixed(2)}&nbsp;€
							<button
								class="remove"
								onclick={() => (cart = removeLine(cart, line.lineId))}
								aria-label="Entfernen"
							>
								&#128465;
							</button>
						</span>
					</div>
				{/each}
				<div class="cart-total">
					<span>Gesamt</span>
					<span>{cartTotal.toFixed(2)}&nbsp;€</span>
				</div>
			{/if}
			{#if !sending}
				<Button disabled={cart.length === 0} onclick={sendOrder}>Bestellung senden</Button>
			{/if}
		</div>
	{/if}
{/if}

<style>
	.missing {
		padding: var(--space-4);
	}

	.topbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-4);
	}

	.topbar h1 {
		margin: 0;
		font-size: 1.15rem;
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.back,
	.cart-toggle {
		min-height: var(--tap-min);
		min-width: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-size: 1.1rem;
		font-weight: 600;
		cursor: pointer;
	}

	.cart-toggle {
		padding: 0 var(--space-3);
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	.viewswitch {
		display: flex;
		gap: var(--space-2);
		padding: 0 var(--space-4) var(--space-3);
	}

	.viewswitch button {
		flex: 1;
		min-height: var(--tap-min);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		font-size: 1rem;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.viewswitch button.active {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	.open-badge {
		background: var(--color-warn);
		color: white;
		border-radius: 999px;
		min-width: 1.6em;
		height: 1.6em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.8rem;
		font-weight: 700;
	}

	.status-view {
		padding: 0 var(--space-4) var(--space-4);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.list {
		border-top: 1px solid var(--color-border);
	}

	.product-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 0 var(--space-4);
		border-bottom: 1px solid var(--color-border);
	}

	.product-main {
		flex: 1;
		min-width: 0;
		min-height: var(--tap-min);
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 0.15em;
		border: none;
		background: none;
		text-align: left;
		font: inherit;
		color: inherit;
		cursor: pointer;
		padding: var(--space-2) 0;
	}

	.product-main:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.product-main .title {
		font-size: 1.05rem;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.product-main .subtitle {
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.product-main .subtitle.low-stock {
		color: var(--color-warn);
		font-weight: 600;
	}

	.qty-badge {
		flex-shrink: 0;
		background: var(--color-ok);
		color: white;
		border-radius: 999px;
		min-width: 2em;
		height: 2em;
		padding: 0 0.5em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.9rem;
		font-weight: 700;
	}

	.price {
		flex-shrink: 0;
		font-weight: 600;
	}

	.orders {
		padding: var(--space-4);
		border-top: 1px solid var(--color-border);
	}

	.orders h2 {
		font-size: 1rem;
		margin: 0 0 var(--space-3);
	}

	.order {
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		padding: var(--space-3);
		margin-bottom: var(--space-3);
	}

	.order-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: var(--space-2);
	}

	.order-line {
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-size: 0.95rem;
		padding: var(--space-1) 0;
	}

	.dismiss {
		border: none;
		background: none;
		color: var(--color-crit);
		font-weight: 600;
		cursor: pointer;
	}

	.cart-backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 40%);
	}

	.cart-drawer {
		position: fixed;
		left: 0;
		right: 0;
		bottom: var(--tap-min);
		max-height: calc(80vh - var(--tap-min));
		overflow-y: auto;
		background: var(--color-surface);
		border-radius: var(--radius) var(--radius) 0 0;
		padding: var(--space-4);
		box-shadow: 0 -4px 20px rgb(0 0 0 / 15%);
	}

	.cart-drawer h2 {
		margin: 0 0 var(--space-3);
	}

	.empty {
		color: var(--color-text-muted);
	}

	.sending-label {
		margin: 0 0 var(--space-3);
		color: var(--color-text-muted);
		font-weight: 600;
	}

	.progress {
		height: 6px;
		border-radius: 999px;
		background: var(--color-border);
		overflow: hidden;
		margin-bottom: var(--space-4);
	}

	.progress-bar {
		width: 40%;
		height: 100%;
		border-radius: 999px;
		background: var(--color-accent);
		animation: progress-slide 1s ease-in-out infinite;
	}

	@keyframes progress-slide {
		0% {
			transform: translateX(-100%);
		}
		100% {
			transform: translateX(250%);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.progress-bar {
			animation: none;
			width: 100%;
		}
	}

	.cart-line {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--space-2) 0;
		border-bottom: 1px solid var(--color-border);
	}

	.cart-line-label {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.15em;
		flex: 1;
		min-width: 0;
		border: none;
		background: none;
		font: inherit;
		color: inherit;
		text-align: left;
		cursor: pointer;
		min-height: var(--tap-min);
		padding: 0;
	}

	.note {
		font-size: 0.82rem;
		color: var(--color-text-muted);
		font-style: italic;
	}

	.cart-line-right {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-weight: 600;
	}

	.remove {
		border: none;
		background: none;
		cursor: pointer;
		font-size: 1rem;
	}

	.cart-total {
		display: flex;
		justify-content: space-between;
		font-weight: 700;
		font-size: 1.1rem;
		padding: var(--space-3) 0;
	}
</style>
