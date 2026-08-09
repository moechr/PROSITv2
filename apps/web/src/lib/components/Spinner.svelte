<script lang="ts">
	/**
	 * Kleiner, unbestimmter Lade-Indikator -- KEIN Fortschrittsbalken: ein
	 * einzelner Request/Antwort-Zyklus hat keinen bekannten Prozent-
	 * Fortschritt, ein Balken wäre hier irreführend (suggeriert eine bekannte
	 * Dauer, die es nicht gibt). Gedacht für Aktionen, die spürbar länger als
	 * gewohnt dauern (siehe `$lib/fetchWithTimeout.ts`), zusammen mit einem
	 * eskalierenden Statustext -- hands-on gemeldet, 2026-08-09: "kann der
	 * user mit einer progress/status bar etc. bei hängenden verbindungen
	 * bespaßt werden?".
	 */
	let { size = 16 }: { size?: number } = $props();
</script>

<span class="spinner" style="--size: {size}px" aria-hidden="true"></span>

<style>
	.spinner {
		display: inline-block;
		width: var(--size);
		height: var(--size);
		border: 2px solid currentColor;
		border-top-color: transparent;
		border-radius: 50%;
		opacity: 0.7;
		animation: spin 0.7s linear infinite;
		vertical-align: -0.2em;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
