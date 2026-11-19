<script lang="ts">
	import { betrag, t } from '$lib/i18n/index.svelte';
	import { catalog, isLowStock, type Product } from '$lib/catalog.svelte';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';

	/**
	 * Ersatz für eine ausverkaufte Position wählen (hands-on gewünscht,
	 * 2026-08-13). Bis dahin endete "ausverkauft" bei "bestätigen" -- die
	 * Meldung verschwand, und das eigentliche Problem stand weiter am Tisch:
	 * der Gast bekommt nichts.
	 *
	 * Zwei Entscheidungen, die die Liste brauchbar machen:
	 *
	 * 1. **Gleiche Kategorie zuerst.** Wer kein Weizen bekommt, will als
	 *    Nächstes ein anderes Getränk sehen, keine Pizza. Der Rest folgt
	 *    darunter, damit auch der seltene Fall möglich bleibt.
	 * 2. **Ausverkauftes ist nicht anwählbar, verschwindet aber nicht.** Es
	 *    wegzulassen sähe aus, als gäbe es den Artikel nicht -- der Gast
	 *    fragt aber genau danach. Sichtbar und gesperrt ist die ehrliche
	 *    Antwort.
	 */
	let {
		ersetzt,
		onPick,
		onClose,
		busy = false
	}: {
		/** Die ausverkaufte Position, um die es geht -- steht als Bezug im Kopf. */
		ersetzt: { name: string; productId: string };
		onPick: (product: Product) => void;
		onClose: () => void;
		busy?: boolean;
	} = $props();

	let suche = $state('');

	let kategorieDesErsetzten = $derived(catalog.products.find((p) => p.id === ersetzt.productId)?.categoryId ?? null);

	function kategorieName(id: string | null): string {
		return catalog.categories.find((c) => c.id === id)?.name ?? t('produkt.uebrige');
	}

	let treffer = $derived.by(() => {
		const begriff = suche.trim().toLowerCase();
		return catalog.products
			.filter((p) => p.id !== ersetzt.productId)
			.filter((p) => begriff === '' || p.name.toLowerCase().includes(begriff))
			.slice()
			.sort((a, b) => {
				// Gleiche Kategorie zuerst, darin verfügbare vor ausverkauften.
				const aNah = a.categoryId === kategorieDesErsetzten ? 0 : 1;
				const bNah = b.categoryId === kategorieDesErsetzten ? 0 : 1;
				if (aNah !== bNah) return aNah - bNah;
				if (a.available !== b.available) return a.available ? -1 : 1;
				return a.name.localeCompare(b.name, 'de');
			});
	});
</script>

<div class="modal-root" use:modal={{ onClose: busy ? undefined : onClose }}>
<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<section class="sheet" aria-label={t('ersatz.waehlen')}>
	<header>
		<h2>{t('ersatz.titel', { name: ersetzt.name })}</h2>
		<p class="hint">
			{t('ersatz.hinweis')}
		</p>
	</header>

	<input
		type="search"
		placeholder={t('allgemein.suchen')}
		bind:value={suche}
		aria-label={t('produkt.suchen')}
		disabled={busy}
	/>

	{#if treffer.length === 0}
		<p class="empty">{t('produkt.keinGefunden')}</p>
	{:else}
		<ul class="scroll-shadows">
			{#each treffer as product (product.id)}
				<li>
					<button
						class="pick"
						disabled={!product.available || busy}
						onclick={() => onPick(product)}
					>
						<span class="name">{product.name}</span>
						{#if product.categoryId !== kategorieDesErsetzten}
							<span class="kategorie">{kategorieName(product.categoryId)}</span>
						{/if}
						{#if !product.available}
							<span class="marker out">{t('produkt.ausverkauft')}</span>
						{:else if isLowStock(product)}
							<span class="marker low">{t('produkt.nurNoch', { anzahl: product.stock ?? 0 })}</span>
						{/if}
						<span class="price">{betrag(product.price)}</span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}

	<button class="close" onclick={onClose} disabled={busy}>{t('allgemein.abbrechen')}</button>
</section>
</div>

<style>
	/* z-index 46/47 statt der bisherigen 40/41 -- sonst läge dieses Sheet bei
	   genügend Inhalt unsichtbar hinter `.sticky-head` in
	   tables/[id]/+page.svelte (z-index 45 seit dem 2026-09-02er
	   Warenkorb-Fix). Gleicher Fund/gleiche Lösung wie in MixSheet.svelte,
	   dort ausführlicher begründet. */
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.45);
		z-index: 46;
	}

	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 47;
		display: flex;
		flex-direction: column;
		max-height: 85vh;
		padding: var(--space-4);
		/* Sonst hinter dem Home-Indicator-Streifen eines iPhones versteckt
		   (hands-on gemeldet, 2026-08-25). */
		padding-bottom: calc(var(--space-4) + var(--safe-bottom));
		gap: var(--space-3);
		background: var(--color-surface);
		border-top-left-radius: var(--radius-lg);
		border-top-right-radius: var(--radius-lg);
	}

	h2 {
		margin: 0;
		font-size: 1.05rem;
	}

	.hint,
	.empty {
		margin: var(--space-1) 0 0;
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	input[type='search'] {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.pick {
		width: 100%;
		min-height: var(--tap-min);
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
	}

	.pick:disabled {
		cursor: not-allowed;
		opacity: 0.55;
	}

	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.kategorie,
	.marker {
		flex-shrink: 0;
		font-size: 0.7rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		color: var(--color-text-muted);
	}

	.marker.out {
		color: var(--color-crit);
	}

	.marker.low {
		color: var(--color-warn);
	}

	.price {
		flex-shrink: 0;
		font-variant-numeric: tabular-nums;
	}

	.close {
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
</style>
