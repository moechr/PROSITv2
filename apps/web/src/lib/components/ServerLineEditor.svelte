<script lang="ts">
	import { betrag, t } from '$lib/i18n/index.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { noteMemory } from '$lib/noteMemory.svelte';
	import type { ServerLine } from '$lib/orderstate/orderStatus';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';

	/**
	 * Bearbeitet eine bereits gesendete, noch nicht freigegebene Position
	 * direkt (Ebene 1) — anders als `LineEditor.svelte` (Warenkorb vor dem
	 * Senden) gibt es hier keine Mengen-Aufspaltung "für eine/alle Einheiten":
	 * eine `order_lines`-Zeile ist serverseitig schon eine einzelne
	 * bestellte Einheit (qty immer 1, siehe bookOrder.ts). Kein Mengenfeld
	 * mehr hier (2026-08-04, Bruch mit einer früheren Fassung dieser
	 * Komponente): "eine Einheit weniger" heißt "stornieren" (immer
	 * möglich, auch nach Freigabe, nicht über diesen Dialog), "eine Einheit
	 * mehr" heißt nachbestellen.
	 */
	let {
		line,
		mayChangePrice = false,
		onApply,
		onClose
	}: {
		line: ServerLine;
		/** Preis-Override ist ein eigenes Recht, nicht jeder Kellner darf das. */
		mayChangePrice?: boolean;
		onApply: (edit: { note: string | null; priceOverride: number | null }) => void;
		onClose: () => void;
	} = $props();

	let listPrice = $derived(catalog.productById(line.productId)?.price ?? line.price);

	// Lokale Arbeitskopie; die Komponente wird pro geöffneter Zeile frisch gemountet.
	// svelte-ignore state_referenced_locally
	let note = $state(line.note ?? '');
	// svelte-ignore state_referenced_locally
	let priceText = $state(line.price.toFixed(2));

	let priceError = $state('');

	let effectiveUnitPrice = $derived.by(() => {
		const parsed = parseFloat(priceText.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : listPrice;
	});

	function parsePriceOverride(): number | null | 'error' {
		const raw = priceText.trim().replace(',', '.');
		if (raw === '') return null;
		const parsed = parseFloat(raw);
		if (!Number.isFinite(parsed) || parsed < 0) return 'error';
		if (parsed > 9999.99) return 'error';
		return Math.round(parsed * 100) / 100;
	}

	function apply() {
		const parsed = parsePriceOverride();
		if (parsed === 'error') {
			priceError = t('allgemein.ungueltigerPreis');
			return;
		}
		priceError = '';
		noteMemory.remember(note, line.productId);
		onApply({ note: note.trim() || null, priceOverride: parsed });
		onClose();
	}
</script>

<div class="modal-root" use:modal={{ onClose: onClose }}>
<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<div class="sheet scroll-shadows">
	<h2>{line.name}</h2>
	<p class="unit-price">
		{t('position.proStueck', { preis: betrag(effectiveUnitPrice) })}
		{#if effectiveUnitPrice !== listPrice}
			<span class="original">{t('position.statt', { preis: betrag(listPrice) })}</span>
		{/if}
	</p>

	<label class="field">
		<span>{t('position.sonderwunsch')}</span>
		<input type="text" bind:value={note} placeholder={t('position.sonderwunschBeispiel')} />
	</label>

	{#if noteMemory.recentFor(line.productId).length > 0}
		<div class="note-chips">
			{#each noteMemory.recentFor(line.productId) as suggestion (suggestion)}
				<button class="note-chip" onclick={() => (note = suggestion)}>{suggestion}</button>
			{/each}
		</div>
	{/if}

	{#if mayChangePrice}
		<label class="field">
			<span>{t('position.preisAbweichend')}</span>
			<input type="text" inputmode="decimal" bind:value={priceText} placeholder={listPrice.toFixed(2)} />
		</label>
		{#if priceError}
			<p class="error">{priceError}</p>
		{/if}
	{/if}

	<div class="actions">
		<button class="cancel" onclick={onClose}>{t('allgemein.abbrechen')}</button>
		<button class="apply" onclick={apply}>{t('allgemein.uebernehmen')}</button>
	</div>
</div>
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
		background: rgb(0 0 0 / 40%);
		z-index: 46;
	}

	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		/* Muss auf der Bottom-Nav aufsitzen -- via --bottom-nav-total-height
		   ((bedienung)/+layout.svelte), das automatisch mitwächst, egal wie
		   hoch die Nav gerade ist (echter Bug, hands-on gemeldet 2026-08-29:
		   eine Sende-Leiste verschwand unter der Nav, weil hier noch mit der
		   alten, zu kurzen --tap-min gerechnet wurde). Fallback für den Fall
		   eines künftigen Einsatzes außerhalb von (bedienung). */
		bottom: var(--bottom-nav-total-height, calc(var(--tap-min) + var(--safe-bottom)));
		max-height: calc(90vh - var(--bottom-nav-total-height, calc(var(--tap-min) + var(--safe-bottom))));
		overflow-y: auto;
		/* Hintergrund kommt von .scroll-shadows (tokens.css). */
		border-radius: var(--radius) var(--radius) 0 0;
		padding: var(--space-5) var(--space-4);
		box-shadow: 0 -4px 20px rgb(0 0 0 / 15%);
		z-index: 47;
		text-align: center;
	}

	h2 {
		margin: 0 0 var(--space-1);
		font-size: 1.2rem;
	}

	.unit-price {
		margin: 0 0 var(--space-4);
		color: var(--color-text-muted);
	}

	.original {
		text-decoration: line-through;
		margin-left: 0.4em;
		opacity: 0.7;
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

	.field input {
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

	.note-chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin: calc(-1 * var(--space-2)) 0 var(--space-3);
	}

	.note-chip {
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text-muted);
		border-radius: 999px;
		padding: 0.3em 0.9em;
		font-size: 0.85rem;
		font-weight: 500;
		cursor: pointer;
	}

	.error {
		margin: 0 0 var(--space-3);
		color: var(--color-crit);
		font-weight: 600;
	}

	.actions {
		display: flex;
		gap: var(--space-2);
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
</style>
