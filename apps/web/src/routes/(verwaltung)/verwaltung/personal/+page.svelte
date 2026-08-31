<script lang="ts">
	import { catalog } from '$lib/catalog.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import {
		createStaff,
		deleteStaff,
		revokeSessions,
		fetchStaff,
		setStaffPin,
		updateStaff,
		type AdminStaff,
		type Ansicht
	} from '$lib/admin/api';

	/**
	 * Personal-Verwaltung (Ebene 11) -- entspricht OrderSprinters "Benutzer"
	 * und Bassists `users`.
	 *
	 * Seit Migration 0031 auch die Zugriffssteuerung (hands-on gewünscht,
	 * 2026-08-16): Je Person steht hier, welche Ansichten sie öffnen darf und
	 * ob vor den kritischen davon ein PIN abgefragt wird.
	 *
	 * Die Rolle bleibt daneben bestehen -- sie wählt nur noch die Startansicht
	 * beim Anmelden vor. Was jemand DARF, steht in den Häkchen; das ist eine
	 * Liste, weil dieselbe Person am Fest oft an mehreren Stellen aushilft.
	 *
	 * Der PIN wird nie angezeigt: Der Server kennt nur seinen Hash und meldet
	 * zurück, OB einer gesetzt ist. Vorher stand er hier im Klartext -- und
	 * ging über `GET /staff` an jedes Gerät im Netz.
	 *
	 * Der Login-Dropdown (routes/+page.svelte) zieht
	 * seit Ebene 11 (2026-08-08) direkt aus derselben `staff`-Tabelle statt
	 * der früheren lokalen Fixture-Liste -- diese Seite ist damit die
	 * eigentliche Quelle für die Personalauswahl beim Einloggen, nicht nur
	 * Stammdatenpflege nebenbei.
	 */
	const roleLabels: Record<AdminStaff['role'], string> = {
		kellner: 'Bedienung',
		station: 'Ausgabestelle',
		admin: 'Verwaltung'
	};

	let staff = $state<AdminStaff[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);

	/** Reihenfolge wie im Anmeldebildschirm; die kritischen sind markiert. */
	const ansichten: { id: Ansicht; label: string; kritisch?: boolean }[] = [
		{ id: 'bedienung', label: 'Bedienung' },
		{ id: 'kasse', label: 'POS-Kasse', kritisch: true },
		{ id: 'station', label: 'Ausgabestelle' },
		{ id: 'verwaltung', label: 'Verwaltung', kritisch: true }
	];

	let newName = $state('');
	let newRole = $state<AdminStaff['role']>('kellner');
	let newViews = $state<Ansicht[]>(['bedienung']);
	let creating = $state(false);

	let editing = $state<AdminStaff | null>(null);
	let editName = $state('');
	let editRole = $state<AdminStaff['role']>('kellner');
	let editViews = $state<Ansicht[]>([]);
	let savingEdit = $state(false);

	/** PIN-Eingabe je Person -- nur beim Setzen, nie zum Anzeigen. */
	let pinFuer = $state<string | null>(null);
	let pinWert = $state('');
	let pinBusy = $state(false);

	function umschalten(liste: Ansicht[], id: Ansicht): Ansicht[] {
		return liste.includes(id) ? liste.filter((v) => v !== id) : [...liste, id];
	}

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
			const created = await createStaff({ name, role: newRole, allowedViews: newViews });
			staff = [...staff, { id: created.id, name, role: newRole, allowedViews: newViews, pinSet: false }].sort(
				(a, b) => a.name.localeCompare(b.name, 'de')
			);
			newName = '';
			newViews = ['bedienung'];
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
		editViews = [...person.allowedViews];
	}

	async function saveEdit() {
		if (!editing) return;
		const name = editName.trim();
		if (!name) return;
		savingEdit = true;
		try {
			const input = { name, role: editRole, allowedViews: editViews };
			await updateStaff(editing.id, input);
			staff = staff.map((p) => (p.id === editing!.id ? { ...p, ...input } : p)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
			editing = null;
		} catch (err) {
			error = friendlyError(err, 'Person konnte nicht gespeichert werden');
		} finally {
			savingEdit = false;
		}
	}

	/** PIN setzen oder entfernen. `null` heißt: Diese Person wird künftig nicht mehr gefragt. */
	async function pinSpeichern(person: AdminStaff, wert: string | null) {
		pinBusy = true;
		try {
			await setStaffPin(person.id, wert);
			staff = staff.map((p) => (p.id === person.id ? { ...p, pinSet: wert !== null } : p));
			pinFuer = null;
			pinWert = '';
			error = null;
		} catch (err) {
			error = friendlyError(err, 'PIN konnte nicht gespeichert werden');
		} finally {
			pinBusy = false;
		}
	}

	/**
	 * Alle Anmeldungen einer Person beenden. Für den Fall, dass ein Gerät weg
	 * ist -- die Person muss sich danach überall neu anmelden.
	 */
	let abmeldenBusy = $state<string | null>(null);

	async function abmelden(person: AdminStaff) {
		if (
			!confirm(
				`Alle Anmeldungen von "${person.name}" beenden?

Diese Person muss sich danach auf JEDEM Gerät neu anmelden. Ein Gerät, das gerade offline ist, arbeitet bis zur nächsten Verbindung weiter.`
			)
		) {
			return;
		}
		abmeldenBusy = person.id;
		try {
			await revokeSessions(person.id);
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Anmeldungen konnten nicht beendet werden');
		} finally {
			abmeldenBusy = null;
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
	import OeffentlicheDemoGesperrt from '$lib/components/OeffentlicheDemoGesperrt.svelte';

	let gesperrt = $derived(catalog.eventSettings.publicDemoEnabled);
</script>

<svelte:head>
	<title>Verwaltung · Personal</title>
</svelte:head>

{#if gesperrt}
	<OeffentlicheDemoGesperrt />
{:else}

<section>
	<h2>Personal</h2>
	<p class="hint">
		Wer was sehen darf — und optional ein PIN davor. Die <strong>Rolle</strong> wählt nur die Startansicht beim
		Anmelden vor; was jemand darf, steht in den Häkchen. Ohne PIN wird nichts abgefragt; abgefragt wird er vor
		<strong>POS-Kasse</strong> und <strong>Verwaltung</strong>.
	</p>
	<p class="hint">
		Das schützt gegen ein liegen gelassenes Gerät und gegen Neugier — nicht gegen jemanden, der die Schnittstelle
		gezielt anspricht.
	</p>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if loading}
		<Loading />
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
							<fieldset class="views">
								<legend>Darf öffnen</legend>
								{#each ansichten as a (a.id)}
									<label>
										<input
											type="checkbox"
											checked={editViews.includes(a.id)}
											onchange={() => (editViews = umschalten(editViews, a.id))}
										/>
										{a.label}{#if a.kritisch}<span class="kritisch" title="PIN wird abgefragt, falls gesetzt">*</span>{/if}
									</label>
								{/each}
							</fieldset>
							{#if editViews.length === 0}
								<p class="warnung">Keine Ansicht freigegeben — diese Person kann sich nicht mehr anmelden.</p>
							{/if}
							<div class="edit-actions">
								<button type="submit" disabled={savingEdit}>Speichern</button>
								<button type="button" class="cancel" onclick={() => (editing = null)}>Abbrechen</button>
							</div>
						</form>
					{:else}
						<div class="staff-row">
							<div class="staff-head">
								<span class="name">{person.name}</span>
								<div class="row-actions">
									<button class="icon-btn" onclick={() => startEdit(person)} aria-label="{person.name} bearbeiten">✎</button>
									<button
										class="icon-btn"
										onclick={() => ((pinFuer = person.id), (pinWert = ''))}
										aria-label="PIN für {person.name} setzen">PIN</button
									>
									<!-- Nur sinnvoll, wenn diese Person überhaupt angemeldet sein
									     kann -- ohne Freigaben gibt es nichts zu beenden. -->
									{#if person.allowedViews.length > 0}
										<button
											class="icon-btn"
											onclick={() => abmelden(person)}
											disabled={abmeldenBusy === person.id}
											aria-label="Alle Anmeldungen von {person.name} beenden"
											title="Alle Anmeldungen dieser Person beenden -- z. B. wenn ein Gerät weg ist">⎋</button
										>
									{/if}
									<button class="icon-btn remove" onclick={() => removeStaff(person)} aria-label="{person.name} löschen">✕</button>
								</div>
							</div>
							<div class="staff-meta">
								{#if person.allowedViews.length === 0}
									<span class="gesperrt">gesperrt</span>
								{:else}
									<span class="views-tags">
										{#each ansichten.filter((a) => person.allowedViews.includes(a.id)) as a (a.id)}
											<span class="role-tag">{a.label}</span>
										{/each}
									</span>
								{/if}
								<span class="pin-status" class:gesetzt={person.pinSet}>
									{person.pinSet ? 'PIN gesetzt' : 'kein PIN'}
								</span>
							</div>
						</div>

						{#if pinFuer === person.id}
							<!-- Der bestehende PIN wird nie angezeigt: Der Server kennt nur
							     seinen Hash. Setzen heißt deshalb immer "neu vergeben". -->
							<form class="pin-form" onsubmit={(e) => (e.preventDefault(), pinSpeichern(person, pinWert.trim() || null))}>
								<input
									type="password"
									inputmode="numeric"
									autocomplete="off"
									bind:value={pinWert}
									placeholder={person.pinSet ? 'Neuer PIN' : 'PIN festlegen'}
									aria-label="PIN für {person.name}"
								/>
								<button type="submit" disabled={pinBusy || !pinWert.trim()}>Setzen</button>
								{#if person.pinSet}
									<button type="button" class="cancel" disabled={pinBusy} onclick={() => pinSpeichern(person, null)}>
										PIN entfernen
									</button>
								{/if}
								<button type="button" class="cancel" onclick={() => (pinFuer = null)}>Abbrechen</button>
							</form>
						{/if}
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
			<fieldset class="views">
				<legend>Darf öffnen</legend>
				{#each ansichten as a (a.id)}
					<label>
						<input
							type="checkbox"
							checked={newViews.includes(a.id)}
							onchange={() => (newViews = umschalten(newViews, a.id))}
						/>
						{a.label}{#if a.kritisch}<span class="kritisch" title="PIN wird abgefragt, falls gesetzt">*</span>{/if}
					</label>
				{/each}
			</fieldset>
			<button type="submit" disabled={creating}>Hinzufügen</button>
		</form>
	{/if}
</section>

{/if}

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

	/* Zwei feste Zeilen statt einer einzigen, frei umbrechenden Reihe --
	   Name+Aktionen und Badges+PIN-Status brachen vorher je nach Namens-/
	   Freigabenlänge an unvorhersehbar unterschiedlichen Stellen um, mit
	   teils sehr großen Lücken dazwischen (hands-on gemeldet mit
	   Screenshot, 2026-08-25: "die konfig der Personal ansicht schaut noch
	   sehr komisch aus"). Jetzt: Zeile 1 ist immer Name+Aktionen (wie ein
	   Listen-Titel), Zeile 2 ist immer Badges+PIN-Status (wie Metadaten) --
	   für sich genommen darf jede der beiden frei umbrechen, ohne dass das
	   Ergebnis von Karte zu Karte unterschiedlich aussieht. */
	.staff-row {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.staff-head {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.name {
		font-weight: 600;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.staff-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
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

	.views-tags {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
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
