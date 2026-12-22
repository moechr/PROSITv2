<script lang="ts" generics="T extends { productId: string }">
	import type { Snippet } from 'svelte';
	import { t } from '$lib/i18n/index.svelte';
	import type { BerichtGruppe } from '$lib/berichtGruppen';

	/** Auswertungstabelle in auf-/zuklappbaren Bereichen mit Zwischenstand je Bereich. */
	let {
		gruppen,
		spalten,
		stand,
		zeile
	}: {
		gruppen: BerichtGruppe<T>[];
		/** Spaltenköpfe, der letzte steht rechtsbündig. */
		spalten: string[];
		stand: (zeilen: T[]) => string;
		/** Die `<td>` einer Zeile. */
		zeile: Snippet<[T]>;
	} = $props();

	let zu = $state<Record<string, boolean>>({});
	let alleZu = $derived(gruppen.every((g) => zu[g.name]));

	function alle() {
		const neu = !alleZu;
		zu = Object.fromEntries(gruppen.map((g) => [g.name, neu]));
	}
</script>

{#if gruppen.length > 1}
	<button type="button" class="alle" onclick={alle}>{alleZu ? t('auswertung.alleAuf') : t('auswertung.alleZu')}</button>
{/if}
{#each gruppen as g (g.name)}
	<div class="gruppe">
		<button type="button" class="gruppen-kopf" aria-expanded={!zu[g.name]} onclick={() => (zu[g.name] = !zu[g.name])}>
			<span class="pfeil" class:auf={!zu[g.name]} aria-hidden="true">›</span>
			<span class="gruppen-name">{g.name}</span>
			<span class="stand">{stand(g.zeilen)}</span>
		</button>
		{#if !zu[g.name]}
			<table>
				<thead>
					<tr>
						{#each spalten as spalte, i (i)}<th class:num={i === spalten.length - 1}>{spalte}</th>{/each}
					</tr>
				</thead>
				<tbody>
					{#each g.zeilen as z (z.productId)}<tr>{@render zeile(z)}</tr>{/each}
				</tbody>
			</table>
		{/if}
	</div>
{/each}

<style>
	.alle {
		min-height: var(--tap-min);
		padding: 0;
		border: none;
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}

	.gruppe {
		margin-bottom: var(--space-2);
		overflow: hidden;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
	}

	.gruppen-kopf {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		min-height: var(--tap-min);
		padding: var(--space-2) var(--space-3);
		border: none;
		background: color-mix(in srgb, var(--color-accent) 10%, var(--color-surface));
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.pfeil {
		flex-shrink: 0;
		width: 1rem;
		font-size: 1.3rem;
		line-height: 1;
		text-align: center;
		color: var(--color-text-muted);
	}

	.pfeil.auf {
		transform: rotate(90deg);
	}

	.gruppen-name {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
		font-weight: 700;
	}

	.stand {
		font-size: 0.88rem;
		font-weight: 600;
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.88rem;
	}

	/* Feste Spalten, damit die Tabellen untereinander fluchten. */
	th:nth-child(2) {
		width: 32%;
	}

	th:last-child {
		width: 22%;
	}

	th,
	table :global(td) {
		padding: var(--space-2) var(--space-3);
		border-top: 1px solid var(--color-border);
		text-align: left;
		overflow-wrap: anywhere;
	}

	th {
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.03em;
		overflow-wrap: normal;
	}

	th.num,
	table :global(td.num) {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
</style>
