<script lang="ts">
	import GridCubeSpinner from './GridCubeSpinner.svelte';

	/**
	 * Bündelt das app-weit wiederkehrende `<p class="muted">Lädt…</p>` mit dem
	 * neuen Spinner (hands-on gewünscht, 2026-08-25) -- eine Stelle statt der
	 * bisher gut ein Dutzend fast identischer Kopien über Bedienung/Station/
	 * Verwaltung verteilt. Text bewusst überschreibbar (`label`): ein, zwei
	 * Stellen zeigen statt "Lädt…" einen spezifischeren Text im selben Muster.
	 */
	let { label = 'Lädt…' }: { label?: string } = $props();
</script>

<p class="loading">
	<GridCubeSpinner />
	{label}
</p>

<style>
	.loading {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-4) 0;
		color: var(--color-text-muted);
	}
</style>
