<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import type { ZiehListe } from '$lib/ziehListe.svelte';

	/** Griff zum Umsortieren einer Zeile, siehe ziehListe.svelte.ts. */
	let { liste, id, ids, name }: { liste: ZiehListe; id: string; ids: string[]; name: string } = $props();
</script>

<button
	type="button"
	class="anfasser"
	class:zieht={liste.aktiv === id}
	title={t('speisekarte.ziehenTitel')}
	aria-label={t('speisekarte.ziehen', { name })}
	onpointerdown={(e) => liste.start(e, id)}
	onkeydown={(e) => liste.taste(e, id, ids)}
>
	<svg width="14" height="20" viewBox="0 0 14 20" fill="currentColor" aria-hidden="true">
		<circle cx="4" cy="4" r="1.7" /><circle cx="10" cy="4" r="1.7" />
		<circle cx="4" cy="10" r="1.7" /><circle cx="10" cy="10" r="1.7" />
		<circle cx="4" cy="16" r="1.7" /><circle cx="10" cy="16" r="1.7" />
	</svg>
</button>

<style>
	.anfasser {
		flex-shrink: 0;
		align-self: stretch;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 2.25rem;
		min-height: var(--tap-min);
		padding: 0;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-muted);
		cursor: grab;
		/* Nur hier: Der Finger zieht die Zeile, statt die Seite zu scrollen. */
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
	}

	.anfasser.zieht {
		cursor: grabbing;
		color: var(--color-accent);
	}

	@media (hover: hover) {
		.anfasser:hover {
			color: var(--color-accent);
		}
	}
</style>
