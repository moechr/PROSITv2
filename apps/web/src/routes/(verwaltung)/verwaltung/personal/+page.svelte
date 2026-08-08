<script lang="ts">
	import { friendlyError } from '$lib/friendlyError';
	import { createStaff, deleteStaff, fetchStaff, updateStaff, type AdminStaff } from '$lib/admin/api';

	/**
	 * Personal-Verwaltung (Ebene 11) -- entspricht OrderSprinters "Benutzer"
	 * und Bassists `users`. Verwaltet die `staff`-Tabelle (Name/Rolle/PIN),
	 * KEIN Passwort-Hashing (Projekt-Entscheidung "kein Kassen-Login", siehe
	 * docs/architecture.md). Die eigentliche Personalauswahl beim Einloggen
	 * nutzt bisher weiterhin die lokale Fixture-Liste ($lib/data/mock.ts,
	 * orders.waiter_name ist Freitext) -- diese Seite pflegt die Stammdaten
	 * schon serverseitig korrekt vor, die Umstellung des Login-Dropdowns auf
	 * echte Personal-Daten ist laut Plan bewusst ein separater Folgeschritt.
	 */
	const roleLabels: Record<AdminStaff['role'], string> = {
		kellner: 'Bedienung',
		station: 'Ausgabestelle',
		admin: 'Verwaltung'
	};

	let staff = $state<AdminStaff[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);

	let newName = $state('');
	let newRole = $state<AdminStaff['role']>('kellner');
	let newPin = $state('');
	let creating = $state(false);

	let editing = $state<AdminStaff | null>(null);
	let editName = $state('');
	let editRole = $state<AdminStaff['role']>('kellner');
	let editPin = $state('');
	let savingEdit = $state(false);

	async function load() {
		loading = true;
		try {
			staff = await fetchStaff();
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Personal konnte nicht geladen werden');
		} finally {
			loading = false;
		}
	}

	load();

	async function addStaff() {
		const name = newName.trim();
		if (!name) return;
		creating = true;
		try {
			const created = await createStaff({ name, role: newRole, pin: newPin.trim() || null });
			staff = [...staff, { id: created.id, name, role: newRole, pin: newPin.trim() || null }].sort((a, b) =>
				a.name.localeCompare(b.name, 'de')
			);
			newName = '';
			newPin = '';
			newRole = 'kellner';
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Person konnte nicht angelegt werden');
		} finally {
			creating = false;
		}
	}

	function startEdit(person: AdminStaff) {
		editing = person;
		editName = person.name;
		editRole = person.role;
		editPin = person.pin ?? '';
	}

	async function saveEdit() {
		if (!editing) return;
		const name = editName.trim();
		if (!name) return;
		savingEdit = true;
		try {
			const input = { name, role: editRole, pin: editPin.trim() || null };
			await updateStaff(editing.id, input);
			staff = staff.map((p) => (p.id === editing!.id ? { ...p, ...input } : p)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
			editing = null;
		} catch (err) {
			error = friendlyError(err, 'Person konnte nicht gespeichert werden');
		} finally {
			savingEdit = false;
		}
	}

	async function removeStaff(person: AdminStaff) {
		if (!confirm(`${person.name} wirklich entfernen?`)) return;
		try {
			await deleteStaff(person.id);
			staff = staff.filter((p) => p.id !== person.id);
			if (editing?.id === person.id) editing = null;
		} catch (err) {
			error = friendlyError(err, 'Person konnte nicht gelöscht werden');
		}
	}
</script>

<svelte:head>
	<title>Verwaltung · Personal</title>
</svelte:head>

<section>
	<h2>Personal</h2>
	<p class="hint">Name, Rolle und optionale PIN je Person. Kein Passwort -- die PIN ist nur eine Merkhilfe, kein Kassen-Login.</p>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if loading}
		<p class="muted">Lädt…</p>
	{:else}
		<ul class="staff-list">
			{#each staff as person (person.id)}
				<li class="staff-item">
					{#if editing?.id === person.id}
						<form class="edit-form" onsubmit={(e) => (e.preventDefault(), saveEdit())}>
							<input type="text" bind:value={editName} aria-label="Name" />
							<select bind:value={editRole} aria-label="Rolle">
								{#each Object.entries(roleLabels) as [value, label] (value)}
									<option {value}>{label}</option>
								{/each}
							</select>
							<input type="text" bind:value={editPin} placeholder="PIN (optional)" aria-label="PIN" />
							<div class="edit-actions">
								<button type="submit" disabled={savingEdit}>Speichern</button>
								<button type="button" class="cancel" onclick={() => (editing = null)}>Abbrechen</button>
							</div>
						</form>
					{:else}
						<div class="staff-row">
							<span class="name">{person.name}</span>
							<span class="role-tag">{roleLabels[person.role]}</span>
							{#if person.pin}<span class="pin muted">PIN {person.pin}</span>{/if}
							<div class="row-actions">
								<button class="icon-btn" onclick={() => startEdit(person)} aria-label="{person.name} bearbeiten">✎</button>
								<button class="icon-btn remove" onclick={() => removeStaff(person)} aria-label="{person.name} löschen">✕</button>
							</div>
						</div>
					{/if}
				</li>
			{/each}
			{#if staff.length === 0}
				<li class="muted">Noch niemand angelegt.</li>
			{/if}
		</ul>

		<form class="add-form" onsubmit={(e) => (e.preventDefault(), addStaff())}>
			<input type="text" placeholder="Name" bind:value={newName} aria-label="Name" />
			<select bind:value={newRole} aria-label="Rolle">
				{#each Object.entries(roleLabels) as [value, label] (value)}
					<option {value}>{label}</option>
				{/each}
			</select>
			<input type="text" placeholder="PIN (optional)" bind:value={newPin} aria-label="PIN" />
			<button type="submit" disabled={creating}>Hinzufügen</button>
		</form>
	{/if}
</section>

<style>
	section {
		margin-bottom: var(--space-6);
	}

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

	.staff-list {
		list-style: none;
		margin: 0 0 var(--space-3);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.staff-item {
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.staff-row {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}

	.name {
		font-weight: 600;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.role-tag {
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--color-accent);
		background: color-mix(in srgb, var(--color-accent) 12%, transparent);
		border-radius: 999px;
		padding: 0.2em 0.7em;
		flex-shrink: 0;
	}

	.pin {
		font-size: 0.8rem;
		flex-shrink: 0;
	}

	.row-actions {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		flex-shrink: 0;
	}

	.icon-btn {
		border: none;
		background: none;
		cursor: pointer;
		min-height: var(--tap-min);
		min-width: var(--tap-min);
		font-size: 1rem;
		color: var(--color-text-muted);
	}

	.icon-btn.remove {
		color: var(--color-crit);
	}

	.edit-form {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		align-items: center;
	}

	.edit-form input,
	.edit-form select {
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.edit-actions {
		display: flex;
		gap: var(--space-2);
		margin-left: auto;
	}

	.edit-actions button {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: none;
		font-weight: 600;
		cursor: pointer;
	}

	.edit-actions button[type='submit'] {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.edit-actions .cancel {
		background: none;
		border: 1px solid var(--color-border);
		color: var(--color-text-muted);
	}

	.add-form {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.add-form input[type='text'] {
		flex: 1;
		min-width: 8rem;
	}

	.add-form input,
	.add-form select {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.add-form button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}
</style>
