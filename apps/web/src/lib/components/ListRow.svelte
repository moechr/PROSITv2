<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		title,
		subtitle,
		onclick,
		trailing
	}: {
		title: string;
		subtitle?: string;
		onclick?: (event: MouseEvent) => void;
		trailing?: Snippet;
	} = $props();
</script>

<svelte:element
	this={onclick ? 'button' : 'div'}
	class="row"
	type={onclick ? 'button' : undefined}
	role={onclick ? 'button' : undefined}
	tabindex={onclick ? 0 : undefined}
	{onclick}
>
	<span class="text">
		<span class="title">{title}</span>
		{#if subtitle}
			<span class="subtitle">{subtitle}</span>
		{/if}
	</span>
	{#if trailing}
		<span class="trailing">{@render trailing()}</span>
	{/if}
</svelte:element>

<style>
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		width: 100%;
		min-height: var(--tap-min);
		padding: var(--space-3) var(--space-4);
		background: var(--color-surface);
		border: none;
		border-bottom: 1px solid var(--color-border);
		text-align: left;
		font: inherit;
		color: inherit;
		cursor: pointer;
	}

	div.row {
		cursor: default;
	}

	.row:focus-visible {
		outline: 3px solid var(--color-accent);
		outline-offset: -3px;
	}

	.text {
		display: flex;
		flex-direction: column;
		gap: 0.15em;
		min-width: 0;
	}

	.title {
		font-size: 1.05rem;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.subtitle {
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.trailing {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
</style>
