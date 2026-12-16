<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';
	import type { AdminProduct, ProductInput } from '$lib/admin/api';
	import type { Category, Station } from '$lib/catalog.svelte';

	/**
	 * Voller Bearbeiten-/Anlegen-Dialog für ein Speisekarten-Produkt (Ebene
	 * 11) -- `product: null` heißt Neuanlage, sonst Bearbeiten einer
	 * bestehenden Zeile. Gleiches Sheet-Muster wie `ServerLineEditor.svelte`.
	 * `products`/`stations`/`categories` kommen von der aufrufenden Seite,
	 * die sie ohnehin schon geladen hat (kein eigener Fetch hier).
	 */
	let {
		product,
		products,
		stations,
		categories,
		onSave,
		onDelete,
		onClose,
		inline = false,
		initialType
	}: {
		product: AdminProduct | null;
		/** Für die Zutaten-Auswahl -- ohne das Produkt selbst (kann nicht eigene Zutat sein). */
		products: AdminProduct[];
		stations: Station[];
		categories: Category[];
		onSave: (input: ProductInput) => Promise<void>;
		/**
		 * Löschen sitzt hier statt als Knopf in jeder Listenzeile
		 * (docs/konzept-verwaltung-mobil.md). Liefert false, wenn die Rückfrage
		 * abgelehnt wurde; ein Fehler wird im Dialog angezeigt.
		 */
		onDelete?: () => Promise<boolean>;
		onClose: () => void;
		/**
		 * Auf dem Desktop steht der Editor als rechte Spalte neben der Liste
		 * statt als Vollbild-Dialog (Speisekarten-Mockup, 2026-12-14).
		 */
		inline?: boolean;
		/** Neuanlage mit schon gewählter Art, z. B. über „+ Neue Zutat“. */
		initialType?: ProductType;
	} = $props();

	let deleting = $state(false);

	async function loeschen() {
		if (!onDelete) return;
		deleting = true;
		error = '';
		try {
			if (await onDelete()) onClose();
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			deleting = false;
		}
	}

	/**
	 * Bei Neuanlage erst den Typ wählen lassen, bevor überhaupt Felder
	 * gezeigt werden (hands-on gemeldet, 2026-08-08: "bei der Produktneuanlage
	 * zuerst unterscheiden was angelegt werden soll, Zutat/Produkt/
	 * Kombigericht") -- reine UI-Vereinfachung, technisch läuft am Ende immer
	 * derselbe Datensatz (isPseudo + ingredientIds) durch, nur die Reihenfolge
	 * der Fragen ändert sich. Beim Bearbeiten (`product` schon da) entfällt
	 * der Schritt -- der Typ ist dann längst durch die vorhandenen Werte
	 * festgelegt, direkt die vollen Felder zeigen wie zuvor.
	 */
	// Werteliste bewusst allgemein benannt statt an ein Beispiel gebunden
	// (hands-on gemeldet, 2026-08-29: "der produkttyp 'mixgetränk' war vom
	// naming nur als beispiel gedacht ... allgemeinerer name") -- die
	// Auswahlliste ist keineswegs auf Getränke beschränkt, ein Baukasten-
	// Snack oder eine Pizza mit wählbaren Belägen funktioniert genauso.
	type ProductType = 'produkt' | 'kombigericht' | 'zusammenstellbar' | 'komponente';
	let creationType = $state<ProductType | null>(null);
	let showTypeStep = $derived(product === null && creationType === null);

	function chooseType(type: ProductType) {
		creationType = type;
		isPseudo = type === 'komponente';
		isMixable = type === 'zusammenstellbar';
		// Sowohl Kombigericht als auch zusammenstellbares Produkt brauchen die
		// Zutatenliste -- beim Kombigericht ist sie das feste Rezept, beim
		// zusammenstellbaren Produkt die Auswahl, aus der die Bedienung
		// zusammenstellt (Migration 0037, Feldname `isMixable` -- historisch,
		// unverändert, weil an DB-Spalte/Export-Format hängend).
		if (type !== 'kombigericht' && type !== 'zusammenstellbar') ingredientIds = new Set();
	}

	// svelte-ignore state_referenced_locally
	let name = $state(product?.name ?? '');
	// svelte-ignore state_referenced_locally
	let categoryId = $state(product?.categoryId ?? '');
	// svelte-ignore state_referenced_locally
	let priceText = $state(product ? product.price.toFixed(2) : '');
	// svelte-ignore state_referenced_locally
	let unlimitedStock = $state(product ? product.stock === null : true);
	// svelte-ignore state_referenced_locally
	let stockText = $state(product?.stock != null ? String(product.stock) : '');
	// svelte-ignore state_referenced_locally
	let stationId = $state(product?.stationId ?? '');
	// svelte-ignore state_referenced_locally
	let isPseudo = $state(product?.isPseudo ?? false);
	// svelte-ignore state_referenced_locally
	let ingredientIds = $state(new Set(product?.ingredientIds ?? []));
	// svelte-ignore state_referenced_locally
	let isMixable = $state(product?.isMixable ?? false);
	// svelte-ignore state_referenced_locally
	let mixSingle = $state(product?.mixSingle ?? false);

	// svelte-ignore state_referenced_locally
	if (product === null && initialType) chooseType(initialType);

	/**
	 * Sobald mindestens eine Zutat gesetzt ist, ist der eigene Bestand
	 * wirkungslos -- siehe Hinweis beim Bestandsfeld. Reagiert live auf das
	 * An-/Abwählen von Zutaten weiter unten im selben Formular.
	 */
	let hasIngredients = $derived(ingredientIds.size > 0);

	let error = $state('');
	let saving = $state(false);

	let otherProducts = $derived(products.filter((p) => p.id !== product?.id));
	/**
	 * Zutaten-Auswahl nur zeigen, wenn sie auch etwas bedeutet: beim
	 * Bearbeiten (der bisherige Typ ist offen), bei Neuanlage nur im
	 * Kombigericht-Zweig. Nie bei einer Zutat: Eine Zutat ist das Blatt, an
	 * dem der Bestand gezählt wird. Bekäme sie selbst Zutaten, buchte der
	 * Server nur noch deren Bestand (bookOrder.ts, resolveLeafIngredientIds),
	 * ihr eigener stünde wirkungslos in der Liste (2026-12-16). Hat eine Zutat
	 * aus früheren Ständen schon welche, bleibt die Auswahl zum Entfernen da.
	 */
	let showIngredients = $derived(
		(isPseudo
			? (product?.ingredientIds.length ?? 0) > 0
			: product !== null || creationType === 'kombigericht' || creationType === 'zusammenstellbar')
	);
	/**
	 * Kategorie/Ausgabestelle sind der Speisekarte vorbehalten, Komponenten
	 * stehen bewusst außerhalb davon (hands-on gemeldet, 2026-08-08: "die
	 * Komponenten sind übergeordnet ... darf nichts mit der Speisekarte zu
	 * tun haben") -- eine reine Zutat wird nie selbst bestellt/an eine
	 * Station geroutet, beide Felder ergeben für sie keinen Sinn. Server
	 * erzwingt dieselbe Regel zusätzlich selbst (menu.ts, `productBody`-
	 * Transform), hier nur die passende UI dazu.
	 */
	let showCategoryAndStation = $derived(!isPseudo);

	function toggleIngredient(id: string) {
		const next = new Set(ingredientIds);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		ingredientIds = next;
	}

	function parsePrice(): number | null {
		const raw = priceText.trim().replace(',', '.');
		if (raw === '') return 0;
		const parsed = parseFloat(raw);
		if (!Number.isFinite(parsed) || parsed < 0 || parsed > 9999.99) return null;
		return Math.round(parsed * 100) / 100;
	}

	function parseStock(): number | null | 'error' {
		if (unlimitedStock) return null;
		const raw = stockText.trim();
		if (raw === '') return 'error';
		const parsed = parseInt(raw, 10);
		if (!Number.isFinite(parsed) || parsed < 0) return 'error';
		return parsed;
	}

	async function save() {
		if (!name.trim()) {
			error = t('produktEditor.nameLeer');
			return;
		}
		const price = parsePrice();
		if (price === null) {
			error = t('produktEditor.preisUngueltig');
			return;
		}
		const stock = parseStock();
		if (stock === 'error') {
			error = t('produktEditor.bestandUngueltig');
			return;
		}
		error = '';
		saving = true;
		try {
			await onSave({
				name: name.trim(),
				categoryId: isPseudo ? null : categoryId || null,
				price,
				stock,
				stationId: isPseudo ? null : stationId || null,
				isPseudo,
				isMixable,
				mixSingle: isMixable && mixSingle,
				// Ausgeblendete Auswahl darf nichts mitschicken.
				ingredientIds: showIngredients ? [...ingredientIds] : []
			});
			onClose();
		} catch (err) {
			error = err instanceof Error ? err.message : t('produktEditor.speichernFehler');
		} finally {
			saving = false;
		}
	}
</script>

{#if inline}
	<div class="sheet inline">
		{@render inhalt()}
	</div>
{:else}
	<div class="modal-root" use:modal={{ onClose: onClose }}>
		<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
		<div class="sheet scroll-shadows">
			{@render inhalt()}
		</div>
	</div>
{/if}

{#snippet inhalt()}
	{#if showTypeStep}
		<h2>{t('produktEditor.neuesProdukt')}</h2>
		<p class="type-hint">{t('produktEditor.wasAnlegen')}</p>
		<div class="type-choice">
			<button class="type-option" onclick={() => chooseType('produkt')}>
				<strong>{t('produktEditor.produkt')}</strong>
				<span>{t('produktEditor.produktHinweis')}</span>
			</button>
			<button class="type-option" onclick={() => chooseType('kombigericht')}>
				<strong>{t('produktEditor.kombigericht')}</strong>
				<span>{t('produktEditor.kombigerichtHinweis')}</span>
			</button>
			<button class="type-option" onclick={() => chooseType('zusammenstellbar')}>
				<strong>{t('produktEditor.zusammenstellbar')}</strong>
				<span>
					{t('produktEditor.zusammenstellbarHinweis')}
				</span>
			</button>
			<button class="type-option" onclick={() => chooseType('komponente')}>
				<strong>{t('produktEditor.komponente')}</strong>
				<span>{t('produktEditor.komponenteHinweis')}</span>
			</button>
		</div>
		<div class="actions">
			<button class="cancel" onclick={onClose}>{t('allgemein.abbrechen')}</button>
		</div>
	{:else}
		<h2>
			{#if isPseudo}{product ? t('produktEditor.zutatBearbeiten') : t('produktEditor.neueZutat')}{:else}{product ? t('produktEditor.bearbeiten') : t('produktEditor.neuesProdukt')}{/if}
		</h2>
		{#if !product}
			<button class="back-link" onclick={() => (creationType = null)}>{t('produktEditor.andererTyp')}</button>
		{/if}

		<label class="field">
			<span>{t('event.name')}</span>
			<input type="text" bind:value={name} placeholder={t('produktEditor.nameBeispiel')} />
		</label>

		{#if showCategoryAndStation}
			<label class="field">
				<span>{t('speisekarte.kategorie')}</span>
				<select bind:value={categoryId}>
					<option value="">{t('produkt.ohneKategorie')}</option>
					{#each categories as c (c.id)}
						<option value={c.id}>{c.name}</option>
					{/each}
				</select>
			</label>
		{/if}

		<label class="field">
			<span>{t('bon.baustein.preis')}</span>
			<input type="text" inputmode="decimal" bind:value={priceText} placeholder="0.00" />
		</label>

		<div class="field">
			<span>{t('speisekarte.bestandText')}</span>
			{#if hasIngredients}
				<!-- Ein Gericht mit Zutaten hat keinen eigenen Bestand: gebucht und
				     zurückgebucht wird über die Zutaten (bookOrder.ts,
				     `resolveLeafIngredientIds`). Das Feld hier gar nicht erst
				     anzubieten ist ehrlicher als es anzubieten und zu ignorieren --
				     ein eingetragener Wert täuschte sonst eine Absicherung vor, die
				     es nicht gibt (real vorgefunden 2026-08-12: "Schnitzel mit
				     Pommes" stand auf 12, ohne dass der Wert je geprüft wurde). -->
				<p class="derived-hint">
					{t('produktEditor.ausZutaten')}
				</p>
			{:else}
				<label class="toggle-row">
					<input type="checkbox" bind:checked={unlimitedStock} />
					<span>{t('produktEditor.unbegrenzt')}</span>
				</label>
				{#if !unlimitedStock}
					<input type="text" inputmode="numeric" bind:value={stockText} placeholder={t('produktEditor.anzahl')} class="stock-input" />
				{/if}
			{/if}
		</div>

		{#if showCategoryAndStation}
			<label class="field">
				<span>{t('ansicht.station')}</span>
				<select bind:value={stationId}>
					<option value="">{t('produktEditor.keine')}</option>
					{#each stations as s (s.id)}
						<option value={s.id}>{s.name}</option>
					{/each}
				</select>
			</label>
		{/if}

		{#if product}
			<label class="toggle-row standalone">
				<input type="checkbox" bind:checked={isPseudo} />
				<span>{t('produktEditor.komponenteSchalter')}</span>
			</label>
		{/if}

		{#if showIngredients && otherProducts.length > 0}
			<div class="field">
				<!-- Dieselbe Liste, zwei Bedeutungen (Migration 0037): beim
				     Kombigericht ein festes Rezept, beim zusammenstellbaren
				     Produkt die Auswahl, aus der die Bedienung zusammenstellt.
				     Die Beschriftung muss das sagen, sonst hakt jemand hier
				     Zutaten an und wundert sich, dass sie beim Bestellen
				     abgefragt werden (oder eben nicht). -->
				<span>{isMixable ? t('produktEditor.auswahlliste') : t('produktEditor.zutaten')}</span>
				{#if isMixable}
					<label class="toggle-row">
						<input type="checkbox" bind:checked={mixSingle} />
						<span>{t('produktEditor.nurEineAuswahl')}</span>
					</label>
				{/if}
				<div class="ingredient-list">
					{#each otherProducts as p (p.id)}
						<label class="toggle-row compact">
							<input type="checkbox" checked={ingredientIds.has(p.id)} onchange={() => toggleIngredient(p.id)} />
							<span>{p.name}</span>
						</label>
					{/each}
				</div>
			</div>
		{/if}

		{#if error}
			<p class="error">{error}</p>
		{/if}

		<div class="actions">
			<button class="cancel" onclick={onClose} disabled={saving}>{t('allgemein.abbrechen')}</button>
			<button class="apply" onclick={save} disabled={saving}>{saving ? t('produktEditor.speichert') : t('speichern.speichern')}</button>
		</div>
		{#if product && onDelete}
			<button class="delete" onclick={loeschen} disabled={saving || deleting}>
				{t('speisekarte.loeschen', { name: product.name })}
			</button>
		{/if}
	{/if}
{/snippet}

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 40%);
		z-index: 40;
	}

	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		top: 0;
		overflow-y: auto;
		background: var(--color-surface);
		padding: var(--space-5) var(--space-4);
		/* Volle Bildschirmhöhe (top:0/bottom:0) -- oben/unten zusätzlich um
		   die Aussparung ergänzen, sonst schneidet die Statusleiste/der
		   Home-Indicator-Streifen eines iPhones in den Inhalt. */
		padding-top: calc(var(--space-5) + var(--safe-top));
		padding-bottom: calc(var(--space-5) + var(--safe-bottom));
		z-index: 41;
	}

	.sheet.inline {
		position: static;
		overflow: visible;
		padding: var(--space-4);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
	}

	h2 {
		margin: 0 0 var(--space-4);
		font-size: 1.2rem;
	}

	.type-hint {
		margin: 0 0 var(--space-3);
		color: var(--color-text-muted);
	}

	.type-choice {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin-bottom: var(--space-4);
	}

	.type-option {
		display: flex;
		flex-direction: column;
		gap: 0.2em;
		text-align: left;
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		cursor: pointer;
	}

	.type-option strong {
		font-size: 1.05rem;
	}

	.type-option span {
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.back-link {
		display: inline-block;
		margin-bottom: var(--space-3);
		border: none;
		background: none;
		color: var(--color-accent);
		font-weight: 600;
		font-size: 0.9rem;
		cursor: pointer;
		padding: 0;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		text-align: left;
		margin-bottom: var(--space-3);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.field input,
	.field select {
		min-height: var(--tap-min);
		font-size: 1.05rem;
		font-weight: 500;
		color: var(--color-text);
		text-transform: none;
		letter-spacing: normal;
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
	}

	/* Als Erklärung gesetzt, nicht als Warnung: hier ist nichts falsch, es
	   gibt hier nur nichts einzustellen. */
	.derived-hint {
		margin: 0;
		font-size: 0.8rem;
		line-height: 1.35;
		color: var(--color-text-muted);
	}

	.stock-input {
		margin-top: var(--space-2);
	}

	.toggle-row {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		font-size: 0.95rem;
		font-weight: 500;
		text-transform: none;
		letter-spacing: normal;
		color: var(--color-text);
		cursor: pointer;
	}

	.toggle-row.standalone {
		margin-bottom: var(--space-3);
	}

	.toggle-row input {
		flex-shrink: 0;
		width: 1.2em;
		height: 1.2em;
		margin-top: 0.15em;
		accent-color: var(--color-accent);
	}

	.ingredient-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		max-height: 12rem;
		overflow-y: auto;
		padding: var(--space-2);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg);
	}

	.toggle-row.compact {
		font-size: 0.9rem;
	}

	.error {
		margin: 0 0 var(--space-3);
		color: var(--color-crit);
		font-weight: 600;
	}

	.actions {
		display: flex;
		gap: var(--space-2);
		margin-top: var(--space-4);
	}

	.actions button {
		flex: 1;
		min-height: var(--tap-min);
		border-radius: var(--radius);
		font-weight: 600;
		font-size: 0.95rem;
		cursor: pointer;
		padding: 0 var(--space-2);
	}

	.actions button:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.cancel {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
	}

	.apply {
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	/* Abgesetzt unter Speichern/Abbrechen, damit man ihn nicht aus Versehen
	   statt "Speichern" trifft. */
	.delete {
		display: block;
		width: 100%;
		min-height: var(--tap-min);
		margin-top: var(--space-6);
		border-radius: var(--radius);
		border: 1px solid var(--color-crit);
		background: var(--color-surface);
		color: var(--color-crit);
		font-weight: 600;
		font-size: 0.95rem;
		cursor: pointer;
	}

	.delete:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}
</style>
