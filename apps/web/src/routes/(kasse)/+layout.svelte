<script lang="ts">
	import { onMount } from 'svelte';
	import AppMenuButton from '$lib/components/AppMenuButton.svelte';
	import { initWakeLock } from '$lib/wakeLock';
	import AnsichtSperre from '$lib/components/AnsichtSperre.svelte';

	/**
	 * Eigene Routengruppe für die Direktkasse (Ebene 11, hands-on gemeldet,
	 * 2026-08-09: "die direktkasse sollte ein eigener screen werden ... das
	 * ist dann eher auch nur auf desktops/tablets zu verwenden als an
	 * mobilen endgeräten") -- gleiches Muster wie (station): kein Bottom-Nav
	 * wie in (bedienung) ("Tische"/"Meine Bestellungen" ergäben an einem
	 * Kassenplatz keinen Sinn), stattdessen dasselbe gemeinsame Menü-Icon
	 * wie überall sonst (AppMenuButton.svelte, fest oben links, hands-on
	 * gemeldet 2026-08-24 -- vorher ein eigener, oben RECHTS fixierter
	 * Settings-FAB).
	 *
	 * Wake-Lock bleibt (ein Kassenbildschirm soll nicht einschlafen), aber
	 * KEIN outbox.init() -- die Kasse bucht bewusst nicht über die Outbox
	 * (siehe Kommentar in kasse/+page.svelte), hat also nie etwas davon
	 * gebraucht.
	 */
	let { children } = $props();

	onMount(() => initWakeLock());
</script>

<AppMenuButton />

<!-- Kritischer Bereich: hier wird Geld angefasst (Migration 0031, hands-on
     gewünscht 2026-08-16: "Kritische bereiche bedürfen einer pin"). Die
     Sperre prüft erst die Berechtigung, dann -- falls hinterlegt -- den PIN. -->
<div class="page-offset">
	<AnsichtSperre view="kasse" titel="POS-Kasse">
		{@render children()}
	</AnsichtSperre>
</div>

<style>
	/* Reserviert Platz für das fest positionierte Menü-Icon oben links. */
	.page-offset {
		padding-top: var(--chrome-height);
	}
</style>
