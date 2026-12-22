<script lang="ts">
	import Seitenkopf from '$lib/components/admin/Seitenkopf.svelte';
	import { t, tischName } from '$lib/i18n/index.svelte';
	import { catalog, type Table } from '$lib/catalog.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { bulkCreateTables, createRoom, createTable, deleteRoom, deleteTable, renameRoom, updateTable } from '$lib/admin/api';

	/**
	 * Räume & Tische (Ebene 11) -- entspricht OrderSprinters "Raumplan".
	 * Liest/zeigt direkt `catalog.rooms` (kein eigener
	 * Admin-Fetch nötig, anders als bei Produkten), stößt nach jeder Mutation
	 * `catalog.refreshCatalog()` für sofortige Konsistenz statt auf den
	 * SSE-Roundtrip zu warten. Der Abrechnungsmodus-Umschalter bleibt bewusst
	 * auf der Tischansicht der Bedienung, hier nur Stammdaten.
	 *
	 * Zwei Korrekturen, hands-on gemeldet (2026-08-08), am selben Tag wie das
	 * "Reihe/Tisch-Schema" gebaut: (1) "die fehlermeldung bei der tischanlage
	 * ist im nicht sichtbaren bereich, wenn mehrere tische drin sind" -- die
	 * Fehlermeldung stand nur einmal ganz oben, bei einem langen Raum (viele
	 * Tische) längst aus dem Blickfeld gescrollt, wenn der Fehler durch eine
	 * Aktion weiter unten ausgelöst wurde. Jetzt `position: sticky` (siehe
	 * `.error` unten) -- bleibt am oberen Rand sichtbar, egal wie weit
	 * gescrollt wurde, unabhängig davon, welche Aktion den Fehler ausgelöst
	 * hat. (2) "die raumanlage und die tischanlage ggfs. ganz nach oben und
	 * dann zuordnen lassen, in welchen raum die tische angelegt werden
	 * sollen" -- "Raum anlegen"/"Tisch anlegen"/"Tische nach Reihen-Schema"
	 * sind jetzt eigene Formulare ganz oben auf der Seite (Tisch-Formulare
	 * mit Raum-Auswahl statt vorher pro Raum eingebettet) -- kein Scrollen zu
	 * einem bestimmten Raum mehr nötig, um dort etwas hinzuzufügen. Die
	 * Raumliste darunter zeigt weiterhin die bestehenden Tische inkl.
	 * Bearbeiten/Löschen/Verschieben, aber keine "+"-Formulare mehr.
	 */
	let error = $state<string | null>(null);

	let newRoomLabel = $state('');
	let addingRoom = $state(false);

	let editingRoom = $state<string | null>(null);
	let editRoomLabel = $state('');

	let newTableRoomId = $state('');
	let newTableNumber = $state('');
	let newTableAlias = $state('');
	let addingTable = $state(false);

	let editingTable = $state<Table | null>(null);
	let editTableNumber = $state('');
	let editTableAlias = $state('');
	let editTableRoomId = $state('');
	let savingTable = $state(false);

	async function addRoom() {
		const label = newRoomLabel.trim();
		if (!label) return;
		addingRoom = true;
		try {
			await createRoom(label);
			await catalog.refreshCatalog();
			newRoomLabel = '';
			error = null;
		} catch (err) {
			error = friendlyError(err, t('raeume.raumAnlegenFehler'));
		} finally {
			addingRoom = false;
		}
	}

	function startEditRoom(roomId: string, label: string) {
		editingRoom = roomId;
		editRoomLabel = label;
	}

	async function saveRoom(roomId: string) {
		const label = editRoomLabel.trim();
		if (!label) return;
		try {
			await renameRoom(roomId, label);
			await catalog.refreshCatalog();
			editingRoom = null;
		} catch (err) {
			error = friendlyError(err, t('raeume.raumUmbenennenFehler'));
		}
	}

	async function removeRoom(roomId: string, label: string) {
		if (!confirm(t('raeume.raumEntfernenFrage', { name: label }))) return;
		try {
			await deleteRoom(roomId);
			await catalog.refreshCatalog();
			error = null;
		} catch (err) {
			error = friendlyError(err, t('raeume.raumLoeschenFehler'));
		}
	}

	async function addTable() {
		if (!newTableRoomId) return;
		const tableNumber = Number(newTableNumber);
		if (!Number.isInteger(tableNumber) || tableNumber < 1) return;
		addingTable = true;
		try {
			await createTable({
				roomId: newTableRoomId,
				tableNumber,
				alias: newTableAlias.trim() || null
			});
			await catalog.refreshCatalog();
			newTableNumber = '';
			newTableAlias = '';
			error = null;
		} catch (err) {
			error = friendlyError(err, t('raeume.tischAnlegenFehler'));
		} finally {
			addingTable = false;
		}
	}

	// Tische im Reihe/Tisch-Schema erzeugen (Ebene 11, hands-on gemeldet,
	// 2026-08-08: "beim vereinsfeest werden z.B. bei den zehner/hunderter
	// stellen die reihen angegeben und die einerstelle ist dann der tisch der
	// reihe. so eine option möchte ich haben, diverse tischnummern nach
	// reihe/tisch schema zu erstellen.") -- Tischnummer = Reihe*Multiplikator +
	// Tisch, über einen Reihen- und einen Tische-pro-Reihe-Bereich hinweg
	// erzeugt. Der Multiplikator ist bewusst nicht starr auf 10 (= max. 9
	// Tische/Reihe) begrenzt (hands-on gemeldet: "sowas sollte keine
	// Einschränkung sein"), siehe bulkMultiplier unten. Kein eigenes
	// "Reihe"-Datenmodell nötig, die Tischnummer kodiert die
	// Reihe selbst schon.
	let bulkOpen = $state(false);
	let bulkRoomId = $state('');
	let bulkRowFrom = $state('1');
	let bulkRowTo = $state('1');
	let bulkSeatsFrom = $state('1');
	let bulkSeatsTo = $state('9');
	let bulkGenerating = $state(false);
	let bulkResult = $state<{ created: number; skipped: number[] } | null>(null);

	function toggleBulk() {
		bulkOpen = !bulkOpen;
		bulkResult = null;
	}

	// Raum-Auswahl in den beiden Anlage-Formularen defaultet auf den ersten
	// Raum, sobald welche geladen sind -- nur wenn noch nichts gewählt wurde,
	// überschreibt also keine bewusste Nutzerauswahl.
	$effect(() => {
		if (!newTableRoomId && catalog.rooms.length > 0) newTableRoomId = catalog.rooms[0].id;
		if (!bulkRoomId && catalog.rooms.length > 0) bulkRoomId = catalog.rooms[0].id;
	});

	/**
	 * Reihe*Multiplikator + Tisch -- z. B. Reihe 3, Tisch 4 -> Tischnummer 34.
	 * Der Multiplikator ist bewusst KEIN fester Zehner-Deckel mehr (war
	 * ursprünglich starr auf max. 9 Tische/Reihe begrenzt, hands-on gemeldet,
	 * 2026-08-08: "sowas sollte keine Einschränkung sein") -- er richtet sich
	 * stattdessen nach der größten tatsächlich gebrauchten Tischnummer pro
	 * Reihe (die nächste Zehnerpotenz darüber), damit "Tisch" nie in die
	 * nächste Reihe hineinüberläuft: bis zu 9 Tische/Reihe -> ×10 (34),
	 * bis 99 -> ×100 (10004), usw. -- beliebig viele Tische pro Reihe möglich,
	 * nur die Formel selbst wird bei Bedarf automatisch breiter.
	 */
	let bulkMultiplier = $derived.by(() => {
		const seatsTo = Number(bulkSeatsTo);
		if (!Number.isInteger(seatsTo) || seatsTo < 1) return 10;
		return 10 ** String(seatsTo).length;
	});

	let bulkPreview = $derived.by(() => {
		const rowFrom = Number(bulkRowFrom);
		const rowTo = Number(bulkRowTo);
		const seatsFrom = Number(bulkSeatsFrom);
		const seatsTo = Number(bulkSeatsTo);
		if (!Number.isInteger(rowFrom) || !Number.isInteger(rowTo) || rowFrom < 1 || rowTo < rowFrom) return [];
		if (!Number.isInteger(seatsFrom) || !Number.isInteger(seatsTo) || seatsFrom < 1 || seatsTo < seatsFrom) return [];
		const multiplier = bulkMultiplier;
		const numbers: number[] = [];
		for (let row = rowFrom; row <= rowTo; row++) {
			for (let seat = seatsFrom; seat <= seatsTo; seat++) {
				numbers.push(row * multiplier + seat);
			}
		}
		return numbers;
	});

	async function generateBulk() {
		if (!bulkRoomId || bulkPreview.length === 0) return;
		bulkGenerating = true;
		try {
			const result = await bulkCreateTables(bulkRoomId, bulkPreview);
			await catalog.refreshCatalog();
			bulkResult = result;
			error = null;
		} catch (err) {
			error = friendlyError(err, t('raeume.tischeAnlegenFehler'));
		} finally {
			bulkGenerating = false;
		}
	}

	function startEditTable(table: Table, roomId: string) {
		editingTable = table;
		editTableNumber = table.tableNumber.toString();
		editTableAlias = table.alias ?? '';
		editTableRoomId = roomId;
	}

	async function saveTable() {
		if (!editingTable) return;
		const tableNumber = Number(editTableNumber);
		if (!Number.isInteger(tableNumber) || tableNumber < 1) return;
		savingTable = true;
		try {
			await updateTable(editingTable.id, {
				roomId: editTableRoomId,
				tableNumber,
				alias: editTableAlias.trim() || null
			});
			await catalog.refreshCatalog();
			editingTable = null;
			error = null;
		} catch (err) {
			error = friendlyError(err, t('raeume.tischSpeichernFehler'));
		} finally {
			savingTable = false;
		}
	}

	async function removeTable(table: Table) {
		if (!confirm(t('raeume.tischEntfernenFrage', { name: table.displayName }))) return;
		try {
			await deleteTable(table.id);
			await catalog.refreshCatalog();
			if (editingTable?.id === table.id) editingTable = null;
			error = null;
		} catch (err) {
			error = friendlyError(err, t('raeume.tischLoeschenFehler'));
		}
	}
</script>

<svelte:head>
	<title>{t('raeume.seitentitel')}</title>
</svelte:head>

<section>
	<Seitenkopf titel={t('verwaltung.reiter.raeume')}>
		<p>
			{t('raeume.hinweis')}
		</p>
	</Seitenkopf>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if !catalog.loaded}
		<Loading />
	{:else}
		<div class="create-forms">
			<form class="create-form" onsubmit={(e) => (e.preventDefault(), addRoom())}>
				<span class="create-label">{t('raeume.raumAnlegen')}</span>
				<div class="create-fields">
					<input type="text" placeholder={t('raeume.raumBeispiel')} bind:value={newRoomLabel} aria-label={t('raeume.raumname')} />
					<button type="submit" disabled={addingRoom}>{t('raeume.plusRaum')}</button>
				</div>
			</form>

			<form class="create-form" onsubmit={(e) => (e.preventDefault(), addTable())}>
				<span class="create-label">{t('raeume.tischAnlegen')}</span>
				{#if catalog.rooms.length === 0}
					<p class="muted">{t('raeume.erstRaum')}</p>
				{:else}
					<div class="create-fields tisch-fields">
						<select bind:value={newTableRoomId} aria-label={t('raeume.raum')}>
							{#each catalog.rooms as r (r.id)}
								<option value={r.id}>{r.label}</option>
							{/each}
						</select>
						<input type="number" min="1" placeholder={t('tische.tischnummer')} bind:value={newTableNumber} aria-label={t('tische.tischnummer')} />
						<input type="text" class="alias" placeholder={t('raeume.aliasBeispiel')} bind:value={newTableAlias} aria-label={t('raeume.alias')} />
						<button type="submit" disabled={addingTable}>{t('raeume.plusTisch')}</button>
					</div>
				{/if}
			</form>

			<div class="create-form">
				<span class="create-label">{t('raeume.schema')}</span>
				{#if catalog.rooms.length === 0}
					<p class="muted">{t('raeume.erstRaum')}</p>
				{:else if !bulkOpen}
					<button type="button" class="add-table-toggle" onclick={toggleBulk}>{t('raeume.plusSchema')}</button>
				{:else}
					<div class="bulk-form">
						<label class="bulk-field">
							{t('raeume.raumText')}
							<select bind:value={bulkRoomId} aria-label={t('raeume.raumFuerSchema')}>
								{#each catalog.rooms as r (r.id)}
									<option value={r.id}>{r.label}</option>
								{/each}
							</select>
						</label>
						<p class="bulk-hint">
							{t('raeume.schemaHinweis', { faktor: bulkMultiplier, beispiel: 3 * bulkMultiplier + 4 })}
						</p>
						<div class="bulk-fields">
							<label class="bulk-field">
								{t('raeume.reiheVon')}
								<input type="number" min="1" bind:value={bulkRowFrom} aria-label={t('raeume.reiheVon')} />
							</label>
							<label class="bulk-field">
								{t('raeume.bis')}
								<input type="number" min="1" bind:value={bulkRowTo} aria-label={t('raeume.reiheBis')} />
							</label>
							<label class="bulk-field">
								{t('raeume.tischVon')}
								<input type="number" min="1" bind:value={bulkSeatsFrom} aria-label={t('raeume.tischVon')} />
							</label>
							<label class="bulk-field">
								{t('raeume.bis')}
								<input type="number" min="1" bind:value={bulkSeatsTo} aria-label={t('raeume.tischBis')} />
							</label>
						</div>
						{#if bulkPreview.length > 0}
							<p class="bulk-preview">
								{t('raeume.vorschau', { anzahl: bulkPreview.length, von: bulkPreview[0], bis: bulkPreview[bulkPreview.length - 1] })}
							</p>
						{:else}
							<p class="bulk-preview error">{t('raeume.ungueltig')}</p>
						{/if}
						{#if bulkResult}
							<p class="bulk-result">
								{t('raeume.angelegt', { anzahl: bulkResult.created })}
								{#if bulkResult.skipped.length > 0}
									{t('raeume.schonVorhanden', { anzahl: bulkResult.skipped.length, liste: bulkResult.skipped.join(', ') })}
								{/if}
							</p>
						{/if}
						<div class="bulk-actions">
							<button type="button" disabled={bulkGenerating || bulkPreview.length === 0} onclick={generateBulk}>
								{t('raeume.erzeugen')}
							</button>
							<button type="button" class="cancel" onclick={toggleBulk}>{t('allgemein.schliessen')}</button>
						</div>
					</div>
				{/if}
			</div>
		</div>

		{#each catalog.rooms as room (room.id)}
			<div class="room-block">
				<div class="room-head">
					{#if editingRoom === room.id}
						<form class="inline-form" onsubmit={(e) => (e.preventDefault(), saveRoom(room.id))}>
							<input type="text" bind:value={editRoomLabel} aria-label={t('raeume.raumname')} />
							<div class="edit-actions">
								<button type="button" class="loeschen" onclick={() => removeRoom(room.id, room.label)}>{t('allgemein.loeschen')}</button>
								<button type="button" class="cancel" onclick={() => (editingRoom = null)}>{t('allgemein.abbrechen')}</button>
								<button type="submit">{t('speichern.speichern')}</button>
							</div>
						</form>
					{:else}
						<!-- Wie bei Personal: Zeile antippen öffnet Bearbeiten, Löschen
						     steckt darin -- keine kleinen ✎/✕ mehr, die man am Handy
						     verfehlt oder versehentlich trifft. -->
						<button class="room-name" onclick={() => startEditRoom(room.id, room.label)} aria-label={t('speisekarte.umbenennen', { name: room.label })}>
							<h3>{room.label}</h3>
							<span class="bearbeiten" aria-hidden="true">
								<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
									<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
								</svg>
								{t('raeume.bearbeiten')}
							</span>
						</button>
					{/if}
				</div>

				<ul class="table-list">
					{#each room.tables as table (table.id)}
						<li class="table-item">
							{#if editingTable?.id === table.id}
								<form class="edit-table-form" onsubmit={(e) => (e.preventDefault(), saveTable())}>
									<input type="number" min="1" bind:value={editTableNumber} aria-label={t('tische.tischnummer')} placeholder={t('tische.tischnummer')} />
									<input type="text" bind:value={editTableAlias} aria-label={t('raeume.alias')} placeholder={t('raeume.aliasOptional')} />
									<select bind:value={editTableRoomId} aria-label={t('raeume.raum')}>
										{#each catalog.rooms as r (r.id)}
											<option value={r.id}>{r.label}</option>
										{/each}
									</select>
									<div class="edit-actions">
										<button type="button" class="loeschen" onclick={() => removeTable(table)}>{t('allgemein.loeschen')}</button>
										<button type="button" class="cancel" onclick={() => (editingTable = null)}>{t('allgemein.abbrechen')}</button>
										<button type="submit" disabled={savingTable}>{t('speichern.speichern')}</button>
									</div>
								</form>
							{:else}
								<button class="table-row" onclick={() => startEditTable(table, room.id)} aria-label={t('tisch.zeileBearbeiten', { name: table.displayName })}>
									<span class="name">{tischName(table.displayName)}</span>
									<span class="chevron" aria-hidden="true">›</span>
								</button>
							{/if}
						</li>
					{/each}
					{#if room.tables.length === 0}
						<li class="muted">{t('raeume.keinTisch')}</li>
					{/if}
				</ul>
			</div>
		{/each}
		{#if catalog.rooms.length === 0}
			<p class="muted">{t('raeume.keinRaum')}</p>
		{/if}
	{/if}
</section>

<style>
	section {
		margin-bottom: var(--space-6);
	}

	.muted {
		color: var(--color-text-muted);
	}

	/* `sticky` statt nur einmalig oben im Fluss (hands-on gemeldet,
	   2026-08-08: "die fehlermeldung bei der tischanlage ist im nicht
	   sichtbaren bereich, wenn mehrere tische drin sind") -- bleibt am oberen
	   Rand sichtbar, unabhängig davon, wie weit runtergescrollt wurde oder
	   welche Aktion (Anlegen ganz oben, Bearbeiten/Löschen weiter unten in
	   einer langen Raumliste) den Fehler ausgelöst hat. */
	.error {
		position: sticky;
		top: 0;
		z-index: 5;
		margin: 0 0 var(--space-3);
		padding: var(--space-2) var(--space-3);
		background: var(--color-bg);
		border: 1px solid var(--color-crit);
		border-radius: var(--radius-sm);
		color: var(--color-crit);
		font-weight: 600;
	}

	/* Raum-/Tisch-Anlage jetzt ganz oben statt pro Raum eingebettet (hands-on
	   gemeldet, 2026-08-08: "die raumanlage und die tischanlage ggfs. ganz
	   nach oben und dann zuordnen lassen, in welchen raum die tische angelegt
	   werden sollen") -- kein Scrollen zu einem bestimmten Raum mehr nötig. */
	.create-forms {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin-bottom: var(--space-5);
		padding-bottom: var(--space-4);
		border-bottom: 1px solid var(--color-border);
	}

	.create-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.create-label {
		font-size: 0.8rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--color-text-muted);
	}

	.create-fields {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.create-fields input[type='text'] {
		flex: 1;
		min-width: 8rem;
	}

	.create-fields input[type='number'] {
		width: 7rem;
	}

	.create-fields input,
	.create-fields select {
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.create-fields button[type='submit'] {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}

	/* Handy: Raum und Nummer teilen sich eine Zeile, der Alias bekommt die
	   ganze Breite, damit Platzhalter wie "Tischnummer" nicht abgeschnitten
	   werden (docs/konzept-verwaltung-mobil.md). */
	@media (max-width: 639px) {
		.tisch-fields select,
		.tisch-fields input[type='number'] {
			flex: 1 1 9rem;
		}

		.tisch-fields .alias,
		.tisch-fields button[type='submit'] {
			flex: 1 1 100%;
		}
	}

	.room-block {
		margin-bottom: var(--space-4);
		padding-bottom: var(--space-3);
		border-bottom: 1px solid var(--color-border);
	}

	.room-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		margin-bottom: var(--space-2);
	}

	.room-head h3 {
		margin: 0;
		font-size: 1.05rem;
	}

	.room-name {
		flex: 1;
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-width: 0;
		min-height: var(--tap-min);
		padding: var(--space-1) var(--space-1) var(--space-1) var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: color-mix(in srgb, var(--color-accent) 10%, var(--color-surface));
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.room-name h3 {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	/* Sieht aus wie ein Knopf, weil es einer ist: Vorher stand am Raumnamen
	   nur ein dünner Pfeil, dass man ihn umbenennen kann, sah niemand. */
	.bearbeiten {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 2.25rem;
		padding: 0 var(--space-3);
		border: 1px solid var(--color-accent);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-accent);
		font-size: 0.85rem;
		font-weight: 600;
	}

	.chevron {
		flex-shrink: 0;
		font-size: 1.3rem;
		line-height: 1;
		color: var(--color-text-muted);
	}

	.table-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.table-item {
		overflow: hidden;
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.table-item:has(form) {
		padding: var(--space-2) var(--space-3);
	}

	.table-row {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		width: 100%;
		min-height: var(--tap-min);
		padding: var(--space-2) var(--space-3);
		border: none;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.table-row:active {
		background: var(--color-bg);
	}

	@media (hover: hover) {
		.table-row:hover {
			color: var(--color-accent);
		}

		.room-name:hover .bearbeiten {
			background: var(--color-accent);
			color: var(--color-accent-contrast);
		}
	}

	.name {
		font-weight: 600;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.loeschen {
		margin-right: auto;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-crit);
		background: none;
		color: var(--color-crit);
		font-weight: 600;
		cursor: pointer;
	}

	.inline-form,
	.edit-table-form {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		align-items: center;
	}

	.inline-form {
		flex: 1;
	}

	.inline-form input,
	.edit-table-form input,
	.edit-table-form select {
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.edit-table-form input[type='number'] {
		width: 6rem;
	}

	.edit-actions {
		display: flex;
		gap: var(--space-2);
		width: 100%;
	}

	button[type='submit'] {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}

	.add-table-toggle {
		align-self: flex-start;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		background: none;
		border: 1px dashed var(--color-border);
		color: var(--color-accent);
		font-weight: 600;
		cursor: pointer;
	}

	.bulk-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		background: var(--color-bg);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.bulk-hint {
		margin: 0;
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.bulk-fields {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
	}

	.bulk-field {
		display: flex;
		flex-direction: column;
		gap: 0.2em;
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.bulk-field input,
	.bulk-field select {
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.bulk-field input {
		width: 4.5rem;
	}

	.bulk-preview {
		margin: 0;
		font-size: 0.85rem;
		font-weight: 600;
	}

	.bulk-preview.error {
		position: static;
		padding: 0;
		border: none;
		background: none;
	}

	.bulk-result {
		margin: 0;
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.bulk-actions {
		display: flex;
		gap: var(--space-2);
	}

	.bulk-actions button[type='button']:not(.cancel) {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}

	.bulk-actions button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.cancel {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: none;
		color: var(--color-text-muted);
		cursor: pointer;
	}
</style>
