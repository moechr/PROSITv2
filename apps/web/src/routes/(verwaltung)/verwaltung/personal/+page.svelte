<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import type { TextSchluessel } from '$lib/i18n/de';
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
	 * Personal-Verwaltung (Ebene 11) -- entspricht OrderSprinters "Benutzer".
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
	const roleLabels: Record<AdminStaff['role'], TextSchluessel> = {
		kellner: 'ansicht.bedienung',
		station: 'ansicht.station',
		admin: 'ansicht.verwaltung'
	};

	let staff = $state<AdminStaff[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);

	/** Reihenfolge wie im Anmeldebildschirm; die kritischen sind markiert. */
	const ansichten: { id: Ansicht; label: TextSchluessel; kritisch?: boolean }[] = [
		{ id: 'bedienung', label: 'ansicht.bedienung' },
		{ id: 'kasse', label: 'ansicht.kasse', kritisch: true },
		{ id: 'station', label: 'ansicht.station' },
		{ id: 'verwaltung', label: 'ansicht.verwaltung', kritisch: true }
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
			error = friendlyError(err, t('personal.ladenFehler'));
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
			error = friendlyError(err, t('personal.anlegenFehler'));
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
			error = friendlyError(err, t('personal.speichernFehler'));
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
			error = friendlyError(err, t('personal.pinFehler'));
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
				t('personal.abmeldenFrage', { name: person.name })
			)
		) {
			return;
		}
		abmeldenBusy = person.id;
		try {
			await revokeSessions(person.id);
			error = null;
		} catch (err) {
			error = friendlyError(err, t('personal.abmeldenFehler'));
		} finally {
			abmeldenBusy = null;
		}
	}

	async function removeStaff(person: AdminStaff) {
		if (!confirm(t('personal.entfernenFrage', { name: person.name }))) return;
		try {
			await deleteStaff(person.id);
			staff = staff.filter((p) => p.id !== person.id);
			if (editing?.id === person.id) editing = null;
		} catch (err) {
			error = friendlyError(err, t('personal.loeschenFehler'));
		}
	}
	import OeffentlicheDemoGesperrt from '$lib/components/OeffentlicheDemoGesperrt.svelte';

	let gesperrt = $derived(catalog.eventSettings.publicDemoEnabled);
</script>

<svelte:head>
	<title>{t('personal.seitentitel')}</title>
</svelte:head>

{#if gesperrt}
	<OeffentlicheDemoGesperrt />
{:else}

<section>
	<h2>{t('verwaltung.reiter.personal')}</h2>
	<p class="hint">
		{t('personal.hinweisA')} <strong>{t('personal.rolle')}</strong>
		{t('personal.hinweisB')}
		<strong>{t('ansicht.kasse')}</strong> {t('personal.und')} <strong>{t('ansicht.verwaltung')}</strong>.
	</p>
	<p class="hint">
		{t('personal.schutzHinweis')}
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
							<input type="text" bind:value={editName} aria-label={t('event.name')} />
							<select bind:value={editRole} aria-label={t('personal.rolleAria')}>
								{#each Object.entries(roleLabels) as [value, label] (value)}
									<option {value}>{t(label)}</option>
								{/each}
							</select>
							<fieldset class="views">
								<legend>{t('personal.darfOeffnen')}</legend>
								{#each ansichten as a (a.id)}
									<label>
										<input
											type="checkbox"
											checked={editViews.includes(a.id)}
											onchange={() => (editViews = umschalten(editViews, a.id))}
										/>
										{t(a.label)}{#if a.kritisch}<span class="kritisch" title={t('personal.pinAbgefragt')}>*</span>{/if}
									</label>
								{/each}
							</fieldset>
							{#if editViews.length === 0}
								<p class="warnung">{t('personal.keineAnsicht')}</p>
							{/if}
							<div class="edit-actions">
								<button type="submit" disabled={savingEdit}>{t('speichern.speichern')}</button>
								<button type="button" class="cancel" onclick={() => (editing = null)}>{t('allgemein.abbrechen')}</button>
							</div>
							<!-- Seltene Aktionen erst hier statt als vier Knöpfe in jeder
							     Zeile: auf dem Handy blieb dort für den Namen kaum Platz
							     (docs/konzept-verwaltung-mobil.md). -->
							<div class="more-actions">
								<button
									type="button"
									class="cancel"
									onclick={() => ((pinFuer = person.id), (pinWert = ''))}
									aria-label={t('personal.pinSetzenFuer', { name: person.name })}
								>
									{person.pinSet ? t('personal.pinAendern') : t('personal.pinFestlegen')}
								</button>
								<!-- Nur sinnvoll, wenn diese Person überhaupt angemeldet sein
								     kann -- ohne Freigaben gibt es nichts zu beenden. -->
								{#if person.allowedViews.length > 0}
									<button
										type="button"
										class="cancel"
										onclick={() => abmelden(person)}
										disabled={abmeldenBusy === person.id}
										aria-label={t('personal.abmeldenAria', { name: person.name })}
										title={t('personal.abmeldenTitel')}
									>
										{t('personal.ueberallAbmelden')}
									</button>
								{/if}
								<button type="button" class="danger" onclick={() => removeStaff(person)}>
									{t('speisekarte.loeschen', { name: person.name })}
								</button>
							</div>
						</form>
					{:else}
						<!-- Zeile antippen = bearbeiten. -->
						<button class="staff-row" onclick={() => startEdit(person)} aria-label={t('tisch.zeileBearbeiten', { name: person.name })}>
							<span class="staff-head">
								<span class="name">{person.name}</span>
								<span class="row-chevron" aria-hidden="true">›</span>
							</span>
							<span class="staff-meta">
								{#if person.allowedViews.length === 0}
									<span class="gesperrt">{t('personal.gesperrt')}</span>
								{:else}
									<span class="views-tags">
										{#each ansichten.filter((a) => person.allowedViews.includes(a.id)) as a (a.id)}
											<span class="role-tag">{t(a.label)}</span>
										{/each}
									</span>
								{/if}
								<span class="pin-status" class:gesetzt={person.pinSet}>
									{person.pinSet ? t('personal.pinGesetzt') : t('personal.keinPin')}
								</span>
							</span>
						</button>
					{/if}

					{#if pinFuer === person.id}
						<!-- Der bestehende PIN wird nie angezeigt: Der Server kennt nur
						     seinen Hash. Setzen heißt deshalb immer "neu vergeben". -->
						<form class="pin-form" onsubmit={(e) => (e.preventDefault(), pinSpeichern(person, pinWert.trim() || null))}>
							<input
								type="password"
								inputmode="numeric"
								autocomplete="off"
								bind:value={pinWert}
								placeholder={person.pinSet ? t('personal.neuerPin') : t('personal.pinFestlegen')}
								aria-label={t('personal.pinFuer', { name: person.name })}
							/>
							<button type="submit" disabled={pinBusy || !pinWert.trim()}>{t('personal.setzen')}</button>
							{#if person.pinSet}
								<button type="button" class="cancel" disabled={pinBusy} onclick={() => pinSpeichern(person, null)}>
									{t('personal.pinEntfernen')}
								</button>
							{/if}
								<button type="button" class="cancel" onclick={() => (pinFuer = null)}>{t('allgemein.abbrechen')}</button>
							</form>
						{/if}
				</li>
			{/each}
			{#if staff.length === 0}
				<li class="muted">{t('personal.niemand')}</li>
			{/if}
		</ul>

		<form class="add-form" onsubmit={(e) => (e.preventDefault(), addStaff())}>
			<input type="text" placeholder={t('event.name')} bind:value={newName} aria-label={t('event.name')} />
			<select bind:value={newRole} aria-label={t('personal.rolleAria')}>
				{#each Object.entries(roleLabels) as [value, label] (value)}
					<option {value}>{t(label)}</option>
				{/each}
			</select>
			<fieldset class="views">
				<legend>{t('personal.darfOeffnen')}</legend>
				{#each ansichten as a (a.id)}
					<label>
						<input
							type="checkbox"
							checked={newViews.includes(a.id)}
							onchange={() => (newViews = umschalten(newViews, a.id))}
						/>
						{t(a.label)}{#if a.kritisch}<span class="kritisch" title={t('personal.pinAbgefragt')}>*</span>{/if}
					</label>
				{/each}
			</fieldset>
			<button type="submit" disabled={creating}>{t('verwaltung.hinzufuegen')}</button>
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
	/* Die ganze Karte ist der Bearbeiten-Knopf (docs/konzept-verwaltung-mobil.md). */
	.staff-row {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		width: 100%;
		min-height: var(--tap-min);
		padding: var(--space-2) 0;
		border: none;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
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
		overflow-wrap: anywhere;
	}

	.row-chevron {
		color: var(--color-text-muted);
		font-size: 1.3rem;
		line-height: 1;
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

	.pin-status,
	.gesperrt {
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.pin-status.gesetzt {
		color: var(--color-ok);
		font-weight: 600;
	}

	.gesperrt {
		color: var(--color-crit);
		font-weight: 600;
	}

	/* Freigaben als Reihe von Häkchen mit Text daneben statt darüber. */
	.views {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2) var(--space-4);
		width: 100%;
		margin: 0;
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.views legend {
		padding: 0 var(--space-1);
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.views label {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--tap-min);
		cursor: pointer;
	}

	.views input[type='checkbox'] {
		width: 1.2em;
		height: 1.2em;
		accent-color: var(--color-accent);
	}

	.warnung {
		width: 100%;
		margin: 0;
		color: var(--color-warn);
		font-weight: 600;
		font-size: 0.85rem;
	}

	/* Handy: Name und Rolle in voller Breite untereinander. */
	@media (max-width: 639px) {
		.edit-form input[type='text'],
		.edit-form select,
		.add-form input[type='text'],
		.add-form select {
			flex: 1 1 100%;
		}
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

	.more-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		width: 100%;
		padding-top: var(--space-3);
		border-top: 1px solid var(--color-border);
	}

	.more-actions button,
	.pin-form button {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: none;
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.more-actions .danger {
		margin-left: auto;
		border-color: var(--color-crit);
		color: var(--color-crit);
	}

	.pin-form {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin-top: var(--space-2);
	}

	.pin-form input {
		flex: 1 1 100%;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.pin-form button[type='submit'] {
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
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
