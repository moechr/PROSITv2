<script lang="ts">
	import { onMount } from 'svelte';
	import { preloadCode } from '$app/navigation';
	import '$lib/styles/tokens.css';
	import { catalog } from '$lib/catalog.svelte';

	let { children } = $props();

	// App-weit statt nur in (bedienung): die Login-Ansicht braucht die
	// Stationsliste bereits fürs Springen zu /station/:id.
	onMount(() => {
		catalog.init();

		// SvelteKit lädt den JS-Code jeder Route erst beim ersten Aufruf nach
		// (im Dev-Server sichtbar, aber ohne Service-Worker-Precache genauso im
		// Produktionsbuild) — bricht das WLAN, bevor eine Route in dieser
		// Sitzung je besucht wurde, schlägt die Navigation dorthin mit einem
		// harten "500 Internal Error" fehl, obwohl Outbox und Katalog-Cache die
		// App sonst offlinefähig machen. Alle Routen direkt beim Start
		// vorladen schließt genau diese Lücke, unabhängig davon, welche Rolle
		// zuerst dran ist oder welchen Tisch die Bedienung zuerst öffnet — die
		// Platzhalter-IDs lösen nur den Routen-Code auf, laden keine echten
		// Daten. Kein vollständiger Ersatz für einen Service-Worker-Precache
		// (der braucht HTTPS, Ebene 9, noch nicht umgesetzt), aber deckt den
		// weit häufigeren Fall "WLAN bricht mitten in einer laufenden
		// Sitzung weg" zuverlässig ab.
		for (const path of ['/tables', '/tables/preload', '/my-orders', '/station', '/station/preload']) {
			preloadCode(path).catch(() => {});
		}
	});
</script>

{@render children()}
