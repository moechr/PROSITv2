<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	let {
		label,
		maxLength = 4,
		onConfirm,
		formatDisplay = (value: string) => value,
		allowDecimal = false
	}: {
		label?: string;
		maxLength?: number;
		onConfirm: (value: string) => void;
		/** Wandelt die rohe Ziffernfolge für die Anzeige um (z. B. als Cent-Betrag "1250" -> "12,50 €") -- der an `onConfirm` übergebene Wert bleibt davon unberührt, immer die rohen Ziffern. Bei `allowDecimal` ignoriert, siehe dort. */
		formatDisplay?: (value: string) => string;
		/**
		 * Zeigt zusätzlich eine ","-Taste (hands-on gemeldet, 2026-08-09: "im
		 * zahlenfeld geht mir generell noch die komma taste ab, die alternativ
		 * zum centgenauen eingeben verwendet wird") -- reine Eingabehilfe, KEIN
		 * neues Ausgabeformat: "12,50" wird vor `onConfirm` intern zu "1250"
		 * normalisiert, exakt derselbe Cent-Ziffernfolge-Vertrag wie bisher
		 * (centsToAmountText & Co. in PaymentDialog.svelte/kasse/+page.svelte
		 * bleiben unverändert -- der Comma ist nur ein alternativer Tippweg
		 * zum bisherigen "1250 eintippen"). Bewusst NICHT der Default -- bei
		 * reinen Ganzzahl-Eingaben (Tischnummer, Bestand) wäre eine Komma-
		 * Taste sinnlos.
		 */
		allowDecimal?: boolean;
	} = $props();

	let value = $state('');

	/** Ziffern vor einem eventuellen Komma zählen gegen `maxLength`, danach (mit Komma) höchstens 2 Nachkommastellen -- Cent-Genauigkeit, mehr ergäbe ohnehin keinen Sinn. */
	function press(digit: string) {
		const commaIndex = value.indexOf(',');
		if (commaIndex === -1) {
			if (value.length >= maxLength) return;
		} else if (value.length - commaIndex - 1 >= 2) {
			return;
		}
		value += digit;
	}

	function pressComma() {
		if (!allowDecimal || value.includes(',')) return;
		value += value === '' ? '0,' : ',';
	}

	function backspace() {
		value = value.slice(0, -1);
	}

	/** "12,5" -> "1250" (rechts mit "0" auf 2 Nachkommastellen aufgefüllt), ",5"/"0,5" -> "50" -- derselbe Cent-Ziffernfolge-Vertrag wie eine direkte "1250"-Eingabe, unabhängig vom Tippweg. */
	function normalizeToCents(raw: string): string {
		if (!raw.includes(',')) return raw;
		const [wholePart, centPart = ''] = raw.split(',');
		const cents = (centPart + '00').slice(0, 2);
		const wholeDigits = wholePart === '' ? '0' : wholePart;
		return `${wholeDigits}${cents}`.replace(/^0+(?=\d)/, '');
	}

	function confirm() {
		if (value.length === 0 || value === ',') return;
		onConfirm(allowDecimal ? normalizeToCents(value) : value);
		value = '';
	}

	const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
</script>

<div class="keypad">
	{#if label}
		<p class="label">{label}</p>
	{/if}
	<!-- Bei allowDecimal zeigt die Anzeige die rohe Eingabe direkt (mit Komma,
	     so wie getippt) statt über `formatDisplay` zu laufen -- bestehende
	     formatDisplay-Implementierungen (z. B. centsToAmountText) erwarten
	     eine reine Ziffernfolge und würden ein Komma mitten in der Eingabe
	     falsch interpretieren. -->
	<div class="display">
		{#if !value}
			–
		{:else if allowDecimal}
			{value}&nbsp;€
		{:else}
			{formatDisplay(value)}
		{/if}
	</div>
	<div class="grid" class:with-comma={allowDecimal}>
		{#each keys as digit (digit)}
			<button class="key" onclick={() => press(digit)}>{digit}</button>
		{/each}
		{#if allowDecimal}
			<button class="key" onclick={pressComma} disabled={value.includes(',')}>,</button>
		{/if}
		<button class="key backspace" onclick={backspace} aria-label={t('allgemein.loeschen')}>&#9664;</button>
		<button class="key" onclick={() => press('0')}>0</button>
		<button class="key confirm" onclick={confirm}>{t('allgemein.ok')}</button>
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

	/* Mit Komma-Taste sind es 13 statt 11 Tasten -- passt nicht mehr bündig
	   in die bisherigen 4 Reihen zu je 3; "OK" bekommt stattdessen eine
	   eigene, volle Reihe darunter (","/⌫/0 füllen die letzte reguläre Reihe). */
	.grid.with-comma .confirm {
		grid-column: 1 / -1;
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

	.key:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.key.confirm {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}
</style>
