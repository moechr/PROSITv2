<script lang="ts">
	import type { CartLine } from '$lib/cart';

	let {
		line,
		mayChangePrice = false,
		onApply,
		onRemove,
		onClose
	}: {
		line: CartLine;
		/** Preis-Override ist ein eigenes Recht, nicht jeder Kellner darf das. */
		mayChangePrice?: boolean;
		/** scope 'one' wirkt nur auf eine Einheit der Zeile, 'all' auf alle. */
		onApply: (changes: { qty: number; note: string; priceOverride: number | null }, scope: 'one' | 'all') => void;
		onRemove: () => void;
		onClose: () => void;
	} = $props();

	// Lokale Arbeitskopie; die Komponente wird pro geöffneter Zeile frisch gemountet.
	// svelte-ignore state_referenced_locally
	let qty = $state(line.qty);
	// svelte-ignore state_referenced_locally
	let note = $state(line.note ?? '');
	// svelte-ignore state_referenced_locally
	let priceText = $state(line.priceOverride != null ? line.priceOverride.toFixed(2) : '');

	let priceError = $state('');

	let effectiveUnitPrice = $derived.by(() => {
		const parsed = parseFloat(priceText.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : line.basePrice;
	});

	function step(delta: number) {
		qty = Math.max(0, qty + delta);
	}

	function parsePriceOverride(): number | null | 'error' {
		const raw = priceText.trim().replace(',', '.');
		if (raw === '') return null;
		const parsed = parseFloat(raw);
		if (!Number.isFinite(parsed) || parsed < 0) return 'error';
		if (parsed > 9999.99) return 'error';
		return Math.round(parsed * 100) / 100;
	}

	function apply(scope: 'one' | 'all') {
		const parsed = parsePriceOverride();
		if (parsed === 'error') {
			priceError = 'Ungültiger Preis';
			return;
		}
		priceError = '';
		// scope 'one' spaltet immer genau eine Einheit ab — der Stepper oben steuert nur
		// die Gesamtmenge der Zeile (relevant für scope 'all'). Würde man hier den
		// Stepper-Wert durchreichen, bliebe er beim Öffnen auf line.qty stehen und
		// "Für 1 übernehmen" würde ungewollt auf die ganze Zeile wirken (keine Abspaltung,
		// kein sichtbarer zweiter Eintrag im Warenkorb).
		const splitQty = scope === 'one' ? 1 : qty;
		onApply({ qty: splitQty, note: note.trim(), priceOverride: parsed }, scope);
		onClose();
	}
</script>

<div class="backdrop" onclick={onClose} role="presentation"></div>
<div class="sheet">
	<h2>{line.name}</h2>
	<p class="unit-price">
		{effectiveUnitPrice.toFixed(2)}&nbsp;€ / Stück
		{#if line.priceOverride != null || priceText.trim() !== ''}
			<span class="original">statt {line.basePrice.toFixed(2)}&nbsp;€</span>
		{/if}
	</p>

	<div class="stepper">
		<button class="step" onclick={() => step(-1)} disabled={qty === 0} aria-label="Weniger">
			&minus;
		</button>
		<span class="value">{qty}</span>
		<button class="step" onclick={() => step(1)} aria-label="Mehr">+</button>
	</div>

	<label class="field">
		<span>Sonderwunsch</span>
		<input type="text" bind:value={note} placeholder="z. B. ohne Zwiebeln" />
	</label>

	{#if mayChangePrice}
		<label class="field">
			<span>Preis pro Stück abweichend</span>
			<input
				type="text"
				inputmode="decimal"
				bind:value={priceText}
				placeholder={line.basePrice.toFixed(2)}
			/>
		</label>
		{#if priceError}
			<p class="error">{priceError}</p>
		{/if}
	{/if}

	<p class="line-total">{(qty * effectiveUnitPrice).toFixed(2)}&nbsp;€</p>

	<div class="actions">
		<button class="remove" onclick={onRemove}>Entfernen</button>
		{#if line.qty > 1}
			<button class="apply-one" onclick={() => apply('one')}>Für 1 übernehmen</button>
			<button class="apply" onclick={() => apply('all')}>Für alle {line.qty}</button>
		{:else}
			<button class="apply" onclick={() => apply('all')}>Übernehmen</button>
		{/if}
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
		background: var(--color-surface);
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

	.remove {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-crit);
	}

	.apply-one {
		border: 1px solid var(--color-accent);
		background: var(--color-surface);
		color: var(--color-accent);
	}

	.apply {
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}
</style>
