<script lang="ts">
	import { isLowStock, type Product } from '$lib/catalog.svelte';
	import { ALPHABET, QWERTZ_ROWS, aktivePraefixe, segmente, vorkommendeBuchstaben, woerter } from '$lib/produktsuche';

	/**
	 * Buchstaben-Schnellsuche für die Produktauswahl (Migration 0045, hands-on
	 * gewünscht 2026-09-02: "du kannst mit der integration beginnen" nach
	 * mehreren Mockup-Runden zu "Produktsuche über verbleibende Buchstaben").
	 * Ersetzt in `tables/[id]/+page.svelte` (Bedienung) und `kasse/+page.svelte`
	 * (Kasse) wahlweise die Kategorie-Kachel-Ansicht -- beide liefern nur ihre
	 * eigene Produktliste und ihr eigenes `onSelect` (== ihr jeweiliges
	 * `addToCart`), keine eigene Warenkorb-Logik hier.
	 *
	 * Beim Tippen bleiben nur Buchstaben antippbar, die -- gegeben den bisher
	 * eingetippten Präfix -- noch zu einem passenden Artikelnamen führen
	 * können. Drei statt zwei Tastenzustände (aus dem Mockup übernommen,
	 * hands-on nachgeschärft: "kann man auch nur die buchstaben anzeigen die
	 * überhaupt infrage kommen"/"es sollen doch die buchstaben ... sichtbar
	 * sein ... sonst springt das zu viel"):
	 * - Kommt in KEINEM Artikelnamen je vor (z. B. Q auf einer Speisekarte
	 *   ohne Q) -- fehlt auf der Tastatur komplett, einmalig berechnet, nicht
	 *   pro Tastendruck (`vorkommendeBuchstaben`), damit die Tastatur beim
	 *   Tippen nicht dauernd Tasten ein-/ausblendet.
	 * - Kommt vor, aber nicht mit dem bisherigen Präfix -- bleibt an seinem
	 *   festen Platz sichtbar, nur ausgegraut/nicht antippbar.
	 * - Passt zum bisherigen Präfix -- normal antippbar.
	 */
	let {
		products,
		onSelect
	}: {
		products: Product[];
		onSelect: (product: Product) => void;
	} = $props();

	let produktWoerter = $derived(products.map((product) => ({ product, woerter: woerter(product.name) })));
	let woerterListen = $derived(produktWoerter.map(({ woerter }) => woerter));

	/** Einmalig aus der aktuellen Produktliste berechnet, nicht pro Tastendruck -- siehe produktsuche.ts. */
	let vorkommend = $derived(vorkommendeBuchstaben(woerterListen));

	let alphabetKeys = $derived(ALPHABET.filter((b) => vorkommend.has(b)));
	let qwertzRows = $derived(
		QWERTZ_ROWS.map((row) => row.filter((b) => vorkommend.has(b))).filter((row) => row.length > 0)
	);

	let query = $state('');
	let layout = $state<'alphabet' | 'qwertz'>('alphabet');

	let aktiveBuchstaben = $derived(aktivePraefixe(woerterListen, query));

	let treffer = $derived(
		produktWoerter.filter(({ woerter }) => woerter.some((wort) => wort.startsWith(query))).map(({ product }) => product)
	);

	function onLetter(buchstabe: string) {
		query += buchstabe;
	}
	function onBackspace() {
		query = query.slice(0, -1);
	}
	function onReset() {
		query = '';
	}

	function auswaehlen(product: Product) {
		if (!product.available) return;
		onSelect(product);
		// Direkt weitersuchen für den nächsten Artikel, statt die Eingabe
		// stehen zu lassen -- wie beim schnellen Zusammenstellen einer
		// Bestellung üblich (hands-on gewünscht: "die treffer kann man dann
		// direkt antippen um sie zum warenkorb hinzuzufügen").
		query = '';
	}
</script>

{#each treffer as product (product.id)}
	<button
		class="tile"
		disabled={!product.available}
		aria-label={!product.available
			? `${product.name} Aus`
			: isLowStock(product)
				? `${product.name} nur noch ${product.stock}×`
				: product.name}
		onclick={() => auswaehlen(product)}
	>
		<span class="main">
			<span class="name">
				{#each segmente(product.name, query) as teil, i (i)}
					{#if teil.treffer}<mark>{teil.text}</mark>{:else}{teil.text}{/if}
				{/each}
			</span>
			{#if !product.available}
				<span class="subtitle">Aus</span>
			{:else if isLowStock(product)}
				<span class="subtitle low-stock">nur noch {product.stock}×</span>
			{/if}
		</span>
		<span class="price">{product.price.toFixed(2)}&nbsp;€</span>
	</button>
{/each}
{#if treffer.length === 0}
	<p class="empty">Kein Artikel passt.</p>
{/if}

<!-- `position: sticky` statt `fixed` -- bewusst NACH einem echten Fund
     gewählt: `fixed` (`left:0; right:0`) spannt sich über den GANZEN
     Viewport, nicht nur über die Spalte, in der diese Komponente gerade
     steckt. In der Kasse (zweispaltiges Desktop-Layout, Produkte links/Bon
     rechts) legte sich die Tastatur dadurch über die komplette Breite,
     Bon-Spalte inklusive (real per Screenshot gefunden). `sticky` respektiert
     dagegen die normale Breite seines Elternelements UND bleibt trotzdem am
     unteren Rand kleben, solange der umgebende scrollende Bereich (egal ob
     Dokument oder `.scroll-region`, siehe Bedienung-Scroll-Architektur-
     Notizen) höher ist als der sichtbare Ausschnitt -- kein separater
     Platzhalter mehr nötig, ein sticky-Element bleibt Teil des normalen
     Layoutflusses. Kein eigener Backdrop/`use:scrollLock` (anders als
     LineEditor & Co.): Die Trefferliste dahinter bleibt bewusst sichtbar und
     bedienbar. Kleiner eigener z-index, damit vorbeiscrollende Treffer nicht
     durchscheinen, aber klar unter jedem echten Sheet (40 aufwärts, siehe
     LineEditor/MixSheet/PaymentDialog/ErsatzSheet/Warenkorb) bleibt. -->
<div class="dock">
	<div class="query-row">
		<div class="query-display">
			{#if query}
				<span>{query}</span>
			{:else}
				<span class="placeholder">Buchstabe antippen …</span>
			{/if}
		</div>
		<button class="icon-btn" onclick={onBackspace} disabled={!query} aria-label="Zeichen löschen">
			<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z" />
				<line x1="18" y1="9" x2="12" y2="15" />
				<line x1="12" y1="9" x2="18" y2="15" />
			</svg>
		</button>
		<button class="icon-btn" onclick={onReset} disabled={!query} aria-label="Neu anfangen">
			<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
				<path d="M3 3v5h5" />
			</svg>
		</button>
	</div>

	<!-- Gleitendes Kissen, dasselbe Muster wie Tischliste/Zahlenfeld (tables/+page.svelte) und Beides/Gesamt (station/[id]/+page.svelte). -->
	<div class="layout-switch" role="tablist" aria-label="Tastatur-Anordnung">
		<span class="layout-kissen" class:rechts={layout === 'qwertz'} aria-hidden="true"></span>
		<button role="tab" aria-selected={layout === 'alphabet'} class:active={layout === 'alphabet'} onclick={() => (layout = 'alphabet')}>
			Alphabet
		</button>
		<button role="tab" aria-selected={layout === 'qwertz'} class:active={layout === 'qwertz'} onclick={() => (layout = 'qwertz')}>
			Tastatur
		</button>
	</div>

	{#if layout === 'alphabet'}
		<div class="keys">
			{#each alphabetKeys as buchstabe (buchstabe)}
				<button class="key" disabled={!aktiveBuchstaben.has(buchstabe)} onclick={() => onLetter(buchstabe)}>{buchstabe}</button>
			{/each}
		</div>
	{:else}
		<div class="keyboard">
			{#each qwertzRows as row, i (i)}
				<div class="row">
					{#each row as buchstabe (buchstabe)}
						<button class="key" disabled={!aktiveBuchstaben.has(buchstabe)} onclick={() => onLetter(buchstabe)}>{buchstabe}</button>
					{/each}
				</div>
			{/each}
		</div>
	{/if}
</div>

<style>
	.tile {
		width: 100%;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--tap-min);
		padding: var(--space-2) var(--space-4);
		border: none;
		border-bottom: 1px solid var(--color-border);
		background: none;
		text-align: left;
		font: inherit;
		color: inherit;
		cursor: pointer;
	}
	.tile:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 0.15em;
	}

	.name {
		font-size: 1.05rem;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.name mark {
		background: var(--color-accent-soft);
		color: var(--color-accent);
		border-radius: 3px;
		padding: 0 0.1em;
	}

	.subtitle {
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}
	.subtitle.low-stock {
		color: var(--color-warn);
		font-weight: 600;
	}

	.price {
		flex-shrink: 0;
		font-weight: 600;
	}

	.empty {
		padding: var(--space-5) var(--space-4);
		text-align: center;
		color: var(--color-text-muted);
	}

	.dock {
		position: sticky;
		bottom: var(--bottom-nav-total-height, calc(var(--tap-min) + var(--safe-bottom)));
		background: var(--color-surface);
		border-top: 1px solid var(--color-border);
		box-shadow: 0 -4px 16px rgb(0 0 0 / 12%);
		padding: var(--space-3) var(--space-4);
		z-index: 1;
	}

	.query-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-bottom: var(--space-3);
	}

	.query-display {
		flex: 1;
		min-height: var(--tap-min);
		display: flex;
		align-items: center;
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg);
		font-size: 1.3rem;
		font-weight: 700;
		letter-spacing: 0.02em;
		font-variant-numeric: tabular-nums;
	}
	.query-display .placeholder {
		color: var(--color-text-muted);
		font-weight: 400;
		font-size: 1rem;
	}

	.icon-btn {
		flex-shrink: 0;
		width: var(--tap-min);
		height: var(--tap-min);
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
		cursor: default;
	}
	.icon-btn:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
	}

	.layout-switch {
		position: relative;
		display: grid;
		grid-template-columns: 1fr 1fr;
		padding: var(--space-1);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-bg);
		margin-bottom: var(--space-3);
	}
	.layout-kissen {
		position: absolute;
		top: var(--space-1);
		bottom: var(--space-1);
		left: var(--space-1);
		width: calc(50% - var(--space-1));
		border-radius: calc(var(--radius) - 2px);
		background: var(--color-accent);
		transition: transform 0.2s ease;
	}
	.layout-kissen.rechts {
		transform: translateX(100%);
	}
	.layout-switch button {
		position: relative;
		z-index: 1;
		min-height: 2.6rem;
		border: none;
		border-radius: calc(var(--radius) - 2px);
		background: transparent;
		color: var(--color-text-muted);
		font: inherit;
		font-weight: 700;
		font-size: 0.85rem;
		cursor: pointer;
		transition: color 0.2s ease;
	}
	.layout-switch button.active {
		color: var(--color-accent-contrast);
	}

	.keyboard {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	/* Alphabet-Raster: kann je nach Präfix zwischen 0 und 29 Tasten enthalten
	   -- muss umbrechen, sieben Spalten pro Zeile als Ziel. */
	.keys {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.keys .key {
		flex: 1 1 calc(100% / 7 - var(--space-2));
	}
	/* QWERTZ-Zeile: bewusst KEIN Umbruch und KEINE feste Sieben-Spalten-Annahme
	   (echter Bug, hands-on per Screenshot gemeldet: eine 11er-Zeile
	   zersplitterte in zwei überbreite Zusatzzeilen, weil sie dieselbe
	   7er-Basis wie das Alphabet-Raster bekam) -- jede Zeile füllt sich mit
	   ihren eigenen (nach Kürzung übrigen) Tasten gleichmäßig über die volle
	   Breite, unabhängig von den anderen beiden Zeilen. */
	.row {
		display: flex;
		gap: var(--space-2);
	}
	.row .key {
		flex: 1 1 0;
	}

	.key {
		min-height: var(--tap-min);
		min-width: 2.2rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 700;
		font-size: 1.05rem;
		cursor: pointer;
		transition: opacity 0.12s ease, border-color 0.12s ease;
	}
	.key:hover:not(:disabled) {
		border-color: var(--color-accent);
	}
	.key:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 1px;
	}
	.key:active:not(:disabled) {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}
	/* Kommt vor, aber nicht mit dem bisherigen Präfix -- bleibt an seinem
	   Platz (kein hidden/reflow, siehe Kommentar oben im Script), nur
	   ausgegraut. Anders als eine "Aus"-Kachel: das ist kein Fehlerzustand,
	   nur "gerade nicht die richtige Taste". */
	.key:disabled {
		opacity: 0.35;
		cursor: default;
	}
</style>
