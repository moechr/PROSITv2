<script lang="ts">
	import Loading from '$lib/components/Loading.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import {
		createStation,
		deleteStation,
		fetchStationsAdmin,
		updateStation,
		type AdminStation
	} from '$lib/admin/api';
	import { fetchStationLines } from '$lib/orderstate/api';

	/**
	 * Stationen-Stammdaten (Ebene 11) -- entspricht OrderSprinters/Bassists
	 * "Departments". Name, Bon-Druck und Änderungsfenster (Ebene 1/5:
	 * release_delay_seconds, siehe 0005_release_delay_and_storno.sql). Die
	 * Drucker-*Zuordnung* einer Station bleibt bewusst auf der bestehenden
	 * Drucker-Seite (/verwaltung), hier nur read-only mitangezeigt.
	 *
	 * Drei Betriebsarten (Migration 0025). Die Geschichte dahinter ist lehrreich:
	 * ursprünglich gab es einen "Druckzeitpunkt", der beim Einreihen nie
	 * ausgewertet wurde -- eine Einstellung ohne Wirkung. Am 2026-08-11 durch
	 * ein schlichtes "Bon ja/nein" ersetzt, weil der Ablauf als "Bon erst am
	 * Ende" beschrieben war. Einen Tag später korrigiert: der Arbeitsbon wird
	 * doch gebraucht, pro Station wählbar -- und diesmal wirkt er auch.
	 */
	const bonModeLabels: Record<AdminStation['bonMode'], string> = {
		kein: 'Kein Bon (rein digital)',
		fertigstellung: 'Bon beim Abschließen (Laufzettel)',
		eingang: 'Arbeitsbon beim Eintreffen'
	};

	let stations = $state<AdminStation[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);

	let newName = $state('');
	let newBonMode = $state<AdminStation['bonMode']>('fertigstellung');
	let newReleaseDelay = $state(0);
	let creating = $state(false);

	let editing = $state<AdminStation | null>(null);
	let editName = $state('');
	let editBonMode = $state<AdminStation['bonMode']>('fertigstellung');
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
			const input = { name, bonMode: newBonMode, releaseDelaySeconds: newReleaseDelay };
			const created = await createStation(input);
			stations = [...stations, { id: created.id, ...input, printInstanceId: null }].sort((a, b) =>
				a.name.localeCompare(b.name, 'de')
			);
			newName = '';
			newBonMode = 'fertigstellung';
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
		editBonMode = station.bonMode;
		editReleaseDelay = station.releaseDelaySeconds;
	}

	/**
	 * Absicherung vor dem Wechsel des Bon-Modus (hands-on gemeldet,
	 * 2026-08-17: "wenn der modus bei den stationen geändert wird, dann ist
	 * das eine kritische generelle umstellung ... das hin und herschalten
	 * die stationsansicht unbrauchbar macht für die station").
	 *
	 * Der Grund: der Modus wirkt nur auf EREIGNISSE (Eintreffen/Abschließen),
	 * nicht rückwirkend auf schon laufende Positionen. Eine Position, die
	 * unter "Arbeitsbon beim Eintreffen" schon sichtbar wurde, druckt bei
	 * einem Wechsel auf "Kein Bon"/"Bon beim Abschließen" trotzdem nie einen
	 * Storno-Bon, falls sie storniert wird -- der Zettel hängt aber
	 * womöglich längst in der Küche. Umgekehrt bekommt eine Position, die
	 * schon vor einem Wechsel AUF "Arbeitsbon beim Eintreffen" sichtbar war,
	 * nie einen Arbeitsbon nachgereicht. Beides sieht für die Ausgabestelle
	 * aus wie ein kaputtes System, ist aber genau das erwartbare Ergebnis
	 * eines Wechsels mitten im Betrieb.
	 *
	 * Deshalb nur warnen, wenn es etwas zu warnen gibt: eine Umbenennung oder
	 * ein geändertes Änderungsfenster braucht keine Rückfrage, ein
	 * tatsächlicher Moduswechsel schon -- und die Warnung nennt die
	 * tatsächliche Zahl offener Positionen, statt pauschal zu drohen.
	 */
	async function bonModeWechselBestaetigt(station: AdminStation): Promise<boolean> {
		if (editBonMode === station.bonMode) return true;
		let offene: number | null = null;
		try {
			const { lines } = await fetchStationLines(station.id);
			offene = lines.filter((l) => l.line.status === 'offen' || l.line.status === 'in_arbeit').length;
		} catch {
			offene = null; // Nicht prüfbar -- im Zweifel warnen, nicht stillschweigend durchlassen.
		}
		const grund =
			'Der Modus wirkt nur auf neu eintreffende/gerade abgeschlossene Positionen, nicht rückwirkend -- ' +
			'für schon laufende Positionen kann dadurch ein Bon ausbleiben, der erwartet wird, oder ein Storno-Bon ' +
			'fehlt für einen Zettel, der schon gedruckt wurde. Am sichersten ist der Wechsel, wenn diese Ausgabestelle gerade leer ist.';
		const bestand =
			offene === null
				? 'Konnte nicht geprüft werden, ob gerade offene Positionen anstehen.'
				: offene > 0
					? `"${station.name}" hat gerade ${offene} offene Position${offene === 1 ? '' : 'en'}.`
					: `"${station.name}" hat gerade keine offenen Positionen -- ein Wechsel jetzt ist unbedenklich.`;
		if (offene === 0) return true; // Nachweislich nichts, das brechen könnte -- keine Rückfrage nötig.
		return confirm(`${bestand}\n\n${grund}\n\nTrotzdem jetzt wechseln?`);
	}

	async function saveEdit() {
		if (!editing) return;
		const name = editName.trim();
		if (!name) return;
		if (!(await bonModeWechselBestaetigt(editing))) return;
		savingEdit = true;
		try {
			const input = { name, bonMode: editBonMode, releaseDelaySeconds: editReleaseDelay };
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
	<dl class="modes">
		<dt>Kein Bon</dt>
		<dd>Rein digital. Es entsteht nie ein Druckauftrag, die Ausgabestelle braucht auch keinen Drucker.</dd>
		<dt>Bon beim Abschließen</dt>
		<dd>Laufzettel: der Zettel kommt heraus, wenn die Position fertig markiert wird, und der Helfer trägt sie damit an den richtigen Tisch.</dd>
		<dt>Arbeitsbon beim Eintreffen</dt>
		<dd>
			Arbeitsauftrag: der Zettel kommt heraus, sobald die Bestellung hier sichtbar wird, und jemand fängt an. Weil dieser
			Zettel dann schon hängt, druckt eine <strong>Stornierung</strong> automatisch einen <strong>Storno-Bon</strong> hinterher —
			anders bekommt man einen gedruckten Bon nicht mehr aus dem Ablauf. Innerhalb des Änderungsfensters unten passiert das
			nicht: dort wurde noch gar nichts gedruckt, der Auftrag wird einfach zurückgezogen.
		</dd>
	</dl>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if loading}
		<Loading />
	{:else}
		<ul class="station-list">
			{#each stations as station (station.id)}
				<li class="station-item">
					{#if editing?.id === station.id}
						<form class="edit-form" onsubmit={(e) => (e.preventDefault(), saveEdit())}>
							<input type="text" bind:value={editName} aria-label="Name" />
							<select bind:value={editBonMode} aria-label="Bon-Druck">
								{#each Object.entries(bonModeLabels) as [value, label] (value)}
									<option {value}>{label}</option>
								{/each}
							</select>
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
							<span class="detail muted">{bonModeLabels[station.bonMode]}</span>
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
			<select bind:value={newBonMode} aria-label="Bon-Druck">
				{#each Object.entries(bonModeLabels) as [value, label] (value)}
					<option {value}>{label}</option>
				{/each}
			</select>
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

	/* Die drei Modi als Begriffsliste statt als Fließtext: sie sind eine
	   Auswahl, und man sucht darin den einen Eintrag, den man gerade meint. */
	.modes {
		margin: 0 0 var(--space-4);
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.modes dt {
		margin-top: var(--space-2);
		font-weight: 600;
		color: var(--color-text);
	}

	.modes dd {
		margin: 0;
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

	.edit-form input,
	.edit-form select {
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
