<script lang="ts">
	import type { Snippet } from 'svelte';
	import { t } from '$lib/i18n/index.svelte';

	/**
	 * Erklärtext einer Einstellungs-Karte, nach demselben Muster wie
	 * FeldKopf.svelte: Ab 1280 px immer sichtbar, darunter hinter einem ⓘ
	 * oben rechts in der Karte (docs/konzept-verwaltung-mobil.md, Punkt 3).
	 * Auf dem Handy war „Event“ sonst dreieinhalb Bildschirme lang, obwohl man
	 * dort meist nur einen Haken sucht. Die Karte selbst braucht
	 * `position: relative` und rechts Platz für das ⓘ.
	 */
	let { children }: { children: Snippet } = $props();

	let offen = $state(false);
	const id = `klapphinweis-${Math.random().toString(36).slice(2, 8)}`;
</script>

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
<div class="klapphinweis" class:offen {id}>
	{@render children()}
</div>

<style>
	.info {
		position: absolute;
		top: var(--space-1);
		right: var(--space-1);
		width: var(--tap-min);
		height: var(--tap-min);
		display: inline-flex;
		align-items: center;
		justify-content: center;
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

	.klapphinweis {
		display: none;
		flex-direction: column;
		gap: var(--space-1);
	}

	.klapphinweis.offen {
		display: flex;
	}

	@media (min-width: 1280px) {
		.info {
			display: none;
		}

		.klapphinweis {
			display: flex;
		}
	}
</style>
