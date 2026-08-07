<script lang="ts">
	let {
		label,
		maxLength = 4,
		onConfirm,
		formatDisplay = (value: string) => value
	}: {
		label?: string;
		maxLength?: number;
		onConfirm: (value: string) => void;
		/** Wandelt die rohe Ziffernfolge für die Anzeige um (z. B. als Cent-Betrag "1250" -> "12,50 €") -- der an `onConfirm` übergebene Wert bleibt davon unberührt, immer die rohen Ziffern. */
		formatDisplay?: (value: string) => string;
	} = $props();

	let value = $state('');

	function press(digit: string) {
		if (value.length < maxLength) {
			value += digit;
		}
	}

	function backspace() {
		value = value.slice(0, -1);
	}

	function confirm() {
		if (value.length > 0) {
			onConfirm(value);
			value = '';
		}
	}

	const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
</script>

<div class="keypad">
	{#if label}
		<p class="label">{label}</p>
	{/if}
	<div class="display">{value ? formatDisplay(value) : '–'}</div>
	<div class="grid">
		{#each keys as digit (digit)}
			<button class="key" onclick={() => press(digit)}>{digit}</button>
		{/each}
		<button class="key backspace" onclick={backspace} aria-label="Löschen">&#9664;</button>
		<button class="key" onclick={() => press('0')}>0</button>
		<button class="key confirm" onclick={confirm}>OK</button>
	</div>
</div>

<style>
	.keypad {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		width: 100%;
		max-width: 22rem;
	}

	.label {
		margin: 0;
		font-size: 0.85rem;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.display {
		min-height: var(--tap-min);
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 1.8rem;
		font-weight: 700;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
	}

	.grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: var(--space-2);
	}

	.key {
		min-height: var(--tap-min);
		font-size: 1.3rem;
		font-weight: 600;
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		cursor: pointer;
	}

	.key:focus-visible {
		outline: 3px solid var(--color-accent);
		outline-offset: 2px;
	}

	.key.confirm {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}
</style>
