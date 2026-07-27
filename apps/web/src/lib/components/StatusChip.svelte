<script lang="ts" module>
	export type ChipVariant = 'ok' | 'warn' | 'crit';
</script>

<script lang="ts">
	let { variant, label }: { variant: ChipVariant; label: string } = $props();
</script>

<span class="chip {variant}">{label}</span>

<style>
	.chip {
		display: inline-block;
		font-size: 0.82rem;
		font-weight: 600;
		padding: 0.25em 0.7em;
		border-radius: 999px;
		white-space: nowrap;
	}

	.ok {
		background: var(--color-ok-bg);
		color: var(--color-ok);
	}

	.warn {
		background: var(--color-warn-bg);
		color: var(--color-warn);
	}

	.crit {
		background: var(--color-crit-bg);
		color: var(--color-crit);
	}
</style>
