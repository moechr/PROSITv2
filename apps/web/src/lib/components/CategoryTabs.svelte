<script lang="ts">
	let {
		tabs,
		activeId,
		onSelect
	}: {
		tabs: { id: string; label: string }[];
		activeId: string;
		onSelect: (id: string) => void;
	} = $props();
</script>

<div class="tabs" role="tablist">
	{#each tabs as tab (tab.id)}
		<button
			class="tab"
			class:active={tab.id === activeId}
			role="tab"
			aria-selected={tab.id === activeId}
			onclick={() => onSelect(tab.id)}
		>
			{tab.label}
		</button>
	{/each}
</div>

<style>
	.tabs {
		display: flex;
		overflow-x: auto;
		border-bottom: 1px solid var(--color-border);
		background: var(--color-surface);
	}

	.tab {
		flex: 0 0 auto;
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border: none;
		background: transparent;
		font-size: 1rem;
		font-weight: 600;
		color: var(--color-text-muted);
		border-bottom: 3px solid transparent;
		cursor: pointer;
	}

	.tab.active {
		color: var(--color-accent);
		border-bottom-color: var(--color-accent);
	}

	.tab:focus-visible {
		outline: 3px solid var(--color-accent);
		outline-offset: -3px;
	}
</style>
