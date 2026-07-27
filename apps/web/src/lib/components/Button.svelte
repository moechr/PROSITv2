<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		variant = 'primary',
		disabled = false,
		type = 'button',
		onclick,
		children
	}: {
		variant?: 'primary' | 'secondary';
		disabled?: boolean;
		type?: 'button' | 'submit';
		onclick?: (event: MouseEvent) => void;
		children: Snippet;
	} = $props();
</script>

<button class="btn {variant}" {type} {disabled} {onclick}>
	{@render children()}
</button>

<style>
	.btn {
		min-height: var(--tap-min);
		padding: var(--space-3) var(--space-5);
		border-radius: var(--radius);
		border: 1px solid transparent;
		font-size: 1.05rem;
		font-weight: 600;
		cursor: pointer;
		width: 100%;
	}

	.btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.btn.primary {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.btn.secondary {
		background: var(--color-surface);
		color: var(--color-text);
		border-color: var(--color-border);
	}

	.btn:focus-visible {
		outline: 3px solid var(--color-accent);
		outline-offset: 2px;
	}
</style>
