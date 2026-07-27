<script lang="ts">
	let {
		productName,
		qty,
		unitPrice,
		onChange,
		onClose
	}: {
		productName: string;
		qty: number;
		unitPrice: number;
		onChange: (qty: number) => void;
		onClose: () => void;
	} = $props();

	// Lokale, editierbare Kopie: bewusst nur der Startwert beim Öffnen, damit
	// Tippen im Stepper nicht mit dem Prop kollidiert (die Komponente wird bei
	// jedem Öffnen für ein Produkt frisch gemountet, siehe Aufrufer).
	// svelte-ignore state_referenced_locally
	let value = $state(qty);

	function step(delta: number) {
		value = Math.max(0, value + delta);
	}

	function apply() {
		onChange(value);
		onClose();
	}

	function remove() {
		onChange(0);
		onClose();
	}
</script>

<div class="backdrop" onclick={onClose} role="presentation"></div>
<div class="sheet">
	<h2>{productName}</h2>
	<p class="unit-price">{unitPrice.toFixed(2)}&nbsp;€ / Stück</p>

	<div class="stepper">
		<button class="step" onclick={() => step(-1)} disabled={value === 0} aria-label="Weniger">
			&minus;
		</button>
		<span class="value">{value}</span>
		<button class="step" onclick={() => step(1)} aria-label="Mehr">+</button>
	</div>

	<p class="line-total">{(value * unitPrice).toFixed(2)}&nbsp;€</p>

	<div class="actions">
		<button class="remove" onclick={remove}>Entfernen</button>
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

	.stepper {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-5);
		margin-bottom: var(--space-3);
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

	.line-total {
		margin: 0 0 var(--space-4);
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.actions {
		display: flex;
		gap: var(--space-3);
	}

	.actions button {
		flex: 1;
		min-height: var(--tap-min);
		border-radius: var(--radius);
		font-weight: 600;
		font-size: 1rem;
		cursor: pointer;
	}

	.remove {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-crit);
	}

	.apply {
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}
</style>
