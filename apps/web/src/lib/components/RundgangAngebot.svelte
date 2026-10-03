<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { rundgang } from '$lib/rundgang/rundgang.svelte';

	/**
	 * Das einmalige Angebot über der Tischliste (hands-on gewünscht,
	 * 2026-10-02: "für die bedienungen möchte ich ... die option einer
	 * geführten rundtour ZEIGEN").
	 *
	 * Warum nicht nur der Menüeintrag: Wer PROSIT zum ersten Mal in der Hand
	 * hält, sucht nicht im Hamburger-Menü nach einer Einführung -- er weiß ja
	 * nicht, dass es eine gibt. Ein Lernweg, den man nur findet, wenn man ihn
	 * schon kennt, ist keiner. Deshalb steht er einmal sichtbar im Weg und
	 * danach nie wieder (`angebotGezeigt`, pro Gerät gemerkt); über das Menü
	 * bleibt er dauerhaft erreichbar.
	 *
	 * Bewusst im scrollenden Bereich und nicht im festen Kopf: Er darf einmal
	 * auffallen, aber keinen Platz dauerhaft belegen -- der feste Kopf der
	 * Tischliste ist auf einem Telefon ohnehin schon knapp.
	 */
	let sichtbar = $derived(catalog.eventSettings.rundgangEnabled && !rundgang.angebotGezeigt && !rundgang.aktiv);
</script>

{#if sichtbar}
	<div class="angebot">
		<div class="text">
			<strong>{t('rundgang.angebot.titel')}</strong>
			<span>{t('rundgang.angebot.text')}</span>
		</div>
		<div class="knoepfe">
			<button class="start" onclick={() => rundgang.starten()}>{t('rundgang.starten')}</button>
			<button class="spaeter" onclick={() => rundgang.angebotAbhaken()}>{t('rundgang.angebot.spaeter')}</button>
		</div>
	</div>
{/if}

<style>
	.angebot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
		margin: var(--space-2) var(--space-3) var(--space-3);
		padding: var(--space-3);
		border-radius: var(--radius);
		/* Angefärbt statt wie eine normale Karte: Das hier ist ein Angebot,
		   keine Tischzeile -- es soll sich von der Liste darunter absetzen,
		   ohne wie eine Warnung auszusehen (dafür sind in dieser App die
		   Warn-/Krit-Farben reserviert). */
		border: 1px solid var(--color-accent);
		background: var(--color-accent-soft);
	}

	.text {
		flex: 1;
		min-width: 12rem;
		display: flex;
		flex-direction: column;
		gap: 0.15em;
		font-size: 0.88rem;
	}

	.text span {
		color: var(--color-text-muted);
	}

	.knoepfe {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.knoepfe button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius-sm);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.start {
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.spaeter {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
	}
</style>
