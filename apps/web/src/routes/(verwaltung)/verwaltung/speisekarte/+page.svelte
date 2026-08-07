<script lang="ts">
	import NumericKeypad from '$lib/components/NumericKeypad.svelte';
	import ProductEditor from '$lib/components/admin/ProductEditor.svelte';
	import {
		createProduct,
		deleteProduct,
		fetchProductsAdmin,
		updateProduct,
		type AdminProduct,
		type ProductInput
	} from '$lib/admin/api';
	import { catalog, LOW_STOCK_THRESHOLD } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { scrollLock } from '$lib/scrollLock';

	/**
	 * Speisekarten-Verwaltung (Ebene 11, aus OrderSprinter/Bassist-Abgleich,
	 * siehe docs/architecture.md) -- eigene Admin-Sicht (`fetchProductsAdmin`,
	 * inkl. Zutaten-Basisprodukten) statt der schon vorhandenen, für die
	 * Bestellansicht gefilterten `catalog.products`. Andere verbundene Geräte
	 * bekommen eine Änderung hier ganz normal über das schon bestehende
	 * SSE-"menu"-Event mit (siehe catalog.svelte.ts), diese Seite selbst lädt
	 * nach jeder eigenen Aktion einfach direkt neu.
	 */
	let products = $state<AdminProduct[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);

	async function load() {
		try {
			products = await fetchProductsAdmin();
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Speisekarte konnte nicht geladen werden');
		} finally {
			loading = false;
		}
	}
	load();

	let categories = $derived([...new Set(products.map((p) => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de')));

	interface Group {
		category: string;
		items: AdminProduct[];
	}
	let groups = $derived.by((): Group[] => {
		const byCategory = new Map<string, AdminProduct[]>();
		for (const p of products) {
			const list = byCategory.get(p.category);
			if (list) list.push(p);
			else byCategory.set(p.category, [p]);
		}
		return [...byCategory.entries()]
			.map(([category, items]) => ({ category, items }))
			.sort((a, b) => (a.category || 'zzz').localeCompare(b.category || 'zzz', 'de'));
	});

	/** Farbcodierung wie bei Bassists Warenbestandsansicht, aber an PROSITs eigene Bestandsschwelle angelehnt statt Bassists festem ">10" (siehe LOW_STOCK_THRESHOLD, schon anderswo für "nur noch N×" in der Bestellansicht genutzt). */
	function stockVariant(stock: number | null): 'unlimited' | 'ok' | 'low' | 'out' {
		if (stock === null) return 'unlimited';
		if (stock <= 0) return 'out';
		if (stock <= LOW_STOCK_THRESHOLD) return 'low';
		return 'ok';
	}

	let editing = $state<AdminProduct | 'new' | null>(null);

	async function handleSave(input: ProductInput) {
		if (editing === 'new') {
			await createProduct(input);
		} else if (editing) {
			await updateProduct(editing.id, input);
		}
		await load();
	}

	async function remove(product: AdminProduct) {
		if (!confirm(`"${product.name}" wirklich löschen?`)) return;
		try {
			await deleteProduct(product.id);
			await load();
		} catch (err) {
			error = friendlyError(err, 'Produkt konnte nicht gelöscht werden');
		}
	}

	// Schneller Bestands-Editor (hands-on-Vorbild Bassist: Zahl antippen, mit
	// dem ohnehin vorhandenen NumericKeypad statt eines vollen
	// Bearbeiten-Dialogs nur fürs Nachjustieren des Bestands während des
	// Fests) -- reine Ziffern, kein `formatDisplay` nötig (Bestand ist immer
	// eine ganze Zahl, anders als der Cent-Betrag im Zahldialog).
	let stockEditTarget = $state<AdminProduct | null>(null);
	let stockSaving = $state(false);
	let stockError = $state('');

	async function confirmStock(digits: string) {
		if (!stockEditTarget) return;
		stockSaving = true;
		stockError = '';
		try {
			const { id, ...rest } = stockEditTarget;
			await updateProduct(id, { ...rest, stock: parseInt(digits, 10) });
			stockEditTarget = null;
			await load();
		} catch (err) {
			stockError = friendlyError(err, 'Bestand konnte nicht gespeichert werden');
		} finally {
			stockSaving = false;
		}
	}
</script>

<svelte:head>
	<title>Verwaltung · Speisekarte</title>
</svelte:head>

<section>
	<div class="head-row">
		<h2>Speisekarte</h2>
		<button class="add" onclick={() => (editing = 'new')}>+ Neues Produkt</button>
	</div>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if loading}
		<p class="muted">Lädt…</p>
	{:else if products.length === 0}
		<p class="muted">Noch keine Produkte angelegt.</p>
	{:else}
		{#each groups as group (group.category)}
			<div class="category-card">
				<h3>{group.category || '(ohne Kategorie)'}</h3>
				<ul class="product-list">
					{#each group.items as product (product.id)}
						{@const variant = stockVariant(product.stock)}
						<li class="product-row" class:pseudo={product.isPseudo}>
							<span class="name">
								{product.name}
								{#if product.isPseudo}<span class="pseudo-tag">nur Zutat</span>{/if}
							</span>
							<span class="price">{product.price.toFixed(2)}&nbsp;€</span>
							<button
								class="stock-badge variant-{variant}"
								onclick={() => {
									stockEditTarget = product;
									stockError = '';
								}}
								aria-label="Bestand ändern"
							>
								{variant === 'unlimited' ? '∞' : product.stock}
							</button>
							<button class="icon-btn" onclick={() => (editing = product)} aria-label="{product.name} bearbeiten">
								<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
									<path d="M12 20h9" />
									<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
								</svg>
							</button>
							<button class="icon-btn remove" onclick={() => remove(product)} aria-label="{product.name} löschen">✕</button>
						</li>
					{/each}
				</ul>
			</div>
		{/each}
	{/if}
</section>

{#if editing}
	<ProductEditor
		product={editing === 'new' ? null : editing}
		{products}
		stations={catalog.stations}
		{categories}
		onSave={handleSave}
		onClose={() => (editing = null)}
	/>
{/if}

{#if stockEditTarget}
	<div class="backdrop" use:scrollLock onclick={() => (stockEditTarget = null)} role="presentation"></div>
	<div class="keypad-sheet">
		<p class="keypad-title">Bestand · {stockEditTarget.name}</p>
		{#if stockError}
			<p class="error">{stockError}</p>
		{/if}
		<NumericKeypad label="Bestand" maxLength={4} onConfirm={confirmStock} />
		<button class="keypad-close" disabled={stockSaving} onclick={() => (stockEditTarget = null)}>Schließen</button>
	</div>
{/if}

<style>
	.head-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		margin-bottom: var(--space-3);
	}

	h2 {
		font-size: 1.05rem;
		margin: 0;
	}

	.add {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}

	.muted {
		color: var(--color-text-muted);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.category-card {
		margin-bottom: var(--space-4);
	}

	.category-card h3 {
		font-size: 0.85rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--color-text-muted);
		margin: 0 0 var(--space-2);
	}

	.product-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.product-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.product-row.pseudo {
		opacity: 0.75;
	}

	.name {
		flex: 1;
		min-width: 0;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.pseudo-tag {
		margin-left: 0.5em;
		font-size: 0.72em;
		font-weight: 600;
		text-transform: uppercase;
		color: var(--color-text-muted);
	}

	.price {
		flex-shrink: 0;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.stock-badge {
		flex-shrink: 0;
		min-width: 2.4em;
		height: 1.9em;
		padding: 0 0.5em;
		border-radius: 999px;
		border: none;
		font-weight: 700;
		font-size: 0.85rem;
		cursor: pointer;
	}

	.stock-badge.variant-unlimited {
		background: var(--color-bg);
		color: var(--color-text-muted);
		border: 1px solid var(--color-border);
	}

	.stock-badge.variant-ok {
		background: var(--color-ok-bg);
		color: var(--color-ok);
	}

	.stock-badge.variant-low {
		background: var(--color-warn-bg);
		color: var(--color-warn);
	}

	.stock-badge.variant-out {
		background: var(--color-crit-bg);
		color: var(--color-crit);
	}

	.icon-btn {
		flex-shrink: 0;
		width: var(--tap-min);
		min-height: var(--tap-min);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.icon-btn.remove {
		color: var(--color-crit);
		font-weight: 700;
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

	.keypad-title {
		margin: 0;
		text-align: center;
		font-weight: 700;
	}

	.keypad-close {
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font-weight: 600;
		font-size: 0.95rem;
		cursor: pointer;
	}
</style>
