<script lang="ts">
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import Button from '$lib/components/Button.svelte';
	import CategoryTabs from '$lib/components/CategoryTabs.svelte';
	import QuantityModal from '$lib/components/QuantityModal.svelte';
	import StatusChip from '$lib/components/StatusChip.svelte';
	import { categories, products, rooms, type Product } from '$lib/data/mock';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import type { OutboxState } from '$lib/outbox/types';

	let tableId = $derived($page.params.id);
	let table = $derived.by(() => {
		for (const room of rooms) {
			const found = room.tables.find((t) => t.id === tableId);
			if (found) return { ...found, roomLabel: room.label };
		}
		return undefined;
	});

	let activeCategory = $state(categories[0]);
	const categoryTabs = categories.map((c) => ({ id: c, label: c }));
	let visibleProducts = $derived(products.filter((p) => p.category === activeCategory));

	interface CartLine {
		productId: string;
		name: string;
		price: number;
		qty: number;
	}

	let cart = $state<CartLine[]>([]);
	let cartOpen = $state(false);
	let qtyModalProductId = $state<string | null>(null);

	let cartCount = $derived(cart.reduce((sum, l) => sum + l.qty, 0));
	let cartTotal = $derived(cart.reduce((sum, l) => sum + l.qty * l.price, 0));

	function addToCart(product: Product) {
		if (!product.available) return;
		const existing = cart.find((l) => l.productId === product.id);
		if (existing) {
			existing.qty += 1;
		} else {
			cart.push({ productId: product.id, name: product.name, price: product.price, qty: 1 });
		}
	}

	/** Aus dem Mengen-Untermenü: Menge direkt setzen statt nur +1 pro Tipp. */
	function setQty(product: Product, qty: number) {
		const existing = cart.find((l) => l.productId === product.id);
		if (qty <= 0) {
			if (existing) removeFromCart(product.id);
			return;
		}
		if (existing) {
			existing.qty = qty;
		} else {
			cart.push({ productId: product.id, name: product.name, price: product.price, qty });
		}
	}

	function removeFromCart(productId: string) {
		cart = cart.filter((l) => l.productId !== productId);
	}

	async function sendOrder() {
		if (!table || cart.length === 0) return;
		const lines = cart.map((l) => ({
			lineId: crypto.randomUUID(),
			productId: l.productId,
			name: l.name,
			price: l.price,
			qty: l.qty
		}));
		await outbox.createOrder(table.id, `${table.roomLabel} - ${table.label}`, lines);
		cart = [];
	}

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

	<CategoryTabs tabs={categoryTabs} activeId={activeCategory} onSelect={(id) => (activeCategory = id)} />

	<div class="list">
		{#each visibleProducts as product (product.id)}
			{@const inCart = cart.find((l) => l.productId === product.id)}
			<div class="product-row">
				<button
					class="product-main"
					disabled={!product.available}
					onclick={() => addToCart(product)}
				>
					<span class="title">{product.name}</span>
					{#if !product.available}
						<span class="subtitle">Aus</span>
					{/if}
				</button>
				{#if inCart}
					<button
						class="qty-badge"
						onclick={() => (qtyModalProductId = product.id)}
						aria-label="Menge anpassen"
					>
						{inCart.qty}
					</button>
				{/if}
				<span class="price">{product.price.toFixed(2)}&nbsp;€</span>
			</div>
		{/each}
	</div>

	{#if qtyModalProductId}
		{@const modalProduct = products.find((p) => p.id === qtyModalProductId)}
		{#if modalProduct}
			<QuantityModal
				productName={modalProduct.name}
				qty={cart.find((l) => l.productId === qtyModalProductId)?.qty ?? 0}
				unitPrice={modalProduct.price}
				onChange={(qty) => setQty(modalProduct, qty)}
				onClose={() => (qtyModalProductId = null)}
			/>
		{/if}
	{/if}

	{#if tableOrders.length > 0}
		<section class="orders">
			<h2>Bestellungen dieses Tisches</h2>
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
							<span>{line.qty}× {line.name}</span>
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
			{#if cart.length === 0}
				<p class="empty">Noch nichts ausgewählt.</p>
			{:else}
				{#each cart as line (line.productId)}
					<div class="cart-line">
						<button class="cart-line-label" onclick={() => (qtyModalProductId = line.productId)}>
							{line.qty}× {line.name}
						</button>
						<span class="cart-line-right">
							{(line.qty * line.price).toFixed(2)}&nbsp;€
							<button class="remove" onclick={() => removeFromCart(line.productId)} aria-label="Entfernen">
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
			<Button disabled={cart.length === 0} onclick={sendOrder}>Bestellung senden</Button>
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

	.qty-badge {
		flex-shrink: 0;
		background: var(--color-ok);
		color: white;
		border: none;
		border-radius: 999px;
		min-width: 2.2em;
		height: 2.2em;
		padding: 0 0.5em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.95rem;
		font-weight: 700;
		cursor: pointer;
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

	.cart-line {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--space-2) 0;
		border-bottom: 1px solid var(--color-border);
	}

	.cart-line-label {
		border: none;
		background: none;
		font: inherit;
		color: inherit;
		text-align: left;
		cursor: pointer;
		min-height: var(--tap-min);
		padding: 0;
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
