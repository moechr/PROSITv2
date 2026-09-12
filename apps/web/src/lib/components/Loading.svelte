<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import GridCubeSpinner from './GridCubeSpinner.svelte';

	/**
	 * Bündelt das app-weit wiederkehrende `<p class="muted">Lädt…</p>` mit dem
	 * neuen Spinner (hands-on gewünscht, 2026-08-25) -- eine Stelle statt der
	 * bisher gut ein Dutzend fast identischer Kopien über Bedienung/Station/
	 * Verwaltung verteilt. Text bewusst überschreibbar (`label`): ein, zwei
	 * Stellen zeigen statt "Lädt…" einen spezifischeren Text im selben Muster.
	 */
	/**
	 * `inset` rückt den Ladehinweis seitlich ein wie eine normale Listenzeile
	 * (hands-on gemeldet mit Screenshot, 2026-08-27: "der spinner ist immer
	 * sehr weit links am Rand").
	 *
	 * Grund für einen Schalter statt eines pauschalen Paddings: Diese
	 * Komponente steht an zwölf Stellen in zwei UNTERSCHIEDLICHEN Umgebungen.
	 * In den Listen (Tischliste, Ausgabestellen-Auswahl) hat der `.list`-
	 * Container selbst kein seitliches Padding -- jede Zeile bringt ihres
	 * mit, `.empty` daneben z. B. `var(--space-4)`. Ohne eigenes Padding klebt
	 * der Ladehinweis dort als einziges Element am Bildschirmrand, während
	 * alles um ihn herum eingerückt ist. In der Verwaltung ist es genau
	 * umgekehrt: Dort liegt schon das Layout (`(verwaltung)/+layout.svelte`,
	 * `.content`) auf `var(--space-4)`, ein zusätzliches Padding hier würde
	 * doppelt einrücken. Auf der Anmeldeseite sitzt der Hinweis in einem
	 * eigenen Formularfeld und braucht ebenfalls keines.
	 *
	 * Deshalb bewusst opt-in an den beiden Listen-Aufrufstellen, statt eine
	 * der beiden Umgebungen falsch aussehen zu lassen.
	 */
	// Ohne eigene Beschriftung "Lädt…" in der gültigen Sprache -- als
	// Ausdruck im Markup statt als Vorgabewert, damit ein Sprachwechsel auch
	// eine gerade sichtbare Anzeige erreicht.
	let { label, inset = false }: { label?: string; inset?: boolean } = $props();
</script>

<p class="loading" class:inset>
	<GridCubeSpinner />
	{label ?? t('allgemein.laedt')}
</p>

<style>
	.loading {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-4) 0;
		color: var(--color-text-muted);
	}

	.inset {
		padding-inline: var(--space-4);
	}
</style>
