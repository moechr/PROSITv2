<script lang="ts">
	import Seitenkopf from '$lib/components/admin/Seitenkopf.svelte';
	import { t } from '$lib/i18n/index.svelte';
	import type { TextSchluessel } from '$lib/i18n/de';
	import Loading from '$lib/components/Loading.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import {
		createStation,
		deleteStation,
		fetchAltbestand,
		fetchStationsAdmin,
		updateStation,
		type AdminStation
	} from '$lib/admin/api';
	import { fetchStationLines } from '$lib/orderstate/api';

	/**
	 * Stationen-Stammdaten (Ebene 11) -- entspricht OrderSprinters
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
	const bonModeLabels: Record<AdminStation['bonMode'], TextSchluessel> = {
		kein: 'stationen.modus.kein',
		fertigstellung: 'stationen.modus.fertigstellung',
		eingang: 'stationen.modus.eingang'
	};

	let stations = $state<AdminStation[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);

	let newName = $state('');
	let newBonMode = $state<AdminStation['bonMode']>('fertigstellung');
	let newReleaseDelay = $state(0);
	let newSchliesstAb = $state(false);
	let creating = $state(false);

	let editing = $state<AdminStation | null>(null);
	let editName = $state('');
	let editBonMode = $state<AdminStation['bonMode']>('fertigstellung');
	let editReleaseDelay = $state(0);
	let editSchliesstAb = $state(false);
	let savingEdit = $state(false);

	async function load() {
		loading = true;
		try {
			stations = await fetchStationsAdmin();
			error = null;
		} catch (err) {
			error = friendlyError(err, t('stationen.ladenFehler'));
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
			const input = {
				name,
				bonMode: newBonMode,
				releaseDelaySeconds: newReleaseDelay,
				arbeitsbonSchliesstAb: newBonMode === 'eingang' && newSchliesstAb
			};
			const created = await createStation(input);
			stations = [...stations, { id: created.id, ...input, printInstanceId: null }].sort((a, b) =>
				a.name.localeCompare(b.name, 'de')
			);
			newName = '';
			newBonMode = 'fertigstellung';
			newReleaseDelay = 0;
			newSchliesstAb = false;
			error = null;
		} catch (err) {
			error = friendlyError(err, t('stationen.anlegenFehler'));
		} finally {
			creating = false;
		}
	}

	function startEdit(station: AdminStation) {
		editing = station;
		editName = station.name;
		editBonMode = station.bonMode;
		editReleaseDelay = station.releaseDelaySeconds;
		// `?? false`: eine neue Verwaltung gegen einen noch nicht umgestellten
		// Server bekommt das Feld nicht -- ohne das würde Speichern `undefined`
		// als Wert schicken.
		editSchliesstAb = station.arbeitsbonSchliesstAb ?? false;
	}

	/**
	 * Rückfrage beim Einschalten von "Bon = erledigt" (Migration 0055,
	 * Entscheidung E6 im Plan): Offene Positionen, deren Bon schon gedruckt
	 * ist, schließt das Speichern gleich mit ab -- sonst blieben sie liegen.
	 * Gibt es keine, wird nicht gefragt.
	 */
	async function altbestandBestaetigt(station: AdminStation): Promise<boolean> {
		const wirdAn = editBonMode === 'eingang' && editSchliesstAb;
		const warAn = station.bonMode === 'eingang' && station.arbeitsbonSchliesstAb;
		if (!wirdAn || warAn) return true;
		let anzahl: number;
		try {
			anzahl = await fetchAltbestand(station.id);
		} catch {
			return true; // Zählen ging nicht -- der Server schließt trotzdem nur Gedrucktes ab.
		}
		if (anzahl === 0) return true;
		return confirm(t('stationen.altbestandFrage', { name: station.name, anzahl }));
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
			const { lines, openLinesTotal } = await fetchStationLines(station.id);
			// Die Liste ist gedeckelt, die Gesamtzahl nicht.
			offene = openLinesTotal ?? lines.filter((l) => l.line.status === 'offen' || l.line.status === 'in_arbeit').length;
		} catch {
			offene = null; // Nicht prüfbar -- im Zweifel warnen, nicht stillschweigend durchlassen.
		}
		const grund = t('stationen.grund');
		const bestand =
			offene === null
				? t('stationen.nichtPruefbar')
				: offene > 0
					? t('stationen.offene', { name: station.name, anzahl: offene })
					: t('stationen.keineOffenen', { name: station.name });
		if (offene === 0) return true; // Nachweislich nichts, das brechen könnte -- keine Rückfrage nötig.
		return confirm(t('stationen.trotzdemWechseln', { bestand, grund }));
	}

	async function saveEdit() {
		if (!editing) return;
		const name = editName.trim();
		if (!name) return;
		if (!(await bonModeWechselBestaetigt(editing))) return;
		if (!(await altbestandBestaetigt(editing))) return;
		savingEdit = true;
		try {
			const input = {
				name,
				bonMode: editBonMode,
				releaseDelaySeconds: editReleaseDelay,
				arbeitsbonSchliesstAb: editBonMode === 'eingang' && editSchliesstAb
			};
			await updateStation(editing.id, input);
			stations = stations
				.map((s) => (s.id === editing!.id ? { ...s, ...input } : s))
				.sort((a, b) => a.name.localeCompare(b.name, 'de'));
			editing = null;
		} catch (err) {
			error = friendlyError(err, t('stationen.speichernFehler'));
		} finally {
			savingEdit = false;
		}
	}

	async function removeStation(station: AdminStation) {
		if (!confirm(t('stationen.entfernenFrage', { name: station.name }))) return;
		try {
			const result = await deleteStation(station.id);
			stations = stations.filter((s) => s.id !== station.id);
			if (editing?.id === station.id) editing = null;
			if (result.unroutedProducts.length > 0) {
				error = t('stationen.ohneStation', { liste: result.unroutedProducts.join(', '), anzahl: result.unroutedProducts.length });
			}
		} catch (err) {
			error = friendlyError(err, t('stationen.loeschenFehler'));
		}
	}
</script>

<svelte:head>
	<title>{t('stationen.seitentitel')}</title>
</svelte:head>

<section>
	<Seitenkopf titel={t('verwaltung.reiter.stationen')}>
		<p>
			{t('stationen.hinweis')}
		</p>
		<dl class="modes">
			<dt>{t('stationen.keinBon')}</dt>
			<dd>{t('stationen.keinBonErklaerung')}</dd>
			<dt>{t('stationen.bonAbschluss')}</dt>
			<dd>{t('stationen.bonAbschlussErklaerung')}</dd>
			<dt>{t('stationen.modus.eingang')}</dt>
			<dd>
				{t('stationen.eingangA')} <strong>{t('stationen.eingangStornierung')}</strong> {t('stationen.eingangB')}
				<strong>{t('stationen.eingangStornoBon')}</strong>
				{t('stationen.eingangC')}
			</dd>
			<dt>{t('stationen.schliesstAbKurz')}</dt>
			<dd>{t('stationen.schliesstAbErklaerung')}</dd>
		</dl>
	</Seitenkopf>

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
							<input type="text" bind:value={editName} aria-label={t('event.name')} />
							<select bind:value={editBonMode} aria-label={t('stationen.bonDruck')}>
								{#each Object.entries(bonModeLabels) as [value, label] (value)}
									<option {value}>{t(label)}</option>
								{/each}
							</select>
							<label class="delay-field">
								{t('stationen.aenderungsfenster')}
								<input type="number" min="0" step="5" bind:value={editReleaseDelay} aria-label={t('stationen.aenderungsfensterSek')} />
							</label>
							{@render modusErklaerung(editBonMode, editSchliesstAb)}
							{#if editBonMode === 'eingang'}
								<label class="check-field">
									<input type="checkbox" bind:checked={editSchliesstAb} />
									{t('stationen.schliesstAb')}
								</label>
							{/if}
							<div class="edit-actions">
								<button type="submit" disabled={savingEdit}>{t('speichern.speichern')}</button>
								<button type="button" class="cancel" onclick={() => (editing = null)}>{t('allgemein.abbrechen')}</button>
							</div>
							<!-- Löschen im Bearbeiten-Formular statt als ✕ in jeder Zeile
							     (docs/konzept-verwaltung-mobil.md, Punkt 2). -->
							<button type="button" class="delete" onclick={() => removeStation(station)}>
								{t('speisekarte.loeschen', { name: station.name })}
							</button>
						</form>
					{:else}
						<!-- Zeile antippen = bearbeiten (Konzept Punkt 2). -->
						<button class="station-row" onclick={() => startEdit(station)} aria-label={t('tisch.zeileBearbeiten', { name: station.name })}>
							<span class="name">{station.name}</span>
							<span class="details">
								<span class="detail muted">{t(bonModeLabels[station.bonMode])}</span>
								{#if station.bonMode === 'eingang' && station.arbeitsbonSchliesstAb}
									<span class="detail muted">{t('stationen.schliesstAbKurz')}</span>
								{/if}
								<span class="detail muted">{t('stationen.fenster', { sekunden: station.releaseDelaySeconds })}</span>
							</span>
							<span class="chevron" aria-hidden="true">›</span>
						</button>
					{/if}
				</li>
			{/each}
			{#if stations.length === 0}
				<li class="muted">{t('stationen.keine')}</li>
			{/if}
		</ul>

		<form class="add-form" onsubmit={(e) => (e.preventDefault(), addStation())}>
			<input type="text" placeholder={t('stationen.nameBeispiel')} bind:value={newName} aria-label={t('event.name')} />
			<select bind:value={newBonMode} aria-label={t('stationen.bonDruck')}>
				{#each Object.entries(bonModeLabels) as [value, label] (value)}
					<option {value}>{t(label)}</option>
				{/each}
			</select>
			<label class="delay-field">
				{t('stationen.aenderungsfenster')}
				<input type="number" min="0" step="5" bind:value={newReleaseDelay} aria-label={t('stationen.aenderungsfensterSek')} />
			</label>
			{@render modusErklaerung(newBonMode, newSchliesstAb)}
			{#if newBonMode === 'eingang'}
				<label class="check-field">
					<input type="checkbox" bind:checked={newSchliesstAb} />
					{t('stationen.schliesstAb')}
				</label>
			{/if}
			<button type="submit" disabled={creating}>{t('verwaltung.hinzufuegen')}</button>
		</form>
	{/if}
</section>

<!-- Die Erklärung hängt am gewählten Modus statt als Block über der Liste
     zu stehen (Konzept Punkt 3): Man liest nur, was man gerade wählt. -->
{#snippet modusErklaerung(modus: AdminStation['bonMode'], schliesstAb: boolean)}
	<p class="modus-hilfe">
		{#if modus === 'kein'}
			{t('stationen.keinBonErklaerung')}
		{:else if modus === 'fertigstellung'}
			{t('stationen.bonAbschlussErklaerung')}
		{:else}
			{t('stationen.eingangA')} <strong>{t('stationen.eingangStornierung')}</strong> {t('stationen.eingangB')}
			<strong>{t('stationen.eingangStornoBon')}</strong>
			{t('stationen.eingangC')}
		{/if}
	</p>
	{#if modus === 'eingang' && schliesstAb}
		<p class="modus-hilfe">{t('stationen.schliesstAbErklaerung')}</p>
	{/if}
{/snippet}

<style>
	section {
		margin-bottom: var(--space-6);
	}

	/* Die Modi als Begriffsliste (im Hilfetext der Seite) statt als Fließtext: sie sind eine
	   Auswahl, und man sucht darin den einen Eintrag, den man gerade meint. */
	.modes {
		margin: 0;
	}

	.modes dt {
		margin-top: var(--space-2);
		font-weight: 600;
		color: var(--color-text);
	}

	.modes dd {
		margin: 0;
	}

	.modus-hilfe {
		flex-basis: 100%;
		margin: 0;
		font-size: 0.85rem;
		line-height: 1.4;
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

	.station-item:has(.station-row) {
		padding: 0;
	}

	.station-row {
		width: 100%;
		min-height: var(--tap-min);
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-3);
		padding: var(--space-3);
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	@media (hover: hover) {
		.station-row:hover {
			background: var(--color-bg);
		}
	}

	.name {
		font-weight: 600;
		flex: 1 1 8rem;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.details {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-3);
	}

	.detail {
		font-size: 0.8rem;
	}

	.chevron {
		margin-left: auto;
		color: var(--color-text-muted);
		font-size: 1.3rem;
		line-height: 1;
	}

	.delete {
		flex-basis: 100%;
		min-height: var(--tap-min);
		margin-top: var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-crit);
		background: var(--color-surface);
		color: var(--color-crit);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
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

	.check-field {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--tap-min);
		font-size: 0.8rem;
		flex-basis: 100%;
	}

	.check-field input {
		width: 1.25rem;
		height: 1.25rem;
		min-height: 0;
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
