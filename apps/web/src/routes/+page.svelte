<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import Button from '$lib/components/Button.svelte';
	import { fetchStaff, type AdminStaff } from '$lib/admin/api';
	import { friendlyError } from '$lib/friendlyError';
	import { session } from '$lib/session.svelte';

	/**
	 * Personalauswahl jetzt an die echte `staff`-Tabelle angebunden statt der
	 * bisherigen festen Fixture-Liste (Ebene 11, hands-on gemeldet,
	 * 2026-08-08: "dann noch die personalauswahl/login anpassen") -- die
	 * Personal-Verwaltung pflegte diese Tabelle schon länger korrekt vor
	 * (siehe verwaltung/personal/+page.svelte), nur der Login-Dropdown selbst
	 * zog bisher weiterhin aus $lib/data/mock.ts, die jetzt entfällt.
	 *
	 * Weiterhin KEIN echtes Login/keine PIN-Prüfung (Projekt-Entscheidung
	 * "kein Kassen-Login", siehe docs/architecture.md) -- `role` liefert nur
	 * einen sinnvollen Default für "Ansicht" (nicht: eine Einschränkung, ein
	 * Kellner kann sich weiterhin bewusst auch als Ausgabestelle/Verwaltung
	 * einloggen, z. B. um kurz auszuhelfen). Ist noch gar kein Personal
	 * angelegt (frische Installation, Verwaltung → Personal noch leer),
	 * fällt die Auswahl auf ein einfaches Freitext-Namensfeld zurück --
	 * `session.currentUser`/`orders.waiter_name` sind ohnehin nur Freitext,
	 * kein Login blockiert also den Betrieb, bis jemand Personal anlegt.
	 */
	type ViewOption = 'bedienung' | 'station' | 'verwaltung';

	const roleToView: Record<AdminStaff['role'], ViewOption> = {
		kellner: 'bedienung',
		station: 'station',
		admin: 'verwaltung'
	};

	const views: { id: ViewOption; label: string }[] = [
		{ id: 'bedienung', label: 'Bedienung' },
		{ id: 'station', label: 'Ausgabestelle' },
		{ id: 'verwaltung', label: 'Verwaltung' }
	];

	let staff = $state<AdminStaff[]>([]);
	let loading = $state(true);
	let loadError = $state<string | null>(null);
	let userId = $state('');
	let manualName = $state('');
	let view = $state<ViewOption>('bedienung');

	onMount(async () => {
		try {
			staff = await fetchStaff();
			if (staff.length > 0) {
				userId = staff[0].id;
				view = roleToView[staff[0].role];
			}
		} catch (err) {
			loadError = friendlyError(err, 'Personal konnte nicht geladen werden');
		} finally {
			loading = false;
		}
	});

	function selectPerson(id: string) {
		userId = id;
		const person = staff.find((s) => s.id === id);
		if (person) view = roleToView[person.role];
	}

	function login() {
		const name = staff.length > 0 ? (staff.find((s) => s.id === userId)?.name ?? null) : manualName.trim() || null;
		session.currentUser = name;

		if (view === 'bedienung') goto('/tables');
		else if (view === 'station') goto('/station');
		else if (view === 'verwaltung') goto('/verwaltung');
	}

	let canLogin = $derived(staff.length > 0 ? userId !== '' : manualName.trim() !== '');
</script>

<div class="page">
	<h1>PROSIT</h1>
	<p class="subtitle">Bestellsystem für Vereinsfeste</p>

	{#if loadError}
		<p class="error">{loadError}</p>
	{/if}

	<label class="field">
		<span>Personal</span>
		{#if loading}
			<p class="muted">Lädt…</p>
		{:else if staff.length > 0}
			<select value={userId} onchange={(e) => selectPerson(e.currentTarget.value)}>
				{#each staff as person (person.id)}
					<option value={person.id}>{person.name}</option>
				{/each}
			</select>
		{:else}
			<input type="text" placeholder="Name eingeben" bind:value={manualName} />
			<p class="hint">Noch kein Personal angelegt -- Name frei eingeben, oder in der Verwaltung → Personal fest anlegen.</p>
		{/if}
	</label>

	<label class="field">
		<span>Ansicht</span>
		<select bind:value={view}>
			{#each views as v (v.id)}
				<option value={v.id}>{v.label}</option>
			{/each}
		</select>
	</label>

	<Button onclick={login} disabled={!canLogin}>Einloggen</Button>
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

	.error {
		color: var(--color-crit);
		font-weight: 600;
		margin: 0;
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

	.muted {
		margin: 0;
		text-transform: none;
		letter-spacing: normal;
		font-weight: 400;
	}

	.hint {
		margin: 0;
		text-transform: none;
		letter-spacing: normal;
		font-weight: 400;
		font-size: 0.8rem;
	}

	select,
	input[type='text'] {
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
