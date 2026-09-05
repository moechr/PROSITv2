<script lang="ts">
	import { haStatus } from '$lib/haStatus.svelte';

	/**
	 * Der Hinweis auf einen Verbund ohne Reserve (Ebene 10) -- getrennt vom
	 * Verbindungs-Streifen, weil er etwas grundsätzlich anderes meint:
	 * ConnectionBanner sagt "DIESES Gerät erreicht den Server gerade nicht"
	 * (geht von selbst wieder weg), dieser hier sagt "der Verbund läuft ohne
	 * Netz" (geht NICHT von selbst weg, jemand muss ran).
	 *
	 * Absichtlich nicht wegklickbar und ohne Zeitablauf: Der Zustand besteht
	 * fort, bis der Standby wieder aufgebaut ist. Ein Hinweis, den man
	 * wegwischen kann, wäre am Festabend nach zehn Minuten weggewischt und
	 * damit wertlos -- und genau dieser Zustand blieb am 2026-09-05
	 * stundenlang unbemerkt.
	 *
	 * Für ALLE Ansichten, nicht nur die Verwaltung: Wer es sieht, muss den
	 * Admin nicht selbst ersetzen können -- er muss ihn nur holen. Deshalb
	 * steht in jedem Text ausdrücklich, was weiterläuft, damit niemand aus
	 * Vorsicht den Betrieb anhält, der gar nicht angehalten werden muss.
	 */
	let lage = $derived(haStatus.lage);
</script>

{#if lage === 'schreibgeschuetzt'}
	<div class="ha-banner kritisch" role="alert">
		⚠ Dieser Server kann gerade nichts speichern — <strong>bitte sofort den Admin holen.</strong>
		Bestellungen bleiben so lange auf dem Gerät gespeichert.
	</div>
{:else if lage === 'ohne_reserve'}
	<div class="ha-banner notbetrieb" role="alert">
		⚠ Notbetrieb: Der Ersatzserver fehlt — <strong>bitte den Admin holen.</strong>
		Bestellen, Kassieren und Drucken laufen ganz normal weiter.
	</div>
{/if}

<style>
	/* Bewusst kräftiger als der Verbindungs-Streifen: Der ist im Zelt der
	   Normalfall und darf dezent sein, dieser hier ist die Ausnahme und soll
	   auffallen. Zwei Zeilen Text sind dafür in Kauf genommen -- die Kurzform
	   allein ("Notbetrieb") würde die Frage "muss ich jetzt aufhören?" offen
	   lassen, und genau die kostet am Ausschank Zeit. */
	.ha-banner {
		text-align: center;
		font-weight: 600;
		font-size: 0.85rem;
		line-height: 1.35;
		padding: var(--space-2) var(--space-3);
	}

	/* Farbe trägt hier Bedeutung, deshalb steht die Lage zusätzlich als Wort
	   im Text -- im Zelt bei Sonne ist die Farbe allein nicht verlässlich
	   (gleiche Überlegung wie in ConnectionBanner.svelte). */
	.ha-banner.notbetrieb {
		background: var(--color-warn-bg);
		color: var(--color-warn);
		border-bottom: 2px solid var(--color-warn);
	}

	.ha-banner.kritisch {
		background: var(--color-crit-bg);
		color: var(--color-crit);
		border-bottom: 2px solid var(--color-crit);
	}
</style>
