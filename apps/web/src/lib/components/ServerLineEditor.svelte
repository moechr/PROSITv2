<script lang="ts">
	import { catalog } from '$lib/catalog.svelte';
	import { noteMemory } from '$lib/noteMemory.svelte';
	import type { ServerLine } from '$lib/orderstate/orderStatus';
	import { scrollLock } from '$lib/scrollLock';

	/**
	 * Bearbeitet eine bereits gesendete, noch nicht freigegebene Position
	 * direkt (Ebene 1) — anders als `LineEditor.svelte` (Warenkorb vor dem
	 * Senden) gibt es hier keine Mengen-Aufspaltung "für eine/alle Einheiten":
	 * eine `order_lines`-Zeile ist serverseitig schon eine einzelne,
	 * eindeutige Zeile, keine gruppierte Menge mehrerer Warenkorb-Einheiten.
	 * Entfernen läuft bewusst weiterhin über "stornieren" (immer möglich,
	 * auch nach Freigabe), nicht über diesen Dialog.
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
		onApply: (edit: { qty: number; note: string | null; priceOverride: number | null }) => void;
		onClose: () => void;
	} = $props();

	let listPrice = $derived(catalog.productById(line.productId)?.price ?? line.price);

	// Lokale Arbeitskopie; die Komponente wird pro geöffneter Zeile frisch gemountet.
	// svelte-ignore state_referenced_locally
	let qty = $state(line.qty);
	// svelte-ignore state_referenced_locally
	let note = $state(line.note ?? '');
	// svelte-ignore state_referenced_locally
	let priceText = $state(line.price.toFixed(2));

	let priceError = $state('');

	let effectiveUnitPrice = $derived.by(() => {
		const parsed = parseFloat(priceText.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : listPrice;
	});

	function step(delta: number) {
		qty = Math.max(1, qty + delta);
	}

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
			priceError = 'Ungültiger Preis';
			return;
		}
		priceError = '';
		noteMemory.remember(note);
		onApply({ qty, note: note.trim() || null, priceOverride: parsed });
		onClose();
	}
</script>

<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<div class="sheet scroll-shadows">
	<h2>{line.name}</h2>
	<p class="unit-price">
		{effectiveUnitPrice.toFixed(2)}&nbsp;€ / Stück
		{#if effectiveUnitPrice !== listPrice}
			<span class="original">statt {listPrice.toFixed(2)}&nbsp;€</span>
		{/if}
	</p>

	<div class="stepper">
		<button class="step" onclick={() => step(-1)} disabled={qty <= 1} aria-label="Weniger">
			&minus;
		</button>
		<span class="value">{qty}</span>
		<button class="step" onclick={() => step(1)} aria-label="Mehr">+</button>
	</div>

	<label class="field">
		<span>Sonderwunsch</span>
		<input type="text" bind:value={note} placeholder="z. B. ohne Zwiebeln" />
	</label>

	{#if noteMemory.recent.length > 0}
		<div class="note-chips">
			{#each noteMemory.recent as suggestion (suggestion)}
				<button class="note-chip" onclick={() => (note = suggestion)}>{suggestion}</button>
			{/each}
		</div>
	{/if}

	{#if mayChangePrice}
		<label class="field">
			<span>Preis pro Stück abweichend</span>
			<input type="text" inputmode="decimal" bind:value={priceText} placeholder={listPrice.toFixed(2)} />
		</label>
		{#if priceError}
			<p class="error">{priceError}</p>
		{/if}
	{/if}

	<p class="line-total">{(qty * effectiveUnitPrice).toFixed(2)}&nbsp;€</p>

	<div class="actions">
		<button class="cancel" onclick={onClose}>Abbrechen</button>
		<button class="apply" onclick={apply}>Übernehmen</button>
	</div>
</div>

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
		bottom: var(--tap-min);
		max-height: calc(90vh - var(--tap-min));
		overflow-y: auto;
		/* Hintergrund kommt von .scroll-shadows (tokens.css). */
		border-radius: var(--radius) var(--radius) 0 0;
		padding: var(--space-5) var(--space-4);
		box-shadow: 0 -4px 20px rgb(0 0 0 / 15%);
		z-index: 41;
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

	.stepper {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-5);
		margin-bottom: var(--space-4);
	}

	.step {
		width: var(--tap-min);
		height: var(--tap-min);
		border-radius: 999px;
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		font-size: 1.6rem;
		font-weight: 700;
		cursor: pointer;
	}

	.step:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.value {
		min-width: 2.5ch;
		font-size: 2rem;
		font-weight: 700;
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

	.line-total {
		margin: 0 0 var(--space-4);
		font-weight: 700;
		font-size: 1.1rem;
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
