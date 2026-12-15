<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { fetchProductsAdmin, updateProduct, type AdminProduct } from '$lib/admin/api';
	import Loading from '$lib/components/Loading.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';

	/**
	 * Produkt-zu-Station-Zuordnung als eigene Seite (hands-on gemeldet,
	 * 2026-08-08: "nett wäre auch noch eine Produkt-zu-Stationszuordnungs-
	 * Seite/Menü ... durch Mehrfachselektion und rüber schieben/klicken") --
	 * bewusst Mehrfachauswahl + Ziel-Station wählen statt echtem Drag&Drop
	 * (vom Nutzer selbst als Alternative genannt): auf einem Touchscreen
	 * zuverlässiger zu treffen als kleine Drag-Ziele, und ohne zusätzliche
	 * Bibliothek umsetzbar. Nur tatsächlich bestellbare Produkte (kein
	 * `isPseudo`) -- eine reine Zutat geht nie selbst an eine Station.
	 */
	let products = $state<AdminProduct[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);

	async function load() {
		try {
			products = (await fetchProductsAdmin()).filter((p) => !p.isPseudo);
			error = null;
		} catch (err) {
			error = friendlyError(err, t('speisekarte.ladenFehler'));
		} finally {
			loading = false;
		}
	}
	load();

	interface Group {
		stationId: string | null;
		items: AdminProduct[];
	}
	let groups = $derived.by((): Group[] => {
		const byStation = new Map<string | null, AdminProduct[]>();
		for (const p of products) {
			const list = byStation.get(p.stationId);
			if (list) list.push(p);
			else byStation.set(p.stationId, [p]);
		}
		const ordered: Group[] = [];
		for (const s of catalog.stations) {
			const items = byStation.get(s.id);
			if (items) ordered.push({ stationId: s.id, items });
		}
		const unassigned = byStation.get(null);
		if (unassigned) ordered.push({ stationId: null, items: unassigned });
		return ordered;
	});

	let selected = $state(new Set<string>());
	function toggle(id: string) {
		const next = new Set(selected);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		selected = next;
	}

	function groupFullySelected(group: Group): boolean {
		return group.items.every((p) => selected.has(p.id));
	}

	function toggleGroup(group: Group) {
		const next = new Set(selected);
		const allSelected = groupFullySelected(group);
		for (const p of group.items) {
			if (allSelected) next.delete(p.id);
			else next.add(p.id);
		}
		selected = next;
	}

	let targetStation = $state('');
	let assigning = $state(false);

	async function assignSelected() {
		if (selected.size === 0) return;
		assigning = true;
		error = null;
		try {
			await Promise.all(
				[...selected].map((id) => {
					const p = products.find((x) => x.id === id);
					if (!p) return Promise.resolve();
					const { id: _id, ...rest } = p;
					return updateProduct(id, { ...rest, stationId: targetStation || null });
				})
			);
			selected = new Set();
			await load();
		} catch (err) {
			error = friendlyError(err, t('drucker.zuordnungFehler'));
		} finally {
			assigning = false;
		}
	}
</script>

<svelte:head>
	<title>{t('zuordnung.seitentitel')}</title>
</svelte:head>

<section>
	<h2>{t('zuordnung.titel')}</h2>
	<p class="hint">{t('zuordnung.hinweis')}</p>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	<div class="toolbar">
		<span class="count">{t('zuordnung.ausgewaehlt', { anzahl: selected.size })}</span>
		<select bind:value={targetStation}>
			<option value="">{t('zuordnung.keineStation')}</option>
			{#each catalog.stations as s (s.id)}
				<option value={s.id}>{s.name}</option>
			{/each}
		</select>
		<button disabled={selected.size === 0 || assigning} onclick={assignSelected}>
			{assigning ? t('zuordnung.weistZu') : t('zuordnung.zuweisen')}
		</button>
	</div>

	{#if loading}
		<Loading />
	{:else if products.length === 0}
		<p class="muted">{t('zuordnung.keineProdukte')}</p>
	{:else}
		{#each groups as group (group.stationId ?? 'none')}
			<div class="station-card">
				<label class="station-head">
					<input type="checkbox" checked={groupFullySelected(group)} onchange={() => toggleGroup(group)} />
					<span>{catalog.stationLabel(group.stationId)}</span>
					<span class="group-count">{group.items.length}</span>
				</label>
				<ul class="product-list">
					{#each group.items as product (product.id)}
						<li>
							<label class="product-row">
								<input type="checkbox" checked={selected.has(product.id)} onchange={() => toggle(product.id)} />
								<span class="name">{product.name}</span>
							</label>
						</li>
					{/each}
				</ul>
			</div>
		{/each}
	{/if}
</section>

<style>
	h2 {
		font-size: 1.05rem;
		margin: 0 0 var(--space-2);
	}

	.hint {
		margin: 0 0 var(--space-3);
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.muted {
		color: var(--color-text-muted);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.toolbar {
		position: sticky;
		top: 0;
		z-index: 1;
		display: flex;
		align-items: center;
		flex-wrap: wrap; /* 390 px: "Keine Ausgabestelle" ist länger als das alte "Keine Station" */
		gap: var(--space-2);
		margin-bottom: var(--space-4);
		padding: var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.count {
		flex-shrink: 0;
		font-weight: 600;
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.toolbar select {
		flex: 1;
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.toolbar button {
		flex-shrink: 0;
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}

	.toolbar button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.station-card {
		margin-bottom: var(--space-4);
	}

	.station-head {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-bottom: var(--space-2);
		font-weight: 700;
		font-size: 0.9rem;
		cursor: pointer;
	}

	.station-head input {
		flex-shrink: 0;
		width: 1.2em;
		height: 1.2em;
		accent-color: var(--color-accent);
	}

	.group-count {
		font-weight: 500;
		color: var(--color-text-muted);
	}

	.product-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.product-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		cursor: pointer;
	}

	.product-row input {
		flex-shrink: 0;
		width: 1.2em;
		height: 1.2em;
		accent-color: var(--color-accent);
	}

	.name {
		flex: 1;
	}
</style>
