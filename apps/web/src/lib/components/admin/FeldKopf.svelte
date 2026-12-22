<script lang="ts">
	import type { Snippet } from 'svelte';
	import { untrack } from 'svelte';
	import { t } from '$lib/i18n/index.svelte';
	import { hilfeSpalte } from '$lib/hilfe.svelte';

	/**
	 * Beschriftung eines Formularfelds mit seinem Erklärtext, nach demselben
	 * Muster wie Seitenkopf.svelte: Unter 1280 px steht der Text hinter einem
	 * ⓘ und klappt direkt unter der Beschriftung auf, ab 1280 px ist er immer
	 * sichtbar -- dort ist Platz, am Handy würde er die Felder auseinander-
	 * schieben. Warnungen gehören nicht hierher, die bleiben sichtbar.
	 *
	 * Mit `abschnitt` (Überschrift eines ganzen Abschnitts statt eines Felds)
	 * steht der Text ab 1280 px in der rechten Hilfespalte statt im Inhalt.
	 */
	let { hilfe, abschnitt, children }: { hilfe: string; abschnitt?: string; children: Snippet } = $props();

	let kopf = $state<HTMLElement>();
	$effect(() => {
		const stelle = kopf;
		if (!abschnitt || !stelle) return;
		const eintrag = { titel: abschnitt, text: hilfe, stelle };
		const abmelden = untrack(() => hilfeSpalte.anmelden(eintrag));
		return () => untrack(abmelden);
	});

	let offen = $state(false);
	const id = `feldhilfe-${Math.random().toString(36).slice(2, 8)}`;
</script>

<div class="feldkopf" class:spalte={!!abschnitt} bind:this={kopf}>
	<span class="beschriftung">{@render children()}</span>
	<button
		type="button"
		class="info"
		class:offen
		aria-expanded={offen}
		aria-controls={id}
		aria-label={offen ? t('hilfe.ausblenden') : t('hilfe.einblenden')}
		onclick={() => (offen = !offen)}
	>
		<svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">
			<circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="1.4" />
			<path d="M8 7v4M8 4.6v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
		</svg>
	</button>
</div>
<p class="feldhilfe" class:offen class:spalte={!!abschnitt} {id}>{hilfe}</p>

<style>
	.feldkopf {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		min-height: var(--tap-min);
		margin: calc(-1 * var(--space-2)) 0;
	}

	.beschriftung {
		display: contents;
	}

	.info {
		flex-shrink: 0;
		width: var(--tap-min);
		height: var(--tap-min);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		margin-left: auto;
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

	.feldhilfe {
		display: none;
		margin: var(--space-1) 0 var(--space-2);
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-sm);
		background: color-mix(in srgb, var(--color-accent) 8%, var(--color-surface));
		font-size: 0.82rem;
		font-weight: 400;
		line-height: 1.5;
		color: var(--color-text);
	}

	.feldhilfe.offen {
		display: block;
	}

	@media (min-width: 1280px) {
		.info {
			display: none;
		}

		.feldkopf {
			min-height: 0;
			margin: 0;
		}

		.feldhilfe {
			display: block;
			margin: 0 0 var(--space-2);
			padding: 0;
			background: none;
			color: var(--color-text-muted);
		}

		.feldkopf.spalte {
			margin-bottom: var(--space-2);
		}

		.feldhilfe.spalte {
			display: none;
		}
	}
</style>
