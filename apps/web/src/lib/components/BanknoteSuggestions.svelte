<script lang="ts">
	/**
	 * Schnellvorschläge fürs "erhalten"-Feld -- echte Scheinwerte (Bassist-
	 * Vorbild S.23: dort eine eigene Barzahlungs-Ansicht mit Schein-Buttons).
	 * Ursprünglich nur in PaymentDialog.svelte, hierher extrahiert (hands-on
	 * gemeldet, 2026-08-10: "die euro schein schnelltippeingabe soll auch in
	 * die POS Kasse mit rein") -- unverändertes Verhalten, jetzt an beiden
	 * Kassiervorgängen (Tisch-Zahldialog UND POS-Kasse) verfügbar.
	 *
	 * Erste Version rundete stattdessen nur auf den nächsten 1/5/10er --
	 * ergab Vorschläge wie "195 €", die kein Gast je tatsächlich in der Hand
	 * hätte.
	 */
	let { total, onSelect }: { total: number; onSelect: (amount: number) => void } = $props();

	const BANKNOTES = [5, 10, 20, 50, 100, 200, 500];
	function billSuggestions(total: number): number[] {
		if (total <= 0) return [];
		const notes = BANKNOTES.filter((n) => n >= total);
		if (notes.length > 0) return notes.slice(0, 3);
		// Größer als der größte Schein (500 €) -- fällt zurück auf den nächsten Hunderter.
		return [Math.ceil(total / 100) * 100];
	}

	/** Angelehnt an die echten Euro-Scheinfarben — auf einen Blick als "das ist ein Schein" erkennbar, nicht nur eine Zahl. */
	const NOTE_COLORS: Record<number, string> = {
		5: '#8c8c8c',
		10: '#b3352b',
		20: '#1c5aa8',
		50: '#e07b1e',
		100: '#2e7d46',
		200: '#c9a520',
		500: '#7b3fa0'
	};
	function noteColor(amount: number): string {
		return NOTE_COLORS[amount] ?? '#4a5568';
	}

	let suggestions = $derived(billSuggestions(total));
</script>

{#if suggestions.length > 0}
	<div class="suggestions">
		{#each suggestions as amount (amount)}
			<button class="note-chip" style="--note-color: {noteColor(amount)}" onclick={() => onSelect(amount)}>
				<span class="note-value">{amount}</span>
				<span class="note-currency">€</span>
			</button>
		{/each}
	</div>
{/if}

<style>
	.suggestions {
		flex-shrink: 0;
		display: flex;
		gap: var(--space-2);
	}

	/* Klein abgebildeter Schein statt einer reinen Textschaltfläche (Nutzer-
	   feedback) -- Seitenverhältnis/Farbe lehnen sich an echte Euro-Scheine
	   an, damit auf einen Blick klar ist "das ist ein Geldschein", nicht nur
	   eine beliebige Zahl. */
	.note-chip {
		flex-shrink: 0;
		width: 3rem;
		aspect-ratio: 2 / 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		border-radius: 4px;
		border: 1px solid rgb(0 0 0 / 20%);
		background: var(--note-color);
		color: white;
		cursor: pointer;
	}

	.note-value {
		font-weight: 700;
		font-size: 0.8rem;
		line-height: 1.1;
	}

	.note-currency {
		font-size: 0.55rem;
		opacity: 0.85;
	}
</style>
