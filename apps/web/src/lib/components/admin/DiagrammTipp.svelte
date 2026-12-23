<script lang="ts">
	/**
	 * Werte zur Stelle unter Finger oder Maus. Sitzt im (relativ
	 * positionierten) Diagramm; `anteil` ist die Stelle quer durchs Diagramm
	 * von 0 bis 1 -- um denselben Anteil der eigenen Breite verschoben, bleibt
	 * der Kasten an beiden Rändern im Diagramm.
	 */
	let {
		anteil,
		oben = 0,
		titel,
		zeilen
	}: {
		anteil: number;
		oben?: number;
		titel: string;
		zeilen: { wert: string; name?: string; farbe?: string }[];
	} = $props();

	let versatz = $derived(Math.max(0, Math.min(1, anteil)) * 100);
</script>

<div class="tipp" style:top="{oben}px" style:left="{versatz}%" style:transform="translateX(-{versatz}%)">
	<strong>{titel}</strong>
	{#each zeilen as z, i (i)}
		<div>
			{#if z.farbe}<i style:background={z.farbe}></i>{/if}
			<b>{z.wert}</b>
			{#if z.name}<span>{z.name}</span>{/if}
		</div>
	{/each}
</div>

<style>
	.tipp {
		position: absolute;
		z-index: 2;
		pointer-events: none;
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		box-shadow: 0 4px 16px rgb(0 0 0 / 20%);
		font-size: 0.82rem;
		white-space: nowrap;
	}

	div div {
		display: flex;
		align-items: center;
		gap: 0.4em;
	}

	i {
		width: 12px;
		height: 3px;
		border-radius: 2px;
	}

	b {
		font-variant-numeric: tabular-nums;
	}

	span {
		color: var(--color-text-muted);
	}
</style>
