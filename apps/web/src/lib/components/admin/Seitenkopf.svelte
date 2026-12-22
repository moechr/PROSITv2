<script lang="ts">
	import type { Snippet } from 'svelte';
	import { t } from '$lib/i18n/index.svelte';
	import { untrack } from 'svelte';
	import { hilfeSpalte } from '$lib/hilfe.svelte';

	/**
	 * Überschrift einer Verwaltungsseite mit ihrem Erklärtext (Mockup
	 * "Verwaltung – Hilfetexte", 2026-12-16): Am Desktop ab 1280 px steht der
	 * Text in der rechten Spalte des Layouts, darunter hinter einem ⓘ neben
	 * der Überschrift, das ihn direkt darunter aufklappt. Kein Tooltip: Am
	 * Handy gibt es kein Drüberfahren. Warnungen gehören NICHT hierher, die
	 * bleiben im Inhalt sichtbar.
	 */
	let {
		titel,
		children,
		aktion,
		nurHier = false
	}: {
		titel: string;
		children?: Snippet;
		/** Knopf neben der Überschrift, z. B. "Neu laden" in der Auswertung. */
		aktion?: Snippet;
		/** Kein Platz für die rechte Spalte (z. B. Speisekarte mit Editor): immer per ⓘ. */
		nurHier?: boolean;
	} = $props();

	let offen = $state(false);
	let kopf = $state<HTMLElement>();
	const id = `hilfe-${Math.random().toString(36).slice(2, 8)}`;

	$effect(() => {
		const inhalt = children;
		const stelle = kopf;
		if (!inhalt || nurHier || !stelle) return;
		const abmelden = untrack(() => hilfeSpalte.anmelden({ inhalt, stelle }));
		return () => untrack(abmelden);
	});
</script>

<div class="kopf" bind:this={kopf} class:spalte={!!children && !nurHier}>
	<h2>{titel}</h2>
	{#if aktion}<span class="aktion">{@render aktion()}</span>{/if}
	{#if children}
		<button
			class="info"
			class:offen
			aria-expanded={offen}
			aria-controls={id}
			aria-label={offen ? t('hilfe.ausblenden') : t('hilfe.einblenden')}
			onclick={() => (offen = !offen)}
		>
			<svg width="22" height="22" viewBox="0 0 16 16" aria-hidden="true">
				<circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="1.4" />
				<path d="M8 7v4M8 4.6v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
			</svg>
		</button>
	{/if}
</div>
{#if children && offen}
	<div class="hilfe" class:spalte={!nurHier} {id}>
		{@render children()}
	</div>
{/if}

<style>
	.kopf {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		margin-bottom: var(--space-2);
	}

	h2 {
		margin: 0;
		font-size: 1.05rem;
	}

	.aktion {
		margin-left: auto;
	}

	.aktion + .info {
		margin-left: 0;
	}

	.info {
		flex-shrink: 0;
		width: var(--tap-min);
		height: var(--tap-min);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		margin: calc(-1 * var(--space-2)) 0;
		border: none;
		border-radius: 50%;
		background: none;
		color: var(--color-accent);
		cursor: pointer;
	}

	.info.offen {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.hilfe {
		margin-bottom: var(--space-4);
		padding: var(--space-3);
		border-radius: var(--radius-sm);
		background: color-mix(in srgb, var(--color-accent) 8%, var(--color-surface));
		font-size: 0.85rem;
		line-height: 1.5;
	}

	.hilfe :global(p) {
		margin: 0 0 var(--space-2);
	}

	.hilfe :global(p:last-child) {
		margin-bottom: 0;
	}

	/* Ab 1280 px steht der Text in der rechten Spalte des Layouts. */
	@media (min-width: 1280px) {
		.kopf.spalte .info,
		.hilfe.spalte {
			display: none;
		}

		.kopf.spalte {
			margin-bottom: var(--space-3);
		}
	}
</style>
