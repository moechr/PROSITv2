<script lang="ts">
	import AppMenuButton from '$lib/components/AppMenuButton.svelte';

	let { children } = $props();
</script>

<AppMenuButton />

<!-- Reserviert Platz für das fest positionierte Menü-Icon oben links
     (AppMenuButton.svelte, hands-on gemeldet 2026-08-24: "das hamburger
     menü springt in den einzelnen ansichten"). Vorher stand hier ein
     eigener, oben RECHTS fixierter Settings-FAB -- jetzt derselbe, gemeinsam
     genutzte Button wie in jeder anderen Ansicht, fest oben links. -->
<div class="page-offset">
	{@render children()}
</div>

<style>
	.page-offset {
		padding-top: var(--chrome-height);
	}
</style>
