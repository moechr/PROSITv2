<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { onMount } from 'svelte';
	import { initWakeLock } from '$lib/wakeLock';
	import AnsichtSperre from '$lib/components/AnsichtSperre.svelte';

	/**
	 * Eigene Routengruppe für die Direktkasse (Ebene 11, hands-on gemeldet,
	 * 2026-08-09: "die direktkasse sollte ein eigener screen werden ... das
	 * ist dann eher auch nur auf desktops/tablets zu verwenden als an
	 * mobilen endgeräten") -- gleiches Muster wie (station): kein Bottom-Nav
	 * wie in (bedienung) ("Tische"/"Meine Bestellungen" ergäben an einem
	 * Kassenplatz keinen Sinn). Das Menü-Icon (AppMenuButton.svelte) sitzt
	 * seit 2026-08-25 direkt in der eigenen Topbar von `kasse/+page.svelte`
	 * (hands-on gewünscht: "das hamburgermenü kann eigentlich immer in die
	 * topbar - nicht nur in der bestellansicht") -- hier im Layout ist
	 * deshalb nichts mehr dafür nötig.
	 *
	 * Wake-Lock bleibt (ein Kassenbildschirm soll nicht einschlafen), aber
	 * KEIN outbox.init() -- die Kasse bucht bewusst nicht über die Outbox
	 * (siehe Kommentar in kasse/+page.svelte), hat also nie etwas davon
	 * gebraucht.
	 */
	let { children } = $props();

	onMount(() => initWakeLock());
</script>

<!-- Kritischer Bereich: hier wird Geld angefasst (Migration 0031, hands-on
     gewünscht 2026-08-16: "Kritische bereiche bedürfen einer pin"). Die
     Sperre prüft erst die Berechtigung, dann -- falls hinterlegt -- den PIN. -->
<AnsichtSperre view="kasse" titel={t('ansicht.kasse')}>
	{@render children()}
</AnsichtSperre>
