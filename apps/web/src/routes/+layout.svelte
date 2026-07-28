<script lang="ts">
	import { onMount } from 'svelte';
	import '$lib/styles/tokens.css';
	import { catalog } from '$lib/catalog.svelte';

	let { children } = $props();

	// App-weit statt nur in (bedienung): die Login-Ansicht braucht die
	// Stationsliste bereits fürs Springen zu /station/:id.
	onMount(() => {
		catalog.init();
	});
</script>

{@render children()}
