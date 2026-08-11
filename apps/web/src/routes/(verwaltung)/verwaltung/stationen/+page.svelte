<script lang="ts">
	import { friendlyError } from '$lib/friendlyError';
	import {
		createStation,
		deleteStation,
		fetchStationsAdmin,
		updateStation,
		type AdminStation
	} from '$lib/admin/api';

	/**
	 * Stationen-Stammdaten (Ebene 11) -- entspricht OrderSprinters/Bassists
	 * "Departments". Name, Bon-Druck und Änderungsfenster (Ebene 1/5:
	 * release_delay_seconds, siehe 0005_release_delay_and_storno.sql). Die
	 * Drucker-*Zuordnung* einer Station bleibt bewusst auf der bestehenden
	 * Drucker-Seite (/verwaltung), hier nur read-only mitangezeigt.
	 *
	 * Hier stand bis 2026-08-11 ein "Druckzeitpunkt" mit den Werten "Bei
	 * Bestelleingang"/"Bei Fertigstellung". Beides war irreführend: die
	 * Einstellung wurde beim Einreihen nie ausgewertet (gedruckt wurde immer
	 * erst beim Abschließen), und der angebotene Gegensatz war gar nicht der
	 * echte. Der tatsächliche Ablauf: die Bestellung kommt digital herein,
	 * wird bearbeitet, und am Ende kommt ein Bon heraus, mit dem der Helfer
	 * sie an den richtigen Tisch trägt. Die einzige sinnvolle Alternative
	 * dazu ist, ganz ohne Bon zu arbeiten -- genau das steht jetzt hier.
	 */

	let stations = $state<AdminStation[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);

	let newName = $state('');
	let newPrintsBon = $state(true);
	let newReleaseDelay = $state(0);
	let creating = $state(false);

	let editing = $state<AdminStation | null>(null);
	let editName = $state('');
	let editPrintsBon = $state(true);
	let editReleaseDelay = $state(0);
	let savingEdit = $state(false);

	async function load() {
		loading = true;
		try {
			stations = await fetchStationsAdmin();
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Stationen konnten nicht geladen werden');
		} finally {
			loading = false;
		}
	}

	load();

	async function addStation() {
		const name = newName.trim();
		if (!name) return;
		creating = true;
		try {
			const input = { name, printsBon: newPrintsBon, releaseDelaySeconds: newReleaseDelay };
			const created = await createStation(input);
			stations = [...stations, { id: created.id, ...input, printInstanceId: null }].sort((a, b) =>
				a.name.localeCompare(b.name, 'de')
			);
			newName = '';
			newPrintsBon = true;
			newReleaseDelay = 0;
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Station konnte nicht angelegt werden');
		} finally {
			creating = false;
		}
	}

	function startEdit(station: AdminStation) {
		editing = station;
		editName = station.name;
		editPrintsBon = station.printsBon;
		editReleaseDelay = station.releaseDelaySeconds;
	}

	async function saveEdit() {
		if (!editing) return;
		const name = editName.trim();
		if (!name) return;
		savingEdit = true;
		try {
			const input = { name, printsBon: editPrintsBon, releaseDelaySeconds: editReleaseDelay };
			await updateStation(editing.id, input);
			stations = stations
				.map((s) => (s.id === editing!.id ? { ...s, ...input } : s))
				.sort((a, b) => a.name.localeCompare(b.name, 'de'));
			editing = null;
		} catch (err) {
			error = friendlyError(err, 'Station konnte nicht gespeichert werden');
		} finally {
			savingEdit = false;
		}
	}

	async function removeStation(station: AdminStation) {
		if (!confirm(`Station "${station.name}" wirklich entfernen?`)) return;
		try {
			const result = await deleteStation(station.id);
			stations = stations.filter((s) => s.id !== station.id);
			if (editing?.id === station.id) editing = null;
			if (result.unroutedProducts.length > 0) {
				error = `Achtung: ${result.unroutedProducts.join(', ')} ${
					result.unroutedProducts.length === 1 ? 'hat' : 'haben'
				} jetzt keine Ausgabestelle mehr -- in der Zuordnung neu zuweisen.`;
			}
		} catch (err) {
			error = friendlyError(err, 'Station konnte nicht gelöscht werden');
		}
	}
</script>

<svelte:head>
	<title>Verwaltung · Stationen</title>
</svelte:head>

<section>
	<h2>Stationen</h2>
	<p class="hint">
		Name, Bon-Druck und Änderungsfenster je Ausgabestelle. Die Drucker-Zuordnung selbst passiert weiterhin auf der
		Drucker-Seite.
	</p>
	<p class="hint">
		<strong>Bon drucken:</strong> beim Fertigmarkieren kommt ein Zettel heraus, mit dem der Helfer die Bestellung an den
		richtigen Tisch trägt. Ohne den Haken arbeitet die Ausgabestelle rein digital — es entsteht dann gar kein Druckauftrag,
		und sie braucht auch keinen Drucker.
	</p>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if loading}
		<p class="muted">Lädt…</p>
	{:else}
		<ul class="station-list">
			{#each stations as station (station.id)}
				<li class="station-item">
					{#if editing?.id === station.id}
						<form class="edit-form" onsubmit={(e) => (e.preventDefault(), saveEdit())}>
							<input type="text" bind:value={editName} aria-label="Name" />
							<label class="bon-field">
								<input type="checkbox" bind:checked={editPrintsBon} />
								Bon drucken
							</label>
							<label class="delay-field">
								Änderungsfenster (s)
								<input type="number" min="0" step="5" bind:value={editReleaseDelay} aria-label="Änderungsfenster in Sekunden" />
							</label>
							<div class="edit-actions">
								<button type="submit" disabled={savingEdit}>Speichern</button>
								<button type="button" class="cancel" onclick={() => (editing = null)}>Abbrechen</button>
							</div>
						</form>
					{:else}
						<div class="station-row">
							<span class="name">{station.name}</span>
							<span class="detail muted">{station.printsBon ? 'Bon am Ende' : 'rein digital, kein Bon'}</span>
							<span class="detail muted">{station.releaseDelaySeconds}s Fenster</span>
							<div class="row-actions">
								<button class="icon-btn" onclick={() => startEdit(station)} aria-label="{station.name} bearbeiten">✎</button>
								<button class="icon-btn remove" onclick={() => removeStation(station)} aria-label="{station.name} löschen">✕</button>
							</div>
						</div>
					{/if}
				</li>
			{/each}
			{#if stations.length === 0}
				<li class="muted">Noch keine Station angelegt.</li>
			{/if}
		</ul>

		<form class="add-form" onsubmit={(e) => (e.preventDefault(), addStation())}>
			<input type="text" placeholder="Name, z. B. „Küche“" bind:value={newName} aria-label="Name" />
			<label class="bon-field">
				<input type="checkbox" bind:checked={newPrintsBon} />
				Bon drucken
			</label>
			<label class="delay-field">
				Änderungsfenster (s)
				<input type="number" min="0" step="5" bind:value={newReleaseDelay} aria-label="Änderungsfenster in Sekunden" />
			</label>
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

	.station-list {
		list-style: none;
		margin: 0 0 var(--space-3);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.station-item {
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.station-row {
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

	.detail {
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

	.edit-form input {
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.delay-field {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.delay-field input {
		width: 4.5rem;
	}

	/* Gleiche Anmutung wie das Änderungsfenster daneben -- beides sind
	   Zusatzangaben zum Namen, keine eigenständigen Formularblöcke. */
	.bon-field {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: 0.8rem;
		color: var(--color-text-muted);
		white-space: nowrap;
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
		align-items: center;
	}

	.add-form input[type='text'] {
		flex: 1;
		min-width: 8rem;
	}

	.add-form input {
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
