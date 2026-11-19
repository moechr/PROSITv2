<script lang="ts">
	import { betrag, t } from '$lib/i18n/index.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import NumericKeypad from '$lib/components/NumericKeypad.svelte';
	import ProductEditor from '$lib/components/admin/ProductEditor.svelte';
	import {
		createCategory,
		createProduct,
		deleteCategory,
		deleteProduct,
		fetchProductsAdmin,
		moveCategory,
		moveProduct,
		renameCategory,
		sortProductsAlphabetically,
		updateProduct,
		type AdminProduct,
		type ProductInput
	} from '$lib/admin/api';
	import { catalog, LOW_STOCK_THRESHOLD, type Category } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';

	/**
	 * Speisekarten-Verwaltung (Ebene 11, aus dem OrderSprinter-Abgleich,
	 * siehe docs/architecture.md) -- eigene Admin-Sicht (`fetchProductsAdmin`,
	 * inkl. Zutaten-Basisprodukten) statt der schon vorhandenen, für die
	 * Bestellansicht gefilterten `catalog.products`. Kategorien kommen direkt
	 * aus `catalog.categories` (ein eigenes Objekt seit Ebene 11, siehe dort)
	 * -- andere verbundene Geräte bekommen eine Änderung hier ganz normal
	 * über das schon bestehende SSE-"menu"-Event mit, diese Seite selbst
	 * stößt nach jeder eigenen Aktion zusätzlich `catalog.refreshCatalog()`
	 * an, um nicht auf den Roundtrip warten zu müssen.
	 */
	let products = $state<AdminProduct[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);

	async function load() {
		try {
			products = await fetchProductsAdmin();
			error = null;
		} catch (err) {
			error = friendlyError(err, t('speisekarte.ladenFehler'));
		} finally {
			loading = false;
		}
	}
	load();

	/**
	 * Komponenten (is_pseudo) sind der Speisekarte nicht untergeordnet
	 * (hands-on gemeldet, 2026-08-08: "die Komponenten sind übergeordnet ...
	 * darf nichts mit der Speisekarte zu tun haben") -- eigene, flache Liste
	 * ohne Kategorie-Gruppierung statt in `groups` unten mitzulaufen. Server
	 * erzwingt inzwischen ohnehin `categoryId: null` für sie (menu.ts), hier
	 * zusätzlich komplett aus der kategorisierten Speisekarte ausgeschlossen.
	 */
	let components = $derived(products.filter((p) => p.isPseudo));
	let orderableProducts = $derived(products.filter((p) => !p.isPseudo));

	/**
	 * "Zuordnung offen" (hands-on gemeldet, 2026-08-08: "die produktzordnung
	 * ist noch etwas komisch... ein produkt ohne kategorie sollte noch
	 * separat auftauchen damit es zugeordnet werden kann") -- Produkte ohne
	 * Kategorie UND/ODER ohne Ausgabestelle landen jetzt in einer eigenen,
	 * auffälligen Übersicht ganz oben statt nur unauffällig als "Ohne
	 * Kategorie"-Gruppe am Ende der normal gruppierten Liste. Kein Drag&Drop
	 * dafür (bewusst, wie schon bei der Kategorie-Sortierung: "Auf/Ab statt
	 * vollem Drag&Drop" -- auf einem Handy/Tablet hinterm Tresen unzuverlässig
	 * und kollidiert mit dem Scrollen der Liste), stattdessen ein Dropdown
	 * direkt in der Zeile, das sofort beim Auswählen speichert -- gleiches
	 * "kein voller Dialog nötig"-Prinzip wie beim Bestands-Schnelleditor
	 * (Zahl antippen -> Zifferblock) weiter unten.
	 */
	let needsAssignment = $derived(orderableProducts.filter((p) => p.categoryId === null || p.stationId === null));

	interface Group {
		categoryId: string;
		items: AdminProduct[];
	}
	/**
	 * Reihenfolge nach `catalog.categories` (feste Sortierung, siehe dort).
	 * Produkte ganz ohne Kategorie laufen hier NICHT mehr mit (kein "Ohne
	 * Kategorie" am Ende) -- die tauchen jetzt ausschließlich oben in
	 * "Zuordnung offen" auf, damit sie nicht an zwei Stellen gleichzeitig
	 * (und damit potenziell übersehbar) gelistet sind.
	 */
	let groups = $derived.by((): Group[] => {
		const byCategory = new Map<string, AdminProduct[]>();
		for (const p of orderableProducts) {
			if (p.categoryId === null) continue;
			const list = byCategory.get(p.categoryId);
			if (list) list.push(p);
			else byCategory.set(p.categoryId, [p]);
		}
		const ordered: Group[] = [];
		for (const cat of catalog.categories) {
			const items = byCategory.get(cat.id);
			if (items) ordered.push({ categoryId: cat.id, items });
		}
		return ordered;
	});

	// Dropdown in der "Zuordnung offen"-Zeile speichert sofort, kein
	// Speichern-Button/Dialog -- gleiches Muster wie `confirmStock` unten.
	let assignBusy = $state(new Set<string>());

	async function quickAssign(product: AdminProduct, patch: { categoryId?: string | null; stationId?: string | null }) {
		const next = new Set(assignBusy);
		next.add(product.id);
		assignBusy = next;
		try {
			const { id, ...rest } = product;
			await updateProduct(id, { ...rest, ...patch });
			await load();
			await catalog.refreshCatalog();
		} catch (err) {
			error = friendlyError(err, t('drucker.zuordnungFehler'));
		} finally {
			const cleared = new Set(assignBusy);
			cleared.delete(product.id);
			assignBusy = cleared;
		}
	}

	/** An PROSITs eigene Bestandsschwelle angelehnt (siehe LOW_STOCK_THRESHOLD, schon anderswo für "nur noch N×" in der Bestellansicht genutzt). */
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
		if (!confirm(t('speisekarte.wirklichLoeschen', { name: product.name }))) return;
		try {
			await deleteProduct(product.id);
			await load();
		} catch (err) {
			error = friendlyError(err, t('speisekarte.produktLoeschenFehler'));
		}
	}

	// Sortierung innerhalb einer Kategorie (Ebene 11, hands-on gemeldet,
	// 2026-08-08: "die sortierung der speisekarte sollte auch innerhalb einer
	// kategorie angepasst werden können. gerne auch mit einem button
	// alphabetisch sortieren") -- gleiches Auf/Ab-Muster wie bei den
	// Kategorien selbst oben, plus ein Bulk-Button pro Kategorie. Bewusst nur
	// für die kategorisierte Speisekarte, nicht für die Komponenten (die sind
	// der Speisekarte/den Kategorien absichtlich nicht untergeordnet, siehe
	// Kommentar bei `components` oben).
	let productBusy = $state(new Set<string>());
	let sortBusy = $state(new Set<string>());

	async function moveProductAction(id: string, direction: 'up' | 'down') {
		const next = new Set(productBusy);
		next.add(id);
		productBusy = next;
		try {
			await moveProduct(id, direction);
			await load();
		} catch (err) {
			error = friendlyError(err, t('speisekarte.produktVerschiebenFehler'));
		} finally {
			const cleared = new Set(productBusy);
			cleared.delete(id);
			productBusy = cleared;
		}
	}

	async function sortAlphabetical(categoryId: string | null) {
		const key = categoryId ?? 'none';
		const next = new Set(sortBusy);
		next.add(key);
		sortBusy = next;
		try {
			await sortProductsAlphabetically(categoryId);
			await load();
		} catch (err) {
			error = friendlyError(err, t('speisekarte.sortierenFehler'));
		} finally {
			const cleared = new Set(sortBusy);
			cleared.delete(key);
			sortBusy = cleared;
		}
	}

	// Schneller Bestands-Editor (Zahl antippen, mit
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
			stockError = friendlyError(err, t('speisekarte.bestandFehler'));
		} finally {
			stockSaving = false;
		}
	}

	// Kategorien-Verwaltung (hands-on gemeldet, 2026-08-08: "eigene
	// Kategorien-Tabelle mit fester Sortierung") -- Auf/Ab statt vollem
	// Drag&Drop, reicht für die bei einem Vereinsfest üblichen paar Kategorien.
	let categoryError = $state('');
	let newCategoryName = $state('');
	let renamingId = $state<string | null>(null);
	let renameText = $state('');
	let categoryBusy = $state(new Set<string>());

	async function addCategory() {
		const name = newCategoryName.trim();
		if (!name) return;
		try {
			await createCategory(name);
			newCategoryName = '';
			categoryError = '';
			await catalog.refreshCatalog();
		} catch (err) {
			categoryError = friendlyError(err, t('speisekarte.kategorieAnlegenFehler'));
		}
	}

	function startRename(cat: Category) {
		renamingId = cat.id;
		renameText = cat.name;
	}

	async function confirmRename(id: string) {
		const name = renameText.trim();
		if (!name) return;
		try {
			await renameCategory(id, name);
			renamingId = null;
			categoryError = '';
			await catalog.refreshCatalog();
		} catch (err) {
			categoryError = friendlyError(err, t('speisekarte.kategorieUmbenennenFehler'));
		}
	}

	async function move(id: string, direction: 'up' | 'down') {
		const next = new Set(categoryBusy);
		next.add(id);
		categoryBusy = next;
		try {
			await moveCategory(id, direction);
			await catalog.refreshCatalog();
		} catch (err) {
			categoryError = friendlyError(err, t('speisekarte.kategorieVerschiebenFehler'));
		} finally {
			const cleared = new Set(categoryBusy);
			cleared.delete(id);
			categoryBusy = cleared;
		}
	}

	async function removeCategory(cat: Category) {
		const affected = products.filter((p) => p.categoryId === cat.id).length;
		const warning =
			affected > 0
				? t('speisekarte.kategorieLoeschenFrage', { name: cat.name, anzahl: affected })
				: t('speisekarte.wirklichLoeschen', { name: cat.name });
		if (!confirm(warning)) return;
		try {
			await deleteCategory(cat.id);
			categoryError = '';
			await catalog.refreshCatalog();
			await load();
		} catch (err) {
			categoryError = friendlyError(err, t('speisekarte.kategorieLoeschenFehler'));
		}
	}
</script>

<svelte:head>
	<title>{t('speisekarte.seitentitel')}</title>
</svelte:head>

<section class="categories-section">
	<h2>{t('speisekarte.kategorien')}</h2>
	{#if categoryError}
		<p class="error">{categoryError}</p>
	{/if}
	{#if catalog.categories.length === 0}
		<p class="muted">{t('speisekarte.keineKategorien')}</p>
	{:else}
		<ul class="category-list">
			{#each catalog.categories as cat, i (cat.id)}
				<li class="category-row">
					{#if renamingId === cat.id}
						<input
							type="text"
							class="rename-input"
							bind:value={renameText}
							onkeydown={(e) => e.key === 'Enter' && confirmRename(cat.id)}
						/>
						<button class="icon-btn" onclick={() => confirmRename(cat.id)} aria-label={t('allgemein.uebernehmen')}>✓</button>
						<button class="icon-btn" onclick={() => (renamingId = null)} aria-label={t('allgemein.abbrechen')}>✕</button>
					{:else}
						<span class="cat-name">{cat.name}</span>
						<div class="cat-actions">
							<button
								class="icon-btn"
								disabled={i === 0 || categoryBusy.has(cat.id)}
								onclick={() => move(cat.id, 'up')}
								aria-label={t('speisekarte.nachOben', { name: cat.name })}
							>
								↑
							</button>
							<button
								class="icon-btn"
								disabled={i === catalog.categories.length - 1 || categoryBusy.has(cat.id)}
								onclick={() => move(cat.id, 'down')}
								aria-label={t('speisekarte.nachUnten', { name: cat.name })}
							>
								↓
							</button>
							<button class="icon-btn" onclick={() => startRename(cat)} aria-label={t('speisekarte.umbenennen', { name: cat.name })}>✎</button>
							<button class="icon-btn remove" onclick={() => removeCategory(cat)} aria-label={t('speisekarte.loeschen', { name: cat.name })}>✕</button>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
	<form class="add-category" onsubmit={(e) => (e.preventDefault(), addCategory())}>
		<input type="text" placeholder={t('speisekarte.neueKategorie')} bind:value={newCategoryName} />
		<button type="submit">{t('verwaltung.hinzufuegen')}</button>
	</form>
</section>

{#if needsAssignment.length > 0}
	<section class="assign-section">
		<div class="head-row">
			<h2>{t('speisekarte.zuordnungOffen')}</h2>
			<span class="hint">{t('speisekarte.ohneZuordnung', { anzahl: needsAssignment.length })}</span>
		</div>
		<ul class="product-list">
			{#each needsAssignment as product (product.id)}
				<li class="assign-row">
					<span class="name">{product.name}</span>
					<span class="price">{betrag(product.price)}</span>
					{#if product.categoryId === null}
						<label class="assign-field">
							<span>{t('speisekarte.kategorie')}</span>
							<select
								value=""
								disabled={assignBusy.has(product.id)}
								onchange={(e) => quickAssign(product, { categoryId: e.currentTarget.value || null })}
							>
								<option value="" disabled>{t('speisekarte.waehlen')}</option>
								{#each catalog.categories as c (c.id)}
									<option value={c.id}>{c.name}</option>
								{/each}
							</select>
						</label>
					{/if}
					{#if product.stationId === null}
						<label class="assign-field">
							<span>{t('ansicht.station')}</span>
							<select
								value=""
								disabled={assignBusy.has(product.id)}
								onchange={(e) => quickAssign(product, { stationId: e.currentTarget.value || null })}
							>
								<option value="" disabled>{t('speisekarte.waehlen')}</option>
								{#each catalog.stations as s (s.id)}
									<option value={s.id}>{s.name}</option>
								{/each}
							</select>
						</label>
					{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}

<!-- Eigener, von der Kategorie-Gruppierung getrennter Abschnitt (hands-on
     gemeldet, 2026-08-08: "die Komponenten sind übergeordnet ... darf
     nichts mit der Speisekarte zu tun haben") -- Komponenten (reine
     Zutaten-Bausteine für Kombigerichte) tauchen bewusst nicht in der nach
     Kategorien gruppierten Speisekarte weiter unten auf. -->
<section class="components-section">
	<div class="head-row">
		<h2>{t('speisekarte.komponenten')}</h2>
		<span class="hint">{t('speisekarte.komponentenHinweis')}</span>
	</div>
	{#if components.length === 0}
		<p class="muted">{t('speisekarte.keineKomponenten')}</p>
	{:else}
		<ul class="product-list">
			{#each components as product (product.id)}
				{@render productRow(product)}
			{/each}
		</ul>
	{/if}
</section>

<section>
	<div class="head-row">
		<h2>{t('verwaltung.reiter.speisekarte')}</h2>
		<button class="add" onclick={() => (editing = 'new')}>{t('speisekarte.neuesProdukt')}</button>
	</div>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if loading}
		<Loading />
	{:else if orderableProducts.length === 0}
		<p class="muted">{t('speisekarte.keineProdukte')}</p>
	{:else}
		{#each groups as group (group.categoryId ?? 'none')}
			<div class="category-card">
				<div class="head-row">
					<h3>{catalog.categoryLabel(group.categoryId)}</h3>
					<button
						class="sort-alpha"
						disabled={sortBusy.has(group.categoryId ?? 'none') || group.items.length < 2}
						onclick={() => sortAlphabetical(group.categoryId)}
					>
						{t('speisekarte.azSortieren')}
					</button>
				</div>
				<ul class="product-list">
					{#each group.items as product, i (product.id)}
						{@render productRow(product, { index: i, total: group.items.length })}
					{/each}
				</ul>
			</div>
		{/each}
	{/if}
</section>

{#snippet productRow(product: AdminProduct, moveInfo?: { index: number; total: number })}
	{@const variant = stockVariant(product.stock)}
	<!-- Ein Gericht mit Zutaten hat KEINEN eigenen Bestand: gebucht und
	     zurückgebucht wird über die Blatt-Zutaten (bookOrder.ts,
	     `resolveLeafIngredientIds`). Eine Zahl an diesem Produkt bewirkt
	     schlicht nichts -- und ist damit schlimmer als keine, weil sie
	     Sicherheit vortäuscht. Real vorgefunden (2026-08-12): "Schnitzel mit
	     Pommes" stand auf 12, obwohl der Wert nie geprüft wurde. -->
	{@const stockUnused = product.ingredientIds.length > 0}
	<li class="product-row">
		<span class="name">{product.name}</span>
		{#if !product.isPseudo && product.stationId === null}
			<span class="no-station-badge" title={t('speisekarte.keineStationTitel')}>
				{t('speisekarte.keineStation')}
			</span>
		{/if}
		<span class="price">{betrag(product.price)}</span>
		{#if stockUnused}
			<span
				class="stock-badge variant-derived"
				title={t('speisekarte.ausZutatenTitel', { anzahl: product.ingredientIds.length })}
			>
				{t('speisekarte.ausZutaten')}
			</span>
		{:else}
			<button
				class="stock-badge variant-{variant}"
				onclick={() => {
					stockEditTarget = product;
					stockError = '';
				}}
				aria-label={t('speisekarte.bestandAendern')}
			>
				{variant === 'unlimited' ? '∞' : product.stock}
			</button>
		{/if}
		{#if moveInfo}
			<button
				class="icon-btn"
				disabled={moveInfo.index === 0 || productBusy.has(product.id)}
				onclick={() => moveProductAction(product.id, 'up')}
				aria-label={t('speisekarte.nachOben', { name: product.name })}
			>
				↑
			</button>
			<button
				class="icon-btn"
				disabled={moveInfo.index === moveInfo.total - 1 || productBusy.has(product.id)}
				onclick={() => moveProductAction(product.id, 'down')}
				aria-label={t('speisekarte.nachUnten', { name: product.name })}
			>
				↓
			</button>
		{/if}
		<button class="icon-btn" onclick={() => (editing = product)} aria-label={t('tisch.zeileBearbeiten', { name: product.name })}>
			<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M12 20h9" />
				<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
			</svg>
		</button>
		<button class="icon-btn remove" onclick={() => remove(product)} aria-label={t('speisekarte.loeschen', { name: product.name })}>✕</button>
	</li>
{/snippet}

{#if editing}
	<ProductEditor
		product={editing === 'new' ? null : editing}
		{products}
		stations={catalog.stations}
		categories={catalog.categories}
		onSave={handleSave}
		onClose={() => (editing = null)}
	/>
{/if}

{#if stockEditTarget}
	<div class="modal-root" use:modal={{ onClose: stockSaving ? undefined : () => (stockEditTarget = null) }}>
	<div class="backdrop" use:scrollLock onclick={() => (stockEditTarget = null)} role="presentation"></div>
	<div class="keypad-sheet">
		<p class="keypad-title">{t('speisekarte.bestandVon', { name: stockEditTarget.name })}</p>
		{#if stockError}
			<p class="error">{stockError}</p>
		{/if}
		<NumericKeypad label={t('speisekarte.bestand')} maxLength={4} onConfirm={confirmStock} />
		<button class="keypad-close" disabled={stockSaving} onclick={() => (stockEditTarget = null)}>{t('allgemein.schliessen')}</button>
	</div>
	</div>
{/if}

<style>
	.categories-section,
	.components-section,
	.assign-section {
		margin-bottom: var(--space-6);
		padding-bottom: var(--space-4);
		border-bottom: 1px solid var(--color-border);
	}

	/* Auffällig statt neutral wie die übrigen Abschnitte (hands-on gemeldet,
	   2026-08-08) -- soll ins Auge fallen, nicht nur "eine Sektion unter
	   vielen" sein, blendet sich aber komplett aus, sobald nichts mehr offen
	   ist (siehe `{#if needsAssignment.length > 0}` im Markup). */
	.assign-section {
		padding: var(--space-3);
		border: 1px solid var(--color-warn);
		border-radius: var(--radius);
		background: var(--color-warn-bg);
	}

	.assign-section .hint {
		color: var(--color-warn);
		font-weight: 600;
	}

	.assign-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.assign-field {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.assign-field select {
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
		font-weight: 500;
	}

	.no-station-badge {
		flex-shrink: 0;
		padding: 0.15em 0.5em;
		border-radius: 999px;
		background: var(--color-warn-bg);
		color: var(--color-warn);
		font-size: 0.7rem;
		font-weight: 700;
		white-space: nowrap;
	}

	.head-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		margin-bottom: var(--space-3);
	}

	.head-row .hint {
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	h2 {
		font-size: 1.05rem;
		margin: 0 0 var(--space-3);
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

	.sort-alpha {
		flex-shrink: 0;
		min-height: 1.9em;
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		font-size: 0.75rem;
		font-weight: 600;
		cursor: pointer;
	}

	.sort-alpha:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.muted {
		color: var(--color-text-muted);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.category-list {
		list-style: none;
		margin: 0 0 var(--space-3);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.category-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.cat-name {
		flex: 1;
		font-weight: 600;
	}

	.cat-actions {
		display: flex;
		gap: var(--space-1);
	}

	.rename-input {
		flex: 1;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.add-category {
		display: flex;
		gap: var(--space-2);
	}

	.add-category input {
		flex: 1;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.add-category button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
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
		margin: 0;
	}

	.category-card .head-row {
		margin-bottom: var(--space-2);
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

	.name {
		flex: 1;
		min-width: 0;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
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

	/* Kein Knopf, sondern eine Auskunft: hier gibt es nichts einzustellen.
	   Bewusst als Text statt Zahl -- eine Zahl wuerde wieder so aussehen, als
	   koennte man sie pflegen. */
	.stock-badge.variant-derived {
		background: var(--color-bg);
		color: var(--color-text-muted);
		border: 1px dashed var(--color-border);
		font-size: 0.75em;
		cursor: default;
		display: inline-flex;
		align-items: center;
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

	.icon-btn:disabled {
		opacity: 0.4;
		cursor: not-allowed;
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
		/* Sonst hinter dem Home-Indicator-Streifen eines iPhones versteckt
		   (hands-on gemeldet, 2026-08-25). */
		padding-bottom: calc(var(--space-4) + var(--safe-bottom));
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
