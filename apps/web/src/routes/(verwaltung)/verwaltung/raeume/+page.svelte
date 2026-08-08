<script lang="ts">
	import { catalog, type Table } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { bulkCreateTables, createRoom, createTable, deleteRoom, deleteTable, renameRoom, updateTable } from '$lib/admin/api';

	/**
	 * Räume & Tische (Ebene 11) -- entspricht OrderSprinters "Raumplan"/
	 * Bassists `seats`. Liest/zeigt direkt `catalog.rooms` (kein eigener
	 * Admin-Fetch nötig, anders als bei Produkten), stößt nach jeder Mutation
	 * `catalog.refreshCatalog()` für sofortige Konsistenz statt auf den
	 * SSE-Roundtrip zu warten. Der Abrechnungsmodus-Umschalter bleibt bewusst
	 * auf der Tischansicht der Bedienung, hier nur Stammdaten.
	 */
	let error = $state<string | null>(null);

	let newRoomLabel = $state('');
	let addingRoom = $state(false);

	let editingRoom = $state<string | null>(null);
	let editRoomLabel = $state('');

	let addTableFor = $state<string | null>(null);
	let newTableLabel = $state('');
	let newTableNumber = $state('');
	let addingTable = $state(false);

	let editingTable = $state<Table | null>(null);
	let editTableLabel = $state('');
	let editTableNumber = $state('');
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
			error = friendlyError(err, 'Raum konnte nicht angelegt werden');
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
			error = friendlyError(err, 'Raum konnte nicht umbenannt werden');
		}
	}

	async function removeRoom(roomId: string, label: string) {
		if (!confirm(`Raum "${label}" wirklich entfernen? Enthaltene Tische ohne Bestellhistorie werden mitgelöscht.`)) return;
		try {
			await deleteRoom(roomId);
			await catalog.refreshCatalog();
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Raum konnte nicht gelöscht werden');
		}
	}

	function startAddTable(roomId: string) {
		addTableFor = roomId;
		newTableLabel = '';
		newTableNumber = '';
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
	let bulkFor = $state<string | null>(null);
	let bulkRowFrom = $state('1');
	let bulkRowTo = $state('1');
	let bulkSeatsFrom = $state('1');
	let bulkSeatsTo = $state('9');
	let bulkGenerating = $state(false);
	let bulkResult = $state<{ created: number; skipped: number[] } | null>(null);

	function startBulk(roomId: string) {
		bulkFor = roomId;
		bulkResult = null;
	}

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

	async function generateBulk(roomId: string) {
		if (bulkPreview.length === 0) return;
		bulkGenerating = true;
		try {
			const result = await bulkCreateTables(
				roomId,
				bulkPreview.map((n) => ({ label: `Tisch ${n}`, tableNumber: n }))
			);
			await catalog.refreshCatalog();
			bulkResult = result;
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Tische konnten nicht angelegt werden');
		} finally {
			bulkGenerating = false;
		}
	}

	async function addTable(roomId: string) {
		const label = newTableLabel.trim();
		if (!label) return;
		addingTable = true;
		try {
			await createTable({
				roomId,
				label,
				tableNumber: newTableNumber.trim() ? Number(newTableNumber) : null
			});
			await catalog.refreshCatalog();
			addTableFor = null;
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Tisch konnte nicht angelegt werden');
		} finally {
			addingTable = false;
		}
	}

	function startEditTable(table: Table, roomId: string) {
		editingTable = table;
		editTableLabel = table.label;
		editTableNumber = table.tableNumber?.toString() ?? '';
		editTableRoomId = roomId;
	}

	async function saveTable() {
		if (!editingTable) return;
		const label = editTableLabel.trim();
		if (!label) return;
		savingTable = true;
		try {
			await updateTable(editingTable.id, {
				roomId: editTableRoomId,
				label,
				tableNumber: editTableNumber.trim() ? Number(editTableNumber) : null
			});
			await catalog.refreshCatalog();
			editingTable = null;
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Tisch konnte nicht gespeichert werden');
		} finally {
			savingTable = false;
		}
	}

	async function removeTable(table: Table) {
		if (!confirm(`Tisch "${table.label}" wirklich entfernen?`)) return;
		try {
			await deleteTable(table.id);
			await catalog.refreshCatalog();
			if (editingTable?.id === table.id) editingTable = null;
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Tisch konnte nicht gelöscht werden');
		}
	}
</script>

<svelte:head>
	<title>Verwaltung · Räume &amp; Tische</title>
</svelte:head>

<section>
	<h2>Räume &amp; Tische</h2>
	<p class="hint">
		Räume gruppieren Tische (z. B. Festzelt/Biergarten). Der Abrechnungsmodus je Tisch bleibt in der Tischansicht der
		Bedienung einstellbar.
	</p>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if !catalog.loaded}
		<p class="muted">Lädt…</p>
	{:else}
		{#each catalog.rooms as room (room.id)}
			<div class="room-block">
				<div class="room-head">
					{#if editingRoom === room.id}
						<form class="inline-form" onsubmit={(e) => (e.preventDefault(), saveRoom(room.id))}>
							<input type="text" bind:value={editRoomLabel} aria-label="Raumname" />
							<button type="submit">Speichern</button>
							<button type="button" class="cancel" onclick={() => (editingRoom = null)}>Abbrechen</button>
						</form>
					{:else}
						<h3>{room.label}</h3>
						<div class="room-actions">
							<button class="icon-btn" onclick={() => startEditRoom(room.id, room.label)} aria-label="{room.label} umbenennen">✎</button>
							<button class="icon-btn remove" onclick={() => removeRoom(room.id, room.label)} aria-label="{room.label} löschen">✕</button>
						</div>
					{/if}
				</div>

				<ul class="table-list">
					{#each room.tables as table (table.id)}
						<li class="table-item">
							{#if editingTable?.id === table.id}
								<form class="edit-table-form" onsubmit={(e) => (e.preventDefault(), saveTable())}>
									<input type="text" bind:value={editTableLabel} aria-label="Tischlabel" placeholder="Label" />
									<input type="number" min="1" bind:value={editTableNumber} aria-label="Tischnummer" placeholder="Nr. (optional)" />
									<select bind:value={editTableRoomId} aria-label="Raum">
										{#each catalog.rooms as r (r.id)}
											<option value={r.id}>{r.label}</option>
										{/each}
									</select>
									<div class="edit-actions">
										<button type="submit" disabled={savingTable}>Speichern</button>
										<button type="button" class="cancel" onclick={() => (editingTable = null)}>Abbrechen</button>
									</div>
								</form>
							{:else}
								<div class="table-row">
									<span class="name">{table.label}</span>
									{#if table.tableNumber !== null}<span class="detail muted">Nr. {table.tableNumber}</span>{/if}
									<div class="row-actions">
										<button class="icon-btn" onclick={() => startEditTable(table, room.id)} aria-label="{table.label} bearbeiten">✎</button>
										<button class="icon-btn remove" onclick={() => removeTable(table)} aria-label="{table.label} löschen">✕</button>
									</div>
								</div>
							{/if}
						</li>
					{/each}
					{#if room.tables.length === 0}
						<li class="muted">Noch kein Tisch in diesem Raum.</li>
					{/if}
				</ul>

				{#if addTableFor === room.id}
					<form class="add-table-form" onsubmit={(e) => (e.preventDefault(), addTable(room.id))}>
						<input type="text" placeholder="Label, z. B. „Tisch 7“" bind:value={newTableLabel} aria-label="Tischlabel" />
						<input type="number" min="1" placeholder="Nr. (optional)" bind:value={newTableNumber} aria-label="Tischnummer" />
						<button type="submit" disabled={addingTable}>Hinzufügen</button>
						<button type="button" class="cancel" onclick={() => (addTableFor = null)}>Abbrechen</button>
					</form>
				{:else if bulkFor === room.id}
					<div class="bulk-form">
						<p class="bulk-hint">
							Tischnummer = Reihe×{bulkMultiplier} + Tisch (z. B. Reihe 3, Tisch 4 → Tisch {3 * bulkMultiplier + 4}).
							Beliebig viele Tische pro Reihe -- die Formel verbreitert sich bei Bedarf automatisch, damit sich
							Reihen nie überschneiden.
						</p>
						<div class="bulk-fields">
							<label class="bulk-field">
								Reihe von
								<input type="number" min="1" bind:value={bulkRowFrom} aria-label="Reihe von" />
							</label>
							<label class="bulk-field">
								bis
								<input type="number" min="1" bind:value={bulkRowTo} aria-label="Reihe bis" />
							</label>
							<label class="bulk-field">
								Tisch von
								<input type="number" min="1" bind:value={bulkSeatsFrom} aria-label="Tisch von" />
							</label>
							<label class="bulk-field">
								bis
								<input type="number" min="1" bind:value={bulkSeatsTo} aria-label="Tisch bis" />
							</label>
						</div>
						{#if bulkPreview.length > 0}
							<p class="bulk-preview">
								{bulkPreview.length} Tische: {bulkPreview[0]}–{bulkPreview[bulkPreview.length - 1]}
							</p>
						{:else}
							<p class="bulk-preview error">Ungültiger Bereich ("bis" muss ≥ "von" sein).</p>
						{/if}
						{#if bulkResult}
							<p class="bulk-result">
								{bulkResult.created} Tisch{bulkResult.created === 1 ? '' : 'e'} angelegt.
								{#if bulkResult.skipped.length > 0}
									{bulkResult.skipped.length} schon vorhanden ({bulkResult.skipped.join(', ')}).
								{/if}
							</p>
						{/if}
						<div class="bulk-actions">
							<button type="button" disabled={bulkGenerating || bulkPreview.length === 0} onclick={() => generateBulk(room.id)}>
								Erzeugen
							</button>
							<button type="button" class="cancel" onclick={() => (bulkFor = null)}>Schließen</button>
						</div>
					</div>
				{:else}
					<div class="room-add-actions">
						<button class="add-table-toggle" onclick={() => startAddTable(room.id)}>+ Tisch</button>
						<button class="add-table-toggle" onclick={() => startBulk(room.id)}>+ Tische nach Reihen-Schema</button>
					</div>
				{/if}
			</div>
		{/each}
		{#if catalog.rooms.length === 0}
			<p class="muted">Noch kein Raum angelegt.</p>
		{/if}

		<form class="add-room-form" onsubmit={(e) => (e.preventDefault(), addRoom())}>
			<input type="text" placeholder="Neuer Raum, z. B. „Terrasse“" bind:value={newRoomLabel} aria-label="Raumname" />
			<button type="submit" disabled={addingRoom}>+ Raum</button>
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
		font-size: 0.95rem;
	}

	.room-actions {
		display: flex;
		gap: var(--space-1);
	}

	.table-list {
		list-style: none;
		margin: 0 0 var(--space-2);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.table-item {
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.table-row {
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

	.inline-form,
	.edit-table-form,
	.add-table-form,
	.add-room-form {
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
	.edit-table-form select,
	.add-table-form input,
	.add-room-form input {
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.add-table-form input[type='text'],
	.add-room-form input[type='text'] {
		flex: 1;
		min-width: 8rem;
	}

	.edit-table-form input[type='number'],
	.add-table-form input[type='number'] {
		width: 6rem;
	}

	.edit-actions {
		display: flex;
		gap: var(--space-2);
		margin-left: auto;
	}

	button[type='submit'],
	.add-table-toggle,
	.add-room-form button[type='submit'] {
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
		background: none;
		border: 1px dashed var(--color-border);
		color: var(--color-accent);
	}

	.room-add-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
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

	.bulk-field input {
		width: 4.5rem;
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.bulk-preview {
		margin: 0;
		font-size: 0.85rem;
		font-weight: 600;
	}

	.bulk-preview.error {
		color: var(--color-crit);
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

	.add-room-form {
		margin-top: var(--space-4);
	}
</style>
