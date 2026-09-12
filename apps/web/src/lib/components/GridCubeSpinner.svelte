<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	/**
	 * sk-grid-cube (hands-on gewünscht, 2026-08-25: "wenn gewartet werden muss
	 * und ein lädt angezeigt wird, soll noch ein kleiner animierter spinner
	 * dazu, ggfs den sk-grid-cube hiervon https://github.com/tobiasahlin/
	 * SpinKit") -- als eigene, abhängigkeitsfreie Komponente nachgebaut statt
	 * das npm-Paket zu ziehen: neun `div`s + ein Keyframe sind das ganze
	 * SpinKit-Original, für so wenig CSS keine eigene Abhängigkeit (gleiche
	 * Linie wie z. B. auth/pin.ts serverseitig).
	 *
	 * Eigener Name statt `Spinner.svelte` -- die gab es schon (unbestimmter
	 * Ring-Lader für einzelne, spürbar länger laufende Aktionen, z. B.
	 * PaymentDialog/StationSummary, hands-on gemeldet 2026-08-09). Dieser
	 * Spinner hier ist für einen anderen, textbegleiteten Fall gedacht --
	 * größere Ladezustände wie eine ganze Seite/Liste, die noch lädt (siehe
	 * Loading.svelte) -- zwei unterschiedliche Bauteile, zwei Namen.
	 *
	 * `size` in `em` (Default), damit der Spinner sich automatisch der
	 * Schriftgröße anpasst, in der er auftaucht -- Fließtext ("Lädt…"),
	 * Button oder Überschrift, ohne an jeder Einsatzstelle eine eigene Größe
	 * angeben zu müssen. `currentColor` übernimmt entsprechend die jeweils
	 * umgebende Textfarbe statt eine eigene mitzubringen.
	 *
	 * `prefers-reduced-motion` ist bereits app-weit in tokens.css abgedeckt
	 * (`* { animation: none !important }`) -- dort bleibt der Spinner dann
	 * einfach als neun statische Quadrate stehen, immer noch als Lade-Symbol
	 * erkennbar.
	 */
	let { size = '1.1em' }: { size?: string } = $props();
</script>

<span class="sk-grid" style:width={size} style:height={size} role="status" aria-label={t('allgemein.laedtAria')}>
	<span class="sk-grid-cube"></span>
	<span class="sk-grid-cube"></span>
	<span class="sk-grid-cube"></span>
	<span class="sk-grid-cube"></span>
	<span class="sk-grid-cube"></span>
	<span class="sk-grid-cube"></span>
	<span class="sk-grid-cube"></span>
	<span class="sk-grid-cube"></span>
	<span class="sk-grid-cube"></span>
</span>

<style>
	.sk-grid {
		display: inline-flex;
		flex-wrap: wrap;
		flex-shrink: 0;
		vertical-align: -0.15em;
	}

	.sk-grid-cube {
		width: 33%;
		height: 33%;
		background-color: currentColor;
		opacity: 0.8;
		animation: sk-grid-cube-animation 1.3s infinite ease-in-out;
	}

	/* Versatz je Kachel, identisch zum SpinKit-Original -- ergibt die
	   diagonal durchlaufende Welle statt eines gleichzeitigen Pulsierens. */
	.sk-grid-cube:nth-child(1) {
		animation-delay: 0.2s;
	}
	.sk-grid-cube:nth-child(2) {
		animation-delay: 0.3s;
	}
	.sk-grid-cube:nth-child(3) {
		animation-delay: 0.4s;
	}
	.sk-grid-cube:nth-child(4) {
		animation-delay: 0.1s;
	}
	.sk-grid-cube:nth-child(5) {
		animation-delay: 0.2s;
	}
	.sk-grid-cube:nth-child(6) {
		animation-delay: 0.3s;
	}
	.sk-grid-cube:nth-child(7) {
		animation-delay: 0s;
	}
	.sk-grid-cube:nth-child(8) {
		animation-delay: 0.1s;
	}
	.sk-grid-cube:nth-child(9) {
		animation-delay: 0.2s;
	}

	@keyframes sk-grid-cube-animation {
		0%,
		70%,
		100% {
			transform: scale3d(1, 1, 1);
		}
		35% {
			transform: scale3d(0, 0, 1);
		}
	}
</style>
