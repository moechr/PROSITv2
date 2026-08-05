<script lang="ts">
	import { goto } from '$app/navigation';
	import Button from '$lib/components/Button.svelte';
	import { staff } from '$lib/data/mock';
	import { session } from '$lib/session.svelte';

	type ViewOption = 'bedienung' | 'station' | 'verwaltung';

	let userId = $state(staff[0].id);
	let view = $state<ViewOption>('bedienung');

	const views: { id: ViewOption; label: string; disabled?: boolean }[] = [
		{ id: 'bedienung', label: 'Bedienung' },
		{ id: 'station', label: 'Ausgabestelle' },
		{ id: 'verwaltung', label: 'Verwaltung' }
	];

	function login() {
		const user = staff.find((s) => s.id === userId);
		session.currentUser = user?.name ?? null;

		if (view === 'bedienung') goto('/tables');
		else if (view === 'station') goto('/station');
		else if (view === 'verwaltung') goto('/verwaltung');
	}
</script>

<div class="page">
	<h1>PROSIT</h1>
	<p class="subtitle">Bestellsystem für Vereinsfeste</p>

	<label class="field">
		<span>Personal</span>
		<select bind:value={userId}>
			{#each staff as person (person.id)}
				<option value={person.id}>{person.name}</option>
			{/each}
		</select>
	</label>

	<label class="field">
		<span>Ansicht</span>
		<select bind:value={view}>
			{#each views as v (v.id)}
				<option value={v.id} disabled={v.disabled}>{v.label}</option>
			{/each}
		</select>
	</label>

	<Button onclick={login}>Einloggen</Button>
</div>

<style>
	.page {
		max-width: 24rem;
		margin: 0 auto;
		padding: var(--space-6) var(--space-4);
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	h1 {
		margin: 0;
		font-size: 2rem;
	}

	.subtitle {
		margin: 0;
		color: var(--color-text-muted);
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	select {
		min-height: var(--tap-min);
		font-size: 1.05rem;
		font-weight: 600;
		color: var(--color-text);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
	}
</style>
