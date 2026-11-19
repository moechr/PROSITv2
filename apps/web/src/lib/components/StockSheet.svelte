<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { catalog, isLowStock, type Product } from '$lib/catalog.svelte';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';

	/**
	 * Restmengen auf einen Blick (Ebene 3, hands-on gewünscht seit 2026-07-30:
	 * "der Kellner soll nachschauen können, wie viel von einem Produkt noch auf
	 * Lager ist -- z. B. bevor er einem Gast eine knappe Portion anbietet").
	 *
	 * Bewusst eine eigene Übersicht statt einer Zahl an jeder Kachel: in der
	 * Bestellansicht ist die Frage "was tippe ich als Nächstes", nicht "wie
	 * viel ist noch da" -- eine Zahl an jedem Artikel wäre dort dauerhaftes
	 * Rauschen. Gefragt wird die Restmenge dagegen punktuell, und dann für
	 * genau einen Artikel. Die Warnung "nur noch N×" an der Kachel bleibt
	 * davon unberührt, sie ist der ungefragte Hinweis kurz vor Schluss.
	 *
	 * Gezeigt wird nur, was überhaupt eine Bestandsführung hat. Produkte ohne
	 * (Fassbier & Co.) gehören nicht in eine Liste über knappe Ware -- sie
	 * würden sie nur verlängern, ohne je die Antwort zu sein.
	 *
	 * Die Zahlen kommen fertig vom Server (`GET /menu`, `computeRemainingStock`)
	 * und sind bei Kombigerichten bereits über die Zutaten aufgelöst: "noch 4
	 * Schnitzel mit Pommes" heißt, dass davon vier machbar sind, nicht dass
	 * irgendwo eine 4 steht.
	 */
	let { onClose }: { onClose: () => void } = $props();

	/** Knappstes zuerst -- danach wird gesucht, nicht nach dem Alphabet. */
	let tracked = $derived(
		catalog.products
			.filter((p): p is Product & { stock: number } => p.stock !== null)
			.slice()
			.sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name, 'de'))
	);

	let ausverkauft = $derived(tracked.filter((p) => p.stock <= 0).length);
</script>

<div class="modal-root" use:modal={{ onClose: onClose }}>
<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<section class="sheet" aria-label={t('restmengen.titel')}>
	<header>
		<h2>{t('restmengen.titel')}</h2>
		<p class="hint">
			{t('restmengen.hinweis')}
		</p>
	</header>

	{#if tracked.length === 0}
		<p class="empty">{t('restmengen.keine')}</p>
	{:else}
		<ul class="scroll-shadows">
			{#each tracked as product (product.id)}
				<li class:out={product.stock <= 0} class:low={isLowStock(product)}>
					<span class="name">{product.name}</span>
					<span class="count">{product.stock <= 0 ? t('restmengen.aus') : product.stock}</span>
				</li>
			{/each}
		</ul>
		{#if ausverkauft > 0}
			<p class="summary">{t('restmengen.ausverkauft', { anzahl: ausverkauft })}</p>
		{/if}
	{/if}

	<button class="close" onclick={onClose}>{t('allgemein.schliessen')}</button>
</section>
</div>

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.45);
		z-index: 40;
	}

	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 41;
		display: flex;
		flex-direction: column;
		max-height: 80vh;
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
	.empty,
	.summary {
		margin: var(--space-1) 0 0;
		font-size: 0.8rem;
		color: var(--color-text-muted);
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

	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Die Zahl ist die Antwort -- sie trägt das Gewicht, nicht der Name. */
	.count {
		flex-shrink: 0;
		font-variant-numeric: tabular-nums;
		font-weight: 700;
	}

	li.low {
		border-color: var(--color-warn);
	}

	li.low .count {
		color: var(--color-warn);
	}

	li.out {
		border-color: var(--color-crit);
		opacity: 0.75;
	}

	li.out .count {
		color: var(--color-crit);
	}

	.close {
		min-height: var(--tap-min);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg);
		color: var(--color-text);
		font-weight: 600;
		cursor: pointer;
	}
</style>
