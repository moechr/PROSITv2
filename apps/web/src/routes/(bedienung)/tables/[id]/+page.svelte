<script lang="ts">
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import { browser } from '$app/environment';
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
	import { subscribeToEvents } from '$lib/sse';
	import type { ServerOrder } from '$lib/orderstate/orderStatus';
	import { session } from '$lib/session.svelte';

	let tableId = $derived($page.params.id ?? '');
	let table = $derived.by(() => {
		const found = catalog.tableById(tableId);
		return found ? { ...found.table, roomLabel: found.roomLabel } : undefined;
	});

	// Statuseinblick fürs eigene Tisch nicht mehr als eigene Ansicht mit
	// Umschalter, sondern als schmale, einklappbare Zeile über der
	// Essensauswahl (die den meisten Bildschirmplatz braucht) — das
	// häufigste, zeitkritische Bedürfnis ("wo bleibt das Essen?", Gast steht
	// direkt davor) bleibt ein Fingertipp entfernt, ohne dafür eine ganze
	// Bildschirmbreite zu opfern. Der vollständige, tischübergreifende
	// Statusüberblick lebt jetzt allein in "Meine Bestellungen".
	let statusExpanded = $state(false);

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

	// SSE (Ebene 4) treibt die Aktualisierung nahezu in Echtzeit; das lange
	// Poll-Intervall bleibt als Fallback, falls die SSE-Verbindung dauerhaft
	// nicht zustande kommt (siehe orderstate/api.ts).
	$effect(() => startPolling(reloadStatus, POLL_INTERVAL_MS));
	$effect(() =>
		subscribeToEvents((event) => {
			if (event.type === 'orders') reloadStatus();
		})
	);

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

	/** Noch nicht servierte/stornierte Positionen dieses Tisches — Badge an der Status-Einblendzeile. */
	let openCount = $derived(
		serverOrders
			.flatMap((o) => o.lines)
			.filter((l) => l.status !== 'serviert' && l.status !== 'storniert').length
	);

	const CART_DRAFT_PREFIX = 'prosit-cart-draft-';

	function loadCartDraft(id: string): CartLine[] {
		if (!browser) return [];
		try {
			const raw = localStorage.getItem(CART_DRAFT_PREFIX + id);
			return raw ? (JSON.parse(raw) as CartLine[]) : [];
		} catch {
			return [];
		}
	}

	function saveCartDraft(id: string, lines: CartLine[]) {
		if (!browser) return;
		try {
			if (lines.length === 0) localStorage.removeItem(CART_DRAFT_PREFIX + id);
			else localStorage.setItem(CART_DRAFT_PREFIX + id, JSON.stringify(lines));
		} catch {
			// Speicher voll/gesperrt — Entwurf übersteht einen Reload dann eben nicht, kein Absturz.
		}
	}

	let cart = $state<CartLine[]>([]);
	let cartOpen = $state(false);
	let editingLineId = $state<string | null>(null);

	// Ein noch nicht abgeschickter Warenkorb lebt bisher nur im Komponenten-
	// Zustand — ein Reload mitten in der Zusammenstellung (Absturz, App vom
	// OS beendet, versehentliches Neuladen) würde ihn sonst wortlos verwerfen,
	// anders als ein bereits gesendeter Auftrag, den die Outbox schützt.
	// Deshalb pro Tisch in localStorage gespiegelt, geleert sobald der
	// Warenkorb leer wird (auch nach dem Senden, das cart = [] setzt).
	let cartLoadedForTable = '';
	$effect(() => {
		if (!tableId || tableId === cartLoadedForTable) return;
		cartLoadedForTable = tableId;
		cart = loadCartDraft(tableId);
	});
	$effect(() => {
		if (tableId) saveCartDraft(tableId, cart);
	});

	// TODO: kommt später aus der Rolle/Berechtigung des angemeldeten Personals
	// (OrderSprinter gated das über ein eigenes Recht `rightchangeprice`).
	const mayChangePrice = true;

	let cartCount = $derived(countUnits(cart));
	let cartTotal = $derived(sumCart(cart));
	let editingLine = $derived(cart.find((l) => l.lineId === editingLineId));

	// Kurzes, rein visuelles Feedback "das ist im Warenkorb gelandet" — bei
	// Tippgeschwindigkeit im Trubel sonst leicht zu übersehen, dass ein Tipp
	// überhaupt angekommen ist. `prefers-reduced-motion` ist bereits global
	// in tokens.css abgedeckt (Animationen dort komplett deaktiviert).
	let cartPulse = $state(false);
	function triggerCartPulse() {
		cartPulse = false;
		requestAnimationFrame(() => (cartPulse = true));
	}

	function addToCart(product: Product) {
		if (!product.available) return;
		cart = addUnit(cart, product);
		triggerCartPulse();
	}

	function applyChanges(changes: LineChanges, scope: 'one' | 'all') {
		if (!editingLineId) return;
		cart = applyLineChanges(cart, editingLineId, changes, scope);
	}

	// Schließt sofort, statt auf das Ergebnis zu warten: `createOrder` löst
	// schon nach dem lokalen IndexedDB-Schreiben auf (Outbox-Prinzip, Ebene 1),
	// nicht erst nach der Server-Antwort — ein Warten im Warenkorb-Dialog, bis
	// "bestätigt"/"ausverkauft" feststeht, würde die Bedienung genau an der
	// Stelle aufhalten, die die Outbox eigentlich nicht-blockierend halten
	// soll. Der Sendestatus (wird gesendet → bestätigt/ausverkauft) läuft
	// stattdessen unaufdringlich im Hintergrund in "Gerade abgeschickt" weiter,
	// sichtbar sobald der Warenkorb zu ist.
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
		await outbox.createOrder(table.id, `${table.roomLabel} - ${table.label}`, lines, session.currentUser);
		cart = [];
		cartOpen = false;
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
		{#if serverOrders.length > 0}
			<button
				class="icon-toggle"
				class:active={statusExpanded}
				onclick={() => (statusExpanded = !statusExpanded)}
				aria-label="Status dieses Tisches"
				aria-expanded={statusExpanded}
			>
				<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					<rect x="5" y="4" width="14" height="17" rx="2" />
					<path d="M9 3h6a1 1 0 0 1 1 1v1H8V4a1 1 0 0 1 1-1Z" />
					<path d="M9 12l2 2 4-4" />
				</svg>
				{#if openCount > 0}
					<span class="badge">{openCount}</span>
				{/if}
			</button>
		{/if}
		<button
			class="icon-toggle"
			class:pulse={cartPulse}
			onclick={() => (cartOpen = !cartOpen)}
			onanimationend={() => (cartPulse = false)}
			aria-label="Warenkorb"
		>
			<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
				<circle cx="9" cy="20" r="1.4" fill="currentColor" stroke="none" />
				<circle cx="18" cy="20" r="1.4" fill="currentColor" stroke="none" />
				<path d="M2 3h2l2.4 12.2a2 2 0 0 0 2 1.6h8.2a2 2 0 0 0 2-1.6L21 7H6" />
			</svg>
			{#if cartCount > 0}
				<span class="badge">{cartCount}</span>
			{/if}
		</button>
	</header>

	{#if statusExpanded}
		<section class="status-view">
			{#if statusError}
				<p class="error">{statusError}</p>
			{/if}
			<TableOrderStatus orders={serverOrders} onServe={serveLine} onCancel={cancelOrderLine} />
		</section>
	{/if}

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

	{#if tableOrders.length > 0}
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
			{#if cart.length === 0}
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
		gap: var(--space-3);
		padding: var(--space-4);
	}

	.topbar h1 {
		margin: 0;
		font-size: 1.15rem;
		flex: 1;
		min-width: 0;
	}

	.back,
	.icon-toggle {
		min-height: var(--tap-min);
		min-width: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-size: 1.1rem;
		font-weight: 600;
		cursor: pointer;
	}

	/* Eigenes SVG statt Emoji (🛒): Emoji-Glyphen ignorieren `color` und
	   bringen ihre eigene, plattformabhängige Farbgebung mit — auf der
	   dunklen Akzentfläche kaum zu erkennen. `currentColor` garantiert
	   denselben (bewusst hohen) Kontrast wie der Rest des Buttons. */
	.icon-toggle {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0 var(--space-3);
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	.icon-toggle.active {
		box-shadow: inset 0 0 0 2px var(--color-accent-contrast);
	}

	.icon-toggle.pulse {
		animation: cart-pulse 0.4s ease;
	}

	@keyframes cart-pulse {
		0% {
			transform: scale(1);
		}
		35% {
			transform: scale(1.22);
		}
		100% {
			transform: scale(1);
		}
	}

	.badge {
		position: absolute;
		top: -0.35em;
		right: -0.35em;
		background: var(--color-warn);
		color: white;
		border-radius: 999px;
		min-width: 1.5em;
		height: 1.5em;
		padding: 0 0.3em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.72rem;
		font-weight: 700;
		border: 2px solid var(--color-bg);
	}

	.status-view {
		padding: 0 var(--space-4) var(--space-4);
		border-bottom: 1px solid var(--color-border);
		margin-bottom: var(--space-2);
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
