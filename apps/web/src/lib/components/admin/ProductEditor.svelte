<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';
	import type { AdminProduct, ProductInput } from '$lib/admin/api';
	import type { Category, Station } from '$lib/catalog.svelte';
	import { artVon, sucheZutaten, stecktIn, type ProduktArt } from './produktArt';

	/**
	 * Voller Bearbeiten-/Anlegen-Dialog für ein Speisekarten-Produkt (Ebene
	 * 11) -- `product: null` heißt Neuanlage, sonst Bearbeiten einer
	 * bestehenden Zeile. Gleiches Sheet-Muster wie `ServerLineEditor.svelte`.
	 * `products`/`stations`/`categories` kommen von der aufrufenden Seite,
	 * die sie ohnehin schon geladen hat (kein eigener Fetch hier).
	 *
	 * Umbau nach dem Speisekarten-Mockup (2026-12-14, umgesetzt 2026-12-20):
	 * Die Art steht als Auswahl oben (Einzelartikel, feste Zutaten, Zutaten
	 * nach Wahl), die Zutaten als Chips mit „+ Zutat“ statt einer Liste
	 * aller Artikel zum Abhaken, eine Zutat zeigt, worin sie steckt. Auf dem
	 * Handy bleiben Speichern und Abbrechen unten fest in Daumenreichweite.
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
		initialType,
		initialCategoryId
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
		initialType?: ProduktArt;
		/** Neuanlage aus einer geöffneten Kategorie heraus: dort vorbelegen. */
		initialCategoryId?: string | null;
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
	 * derselbe Datensatz (isPseudo + ingredientIds) durch. Beim Bearbeiten
	 * steht die Art als Auswahl oben und lässt sich dort umstellen.
	 */
	// svelte-ignore state_referenced_locally
	let art = $state<ProduktArt | null>(product ? artVon(product) : null);
	let showTypeStep = $derived(art === null);

	function chooseType(type: ProduktArt) {
		art = type;
		isPseudo = type === 'komponente';
		isMixable = type === 'zusammenstellbar';
		// Einzelartikel und Zutat haben keine Zutaten (siehe `showIngredients`).
		if (type === 'produkt' || type === 'komponente') ingredientIds = [];
	}

	// svelte-ignore state_referenced_locally
	let name = $state(product?.name ?? '');
	// svelte-ignore state_referenced_locally
	let categoryId = $state(product?.categoryId ?? initialCategoryId ?? '');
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
	/** Reihenfolge wie angelegt -- die Chips stehen in dieser Folge. */
	// svelte-ignore state_referenced_locally
	let ingredientIds = $state<string[]>([...(product?.ingredientIds ?? [])]);
	// svelte-ignore state_referenced_locally
	let isMixable = $state(product?.isMixable ?? false);
	// svelte-ignore state_referenced_locally
	let mixSingle = $state(product?.mixSingle ?? false);

	// svelte-ignore state_referenced_locally
	if (product === null && initialType) chooseType(initialType);

	/**
	 * Zutaten-Auswahl nur bei den beiden Arten, die Zutaten haben. Nie bei
	 * einer Zutat: Eine Zutat ist das Blatt, an dem der Bestand gezählt wird.
	 * Bekäme sie selbst Zutaten, buchte der Server nur noch deren Bestand
	 * (bookOrder.ts, resolveLeafIngredientIds), ihr eigener stünde wirkungslos
	 * in der Liste (2026-12-16). Hat eine Zutat aus früheren Ständen schon
	 * welche, bleibt die Auswahl zum Entfernen da.
	 */
	let showIngredients = $derived(
		art === 'kombigericht' || art === 'zusammenstellbar' || (art === 'komponente' && ingredientIds.length > 0)
	);

	/**
	 * Sobald mindestens eine Zutat gesetzt ist, ist der eigene Bestand
	 * wirkungslos -- siehe Hinweis beim Bestandsfeld.
	 */
	let hasIngredients = $derived(showIngredients && ingredientIds.length > 0);

	let error = $state('');
	let saving = $state(false);

	/**
	 * Kategorie/Ausgabestelle sind der Speisekarte vorbehalten, Komponenten
	 * stehen bewusst außerhalb davon (hands-on gemeldet, 2026-08-08). Server
	 * erzwingt dieselbe Regel zusätzlich selbst (menu.ts, `productBody`-
	 * Transform), hier nur die passende UI dazu.
	 */
	let showCategoryAndStation = $derived(!isPseudo);

	let byId = $derived(new Map(products.map((p) => [p.id, p])));
	let gewaehlt = $derived(ingredientIds.map((id) => byId.get(id)).filter((p): p is AdminProduct => !!p));

	/** Wo diese Zutat drinsteckt -- nur zum Ansehen, geändert wird am Artikel. */
	let verwendetIn = $derived(product ? stecktIn(product.id, products) : []);

	let suchOffen = $state(false);
	let suche = $state('');
	let treffer = $derived(sucheZutaten(products, suche, { ausser: product?.id ?? null, gewaehlt: ingredientIds }));

	function zutatDazu(id: string) {
		if (!ingredientIds.includes(id)) ingredientIds = [...ingredientIds, id];
		suche = '';
	}

	function zutatWeg(id: string) {
		ingredientIds = ingredientIds.filter((x) => x !== id);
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
		// Eine Zutat bestellt niemand -- ihr Preis wird nicht gezeigt und
		// bleibt, wie er ist.
		const price = isPseudo ? (product?.price ?? 0) : parsePrice();
		if (price === null) {
			error = t('produktEditor.preisUngueltig');
			return;
		}
		const stock = hasIngredients ? (product?.stock ?? null) : parseStock();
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
				isMixable: art === 'zusammenstellbar',
				mixSingle: art === 'zusammenstellbar' && mixSingle,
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

	const ARTEN: { art: ProduktArt; titel: 'produktEditor.produkt' | 'produktEditor.kombigericht' | 'produktEditor.zusammenstellbar' }[] = [
		{ art: 'produkt', titel: 'produktEditor.produkt' },
		{ art: 'kombigericht', titel: 'produktEditor.kombigericht' },
		{ art: 'zusammenstellbar', titel: 'produktEditor.zusammenstellbar' }
	];
	const ART_HINWEIS = {
		produkt: 'produktEditor.produktHinweis',
		kombigericht: 'produktEditor.kombigerichtHinweis',
		zusammenstellbar: 'produktEditor.zusammenstellbarHinweis',
		komponente: 'produktEditor.komponenteHinweis'
	} as const;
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
			<button class="back-link" onclick={() => (art = null)}>{t('produktEditor.andererTyp')}</button>
		{/if}

		{#if !isPseudo && art}
			<div class="field">
				<span id="art-label">{t('produktEditor.art')}</span>
				<div class="segmente" role="group" aria-labelledby="art-label">
					{#each ARTEN as a (a.art)}
						<button type="button" class="segment" class:on={art === a.art} aria-pressed={art === a.art} onclick={() => chooseType(a.art)}>
							{t(a.titel)}
						</button>
					{/each}
				</div>
				<p class="field-hint">{t(ART_HINWEIS[art])}</p>
			</div>
		{/if}

		<label class="field">
			<span>{t('event.name')}</span>
			<input type="text" bind:value={name} placeholder={t('produktEditor.nameBeispiel')} />
		</label>

		{#if !isPseudo}
			<label class="field">
				<span>{t('bon.baustein.preis')}</span>
				<input type="text" inputmode="decimal" bind:value={priceText} placeholder="0.00" />
			</label>
		{/if}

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

		{#if showIngredients}
			<div class="field">
				<!-- Dieselbe Liste, zwei Bedeutungen (Migration 0037): beim
				     Kombigericht ein festes Rezept, beim zusammenstellbaren
				     Produkt die Auswahl, aus der die Bedienung zusammenstellt. -->
				<span id="zutaten-label">{art === 'zusammenstellbar' ? t('produktEditor.auswahlliste') : t('produktEditor.zutaten')}</span>
				<ul class="chips" aria-labelledby="zutaten-label">
					{#each gewaehlt as z (z.id)}
						<li class="chip">
							<span>{z.name}</span>
							<button type="button" class="chip-weg" aria-label={t('produktEditor.zutatEntfernen', { name: z.name })} onclick={() => zutatWeg(z.id)}>×</button>
						</li>
					{/each}
					<li>
						<button type="button" class="chip-dazu" aria-expanded={suchOffen} onclick={() => (suchOffen = !suchOffen)}>
							{t('produktEditor.plusZutat')}
						</button>
					</li>
				</ul>
				{#if suchOffen}
					<div class="zutat-suche">
						<input
							type="search"
							bind:value={suche}
							placeholder={t('produktEditor.zutatSuchen')}
							aria-label={t('produktEditor.zutatSuchen')}
						/>
						{#if treffer.zutaten.length === 0 && treffer.artikel.length === 0}
							<p class="field-hint">{t('produktEditor.keineTreffer')}</p>
						{/if}
						{#if treffer.zutaten.length > 0}
							<p class="gruppe">{t('speisekarte.komponenten')}</p>
							<div class="treffer">
								{#each treffer.zutaten as z (z.id)}
									<button type="button" class="treffer-btn" onclick={() => zutatDazu(z.id)}>+ {z.name}</button>
								{/each}
							</div>
						{/if}
						{#if treffer.artikel.length > 0}
							<!-- Auch bestellbare Artikel können Bestandteil sein (Radler aus
							     Bier), stehen aber hinter den Zutaten. -->
							<p class="gruppe">{t('produktEditor.auchArtikel')}</p>
							<div class="treffer">
								{#each treffer.artikel as z (z.id)}
									<button type="button" class="treffer-btn" onclick={() => zutatDazu(z.id)}>+ {z.name}</button>
								{/each}
							</div>
						{/if}
					</div>
				{/if}
				{#if art === 'zusammenstellbar'}
					<label class="toggle-row">
						<input type="checkbox" bind:checked={mixSingle} />
						<span>{t('produktEditor.nurEineAuswahl')}</span>
					</label>
				{/if}
			</div>
		{/if}

		<div class="field">
			<span>{t('speisekarte.bestandText')}</span>
			{#if hasIngredients}
				<!-- Ein Gericht mit Zutaten hat keinen eigenen Bestand: gebucht und
				     zurückgebucht wird über die Zutaten (bookOrder.ts,
				     `resolveLeafIngredientIds`). Das Feld hier gar nicht erst
				     anzubieten ist ehrlicher als es anzubieten und zu ignorieren
				     (real vorgefunden 2026-08-12: "Schnitzel mit Pommes" stand auf
				     12, ohne dass der Wert je geprüft wurde). -->
				<p class="derived-hint">
					{t('produktEditor.ausZutaten')}
				</p>
			{:else}
				<label class="toggle-row">
					<input type="checkbox" bind:checked={unlimitedStock} />
					<span>{t('produktEditor.unbegrenzt')}</span>
				</label>
				{#if !unlimitedStock}
					<input
						type="text"
						inputmode="numeric"
						bind:value={stockText}
						placeholder={t('produktEditor.anzahl')}
						aria-label={t('speisekarte.bestand')}
						class="stock-input"
					/>
				{/if}
			{/if}
		</div>

		{#if isPseudo && product}
			<div class="field">
				<span>{t('produktEditor.stecktIn')}</span>
				{#if verwendetIn.length === 0}
					<p class="derived-hint">{t('produktEditor.nochNirgends')}</p>
				{:else}
					<ul class="steckt-in">
						{#each verwendetIn as p (p.id)}
							<li>{p.name}</li>
						{/each}
					</ul>
				{/if}
			</div>
		{/if}

		{#if product}
			<label class="toggle-row standalone">
				<input
					type="checkbox"
					checked={isPseudo}
					onchange={(e) => chooseType(e.currentTarget.checked ? 'komponente' : artVon({ ...product, isPseudo: false, isMixable, ingredientIds }))}
				/>
				<span>{t('produktEditor.komponenteSchalter')}</span>
			</label>
		{/if}

		{#if error}
			<p class="error">{error}</p>
		{/if}

		{#if product && onDelete}
			<button class="delete" onclick={loeschen} disabled={saving || deleting}>
				{t('speisekarte.loeschen', { name: product.name })}
			</button>
		{/if}

		<div class="actions fest">
			<button class="cancel" onclick={onClose} disabled={saving}>{t('allgemein.abbrechen')}</button>
			<button class="apply" onclick={save} disabled={saving}>{saving ? t('produktEditor.speichert') : t('speichern.speichern')}</button>
		</div>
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

	.field input:not([type='checkbox']),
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
	.derived-hint,
	.field-hint {
		margin: 0;
		font-weight: 400;
		text-transform: none;
		letter-spacing: normal;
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

	/* Auf dem Handy (Vollbild-Blatt) bleiben Speichern und Abbrechen unten
	   stehen, auch wenn das Formular länger ist als der Bildschirm
	   (docs/konzept-verwaltung-mobil.md, Punkt 4). */
	.sheet:not(.inline) .actions.fest {
		position: sticky;
		bottom: calc(-1 * (var(--space-5) + var(--safe-bottom)));
		margin: var(--space-4) calc(-1 * var(--space-4)) calc(-1 * (var(--space-5) + var(--safe-bottom)));
		padding: var(--space-3) var(--space-4) calc(var(--space-3) + var(--safe-bottom));
		background: var(--color-surface);
		border-top: 1px solid var(--color-border);
		z-index: 1;
	}

	.segmente {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: var(--space-2);
	}

	.segment {
		min-height: var(--tap-min);
		padding: var(--space-1) var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: 0.85rem;
		font-weight: 600;
		line-height: 1.2;
		text-transform: none;
		letter-spacing: normal;
		cursor: pointer;
	}

	.segment.on {
		background: var(--color-accent);
		border-color: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
		text-transform: none;
		letter-spacing: normal;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-height: 2.5rem;
		padding: 0 var(--space-1) 0 var(--space-3);
		border-radius: 999px;
		background: var(--color-accent-soft, #dbe1f0);
		color: var(--color-text);
		font-size: 0.9rem;
		font-weight: 500;
	}

	.chip-weg {
		width: 2.25rem;
		height: 2.25rem;
		border: none;
		border-radius: 999px;
		background: transparent;
		color: inherit;
		font-size: 1.2rem;
		cursor: pointer;
	}

	.chip-dazu {
		min-height: 2.5rem;
		padding: 0 var(--space-3);
		border-radius: 999px;
		border: 1px dashed var(--color-border);
		background: transparent;
		color: var(--color-accent);
		font-size: 0.9rem;
		font-weight: 600;
		cursor: pointer;
	}

	.zutat-suche {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg);
		text-transform: none;
		letter-spacing: normal;
	}

	.gruppe {
		margin: var(--space-1) 0 0;
		font-size: 0.75rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.treffer {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.treffer-btn {
		min-height: 2.5rem;
		padding: 0 var(--space-3);
		border-radius: 999px;
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: 0.9rem;
		font-weight: 500;
		cursor: pointer;
	}

	.steckt-in {
		margin: 0;
		padding-left: 1.2em;
		color: var(--color-text);
		font-size: 0.95rem;
		font-weight: 500;
		text-transform: none;
		letter-spacing: normal;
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
		margin-top: var(--space-5);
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
