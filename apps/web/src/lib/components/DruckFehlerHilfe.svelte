<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { druckFehlerArt } from '$lib/druckFehler';

	/** Rohe Fehlermeldung; die Erklärung erscheint nur, wenn sie erkannt wird. */
	let { fehler }: { fehler: string | null | undefined } = $props();

	let art = $derived(druckFehlerArt(fehler));
</script>

{#if art}
	<span class="druck-hilfe">{t(`druckFehler.${art}`)}</span>
{/if}

<style>
	/* Eigene Zeile unter der Rohmeldung, normale Schrift statt Fehlerrot: Das
	   ist der Teil, den man lesen soll, die Rohmeldung ist zum Nachschlagen. */
	.druck-hilfe {
		display: block;
		flex-basis: 100%;
		margin-top: var(--space-1);
		color: var(--color-text);
		font-weight: 400;
		line-height: 1.4;
	}
</style>
