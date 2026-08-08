<script lang="ts">
	import { goto } from '$app/navigation';
	import CategoryTabs from '$lib/components/CategoryTabs.svelte';
	import MessagesButton from '$lib/components/MessagesButton.svelte';
	import NumericKeypad from '$lib/components/NumericKeypad.svelte';
	import { addUnit, cartCount, cartTotal, type CartLine } from '$lib/cart';
	import { apiBase } from '$lib/api';
	import { catalog, isLowStock } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { newId } from '$lib/id';
	import { payTable } from '$lib/orderstate/api';
	import { session } from '$lib/session.svelte';
	import { submitOrder } from '$lib/api';
	import { swipeTabs } from '$lib/swipeTabs';

	/**
	 * Direktverkauf/Bon-Verkauf (Ebene 11, hands-on gemeldet, 2026-08-08:
	 * "dann soll es auch einen direktverkaufsmöglichkeit geben. dies aber
	 * nur, wenn es in der konfig aktiviert wird... Der kunde erhält einen
	 * Bon, den gibt er an der ausgabe ab") -- eine zentrale Kasse: Artikel
	 * wählen, sofort kassieren, Bon mit fortlaufender Nummer. Der Gast läuft
	 * damit zu den zuständigen Ausgabestellen (siehe die Prioritäts-Badge
	 * dort, StationOpenOrders.svelte) -- kein separater Einlöse-Schritt
	 * nötig, das Abholen IST der ganz normale "fertig machen"-Vorgang, den
	 * es dort schon gibt.
	 *
	 * Bewusst NICHT über die Outbox (Ebene 1/2, offline-first/optimistisch)
	 * -- ein Direktverkauf braucht eine echte, synchrone Serverbestätigung
	 * BEVOR kassiert wird (Bon-Nummer + tatsächlich verfügbare Ware), nicht
	 * "wird schon ankommen". `submitOrder` (apps/web/src/lib/api.ts) ist
	 * genau der direkte, synchrone Baustein, den die Outbox selbst intern
	 * auch verwendet -- hier nur ohne den Offline-Wrapper drumherum.
	 * Ebenso `payTable` direkt (dieselbe Funktion wie PaymentDialog.svelte),
	 * kein neuer Zahlungs-Endpunkt nötig: ein Direktverkauf ist serverseitig
	 * einfach eine ganz normale Tisch-Bestellung, die sofort komplett
	 * bezahlt wird (siehe routes/direktverkauf.ts für die Bon-Nummer-Vergabe).
	 */
	let cart = $state<CartLine[]>([]);

	let categoryTabs = $derived(
		catalog.categories.filter((c) => catalog.products.some((p) => p.categoryId === c.id)).map((c) => ({ id: c.id, label: c.name }))
	);
	let activeCategory = $state('');
	$effect(() => {
		if (!activeCategory && categoryTabs.length > 0) activeCategory = categoryTabs[0].id;
	});
	let visibleProducts = $derived(catalog.products.filter((p) => p.categoryId === activeCategory));

	function addToCart(product: { id: string; name: string; price: number; available: boolean }) {
		if (!product.available) return;
		cart = addUnit(cart, product);
	}

	let total = $derived(cartTotal(cart));
	let count = $derived(cartCount(cart));

	// ── Kassieren ────────────────────────────────────────────────────────
	type Step = 'cart' | 'checkout' | 'done';
	let step = $state<Step>('cart');
	let booking = $state(false);
	let bookError = $state('');
	let soldOutNames = $state<string[]>([]);
	let ticketLabel = $state('');
	let ticketTableId = $state('');
	let bookedLines = $state<{ lineId: string; qty: number }[]>([]);

	let givenText = $state('');
	let keypadOpen = $state(false);
	let paying = $state(false);
	let payError = $state('');

	function centsToAmountText(digits: string): string {
		const cents = parseInt(digits, 10) || 0;
		return (cents / 100).toFixed(2);
	}
	function formatGivenDigits(digits: string): string {
		return `${centsToAmountText(digits).replace('.', ',')} €`;
	}
	let givenAmount = $derived.by(() => {
		const parsed = parseFloat(givenText.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : null;
	});
	let change = $derived(givenAmount !== null ? Math.max(0, Math.round((givenAmount - total) * 100) / 100) : 0);

	async function startCheckout() {
		if (cart.length === 0) return;
		step = 'checkout';
		booking = true;
		bookError = '';
		soldOutNames = [];
		try {
			const ticketRes = await fetch(`${apiBase}/direktverkauf/ticket`, { method: 'POST' });
			if (!ticketRes.ok) {
				const body = (await ticketRes.json().catch(() => null)) as { message?: string } | null;
				throw new Error(body?.message ?? `Bon konnte nicht angelegt werden (${ticketRes.status})`);
			}
			const ticket = (await ticketRes.json()) as { tableId: string; ticketLabel: string };
			ticketTableId = ticket.tableId;
			ticketLabel = ticket.ticketLabel;

			const lines = cart.map((l) => ({
				lineId: newId(),
				productId: l.productId,
				name: l.name,
				price: l.basePrice,
				qty: l.qty,
				note: l.note,
				result: 'ausstehend' as const
			}));
			const result = await submitOrder(newId(), lines, {
				context: { tableId: ticket.tableId, tableLabel: ticket.ticketLabel, waiterName: session.currentUser }
			});

			const soldOutIds = new Set(result.lineResults.filter((r) => r.result === 'ausverkauft').map((r) => r.lineId));
			soldOutNames = lines.filter((l) => soldOutIds.has(l.lineId)).map((l) => l.name);
			bookedLines = lines.filter((l) => !soldOutIds.has(l.lineId)).map((l) => ({ lineId: l.lineId, qty: l.qty }));

			if (bookedLines.length === 0) {
				bookError = 'Alle gewählten Artikel sind gerade ausverkauft -- nichts zu kassieren.';
			}
		} catch (err) {
			bookError = friendlyError(err, 'Bon konnte nicht angelegt werden');
		} finally {
			booking = false;
		}
	}

	async function confirmPayment() {
		if (bookedLines.length === 0) return;
		if (catalog.eventSettings.confirmBeforePayment) {
			if (!window.confirm(`${total.toFixed(2)} € jetzt kassieren?`)) return;
		}
		paying = true;
		payError = '';
		try {
			await payTable(ticketTableId, bookedLines, 0, session.currentUser);
			step = 'done';
		} catch (err) {
			payError = friendlyError(err, 'Kassieren fehlgeschlagen');
		} finally {
			paying = false;
		}
	}

	function newSale() {
		cart = [];
		step = 'cart';
		bookError = '';
		soldOutNames = [];
		ticketLabel = '';
		ticketTableId = '';
		bookedLines = [];
		givenText = '';
	}
</script>

<svelte:head>
	<title>Kasse · Direktverkauf</title>
</svelte:head>

{#if step === 'cart'}
	<header class="topbar">
		<MessagesButton />
		<button class="back" onclick={() => goto('/tables')} aria-label="Zurück">&#8617;</button>
		<h1>Kasse</h1>
	</header>

	<CategoryTabs tabs={categoryTabs} activeId={activeCategory} onSelect={(id) => (activeCategory = id)} />

	<div class="list" use:swipeTabs={{ tabs: categoryTabs, activeId: activeCategory, onSelect: (id) => (activeCategory = id) }}>
		{#each visibleProducts as product (product.id)}
			{@const inCartQty = cart.filter((l) => l.productId === product.id).reduce((sum, l) => sum + l.qty, 0)}
			<button
				class="product-row"
				disabled={!product.available}
				aria-label={!product.available ? `${product.name} Aus` : isLowStock(product) ? `${product.name} nur noch ${product.stock}×` : product.name}
				onclick={() => addToCart(product)}
			>
				<span class="product-main">
					<span class="title">{product.name}</span>
					{#if !product.available}
						<span class="subtitle">Aus</span>
					{:else if isLowStock(product)}
						<span class="subtitle low-stock">nur noch {product.stock}×</span>
					{/if}
				</span>
				{#if inCartQty > 0}
					<span class="qty-badge">{inCartQty}</span>
				{/if}
				<span class="price">{product.price.toFixed(2)}&nbsp;€</span>
			</button>
		{/each}
	</div>

	{#if count > 0}
		<button class="checkout-bar" onclick={startCheckout}>
			<span>{count}× · {total.toFixed(2)}&nbsp;€</span>
			<span>Kassieren</span>
		</button>
	{/if}
{:else if step === 'checkout'}
	<div class="checkout">
		<h1>Kassieren</h1>
		{#if booking}
			<p class="hint">Bon wird angelegt…</p>
		{:else if bookError}
			<p class="error">{bookError}</p>
			<button class="secondary" onclick={newSale}>Neuer Verkauf</button>
		{:else}
			<p class="ticket-hint">Bon <strong>{ticketLabel}</strong></p>
			{#if soldOutNames.length > 0}
				<p class="error">Gerade ausverkauft, nicht im Bon: {soldOutNames.join(', ')}</p>
			{/if}
			<p class="total">Zu zahlen: {total.toFixed(2).replace('.', ',')}&nbsp;€</p>

			<button class="given-toggle" onclick={() => (keypadOpen = true)}>
				{givenText ? `Erhalten: ${givenText.replace('.', ',')} €` : 'Erhaltenen Betrag eingeben (optional)'}
			</button>
			{#if givenAmount !== null && givenAmount >= total}
				<p class="change">Rückgeld: {change.toFixed(2).replace('.', ',')}&nbsp;€</p>
			{/if}

			{#if payError}
				<p class="error">{payError}</p>
			{/if}

			<button class="primary" onclick={confirmPayment} disabled={paying}>
				{paying ? 'Wird gebucht…' : 'Als bezahlt markieren'}
			</button>
			<button class="secondary" onclick={newSale} disabled={paying}>Abbrechen</button>
		{/if}
	</div>

	{#if keypadOpen}
		<div class="backdrop" onclick={() => (keypadOpen = false)} role="presentation"></div>
		<div class="keypad-sheet">
			<NumericKeypad label="Erhalten" maxLength={6} formatDisplay={formatGivenDigits} onConfirm={(digits) => ((givenText = centsToAmountText(digits)), (keypadOpen = false))} />
			<button class="keypad-close" onclick={() => (keypadOpen = false)}>Schließen</button>
		</div>
	{/if}
{:else}
	<div class="checkout done">
		<h1>Bon Nr. {ticketLabel}</h1>
		<p class="hint">Bezahlt -- an der Ausgabestelle abholen.</p>
		<button class="primary" onclick={newSale}>Neuer Verkauf</button>
	</div>
{/if}

<style>
	.topbar {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-4);
	}

	.back {
		flex-shrink: 0;
		width: var(--tap-min);
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-size: 1.2rem;
		cursor: pointer;
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
		flex: 1;
	}

	.list {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3) var(--space-4) 6rem;
	}

	.product-row {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: var(--tap-min);
		padding: var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		text-align: left;
		cursor: pointer;
	}

	.product-row:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.product-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.title {
		font-weight: 600;
	}

	.subtitle {
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.subtitle.low-stock {
		color: var(--color-warn);
	}

	.qty-badge {
		flex-shrink: 0;
		min-width: 1.8em;
		height: 1.8em;
		padding: 0 0.4em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 700;
		font-size: 0.85rem;
	}

	.price {
		flex-shrink: 0;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.checkout-bar {
		position: fixed;
		left: var(--space-4);
		right: var(--space-4);
		/* Über der app-weiten Bottom-Nav aus (bedienung)/+layout.svelte,
		   sonst überlappen sich beide fixed-positionierten Leisten und die
		   Nav gewinnt den Klick (real gefunden: "Kassieren" reagierte nicht).
		   Gleiche Abstandsformel wie deren eigenes `.content`-Padding dort. */
		bottom: calc(var(--tap-min) + var(--space-4) + var(--space-3));
		min-height: var(--tap-min);
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 var(--space-4);
		border-radius: var(--radius);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 700;
		font-size: 1.05rem;
		cursor: pointer;
		box-shadow: 0 4px 16px rgb(0 0 0 / 20%);
	}

	.checkout {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-4);
		max-width: 24rem;
		margin: 0 auto;
	}

	.checkout.done {
		align-items: center;
		text-align: center;
		padding-top: 20vh;
	}

	.hint {
		color: var(--color-text-muted);
	}

	.ticket-hint {
		font-size: 1.1rem;
	}

	.total {
		font-size: 1.3rem;
		font-weight: 700;
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.change {
		color: var(--color-ok, var(--color-accent));
		font-weight: 600;
	}

	.given-toggle {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		text-align: left;
		cursor: pointer;
	}

	.primary {
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 700;
		font-size: 1.05rem;
		cursor: pointer;
	}

	.primary:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.secondary {
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		cursor: pointer;
	}

	.backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 40%);
		z-index: 40;
	}

	.keypad-sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 41;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-4);
		background: var(--color-surface);
		border-radius: var(--radius) var(--radius) 0 0;
		box-shadow: 0 -4px 20px rgb(0 0 0 / 15%);
	}

	.keypad-close {
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font-weight: 600;
		cursor: pointer;
	}
</style>
