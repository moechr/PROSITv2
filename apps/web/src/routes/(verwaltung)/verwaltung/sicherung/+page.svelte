<script lang="ts">
	import { catalog } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { fetchEventConfigExport, importEventConfig, type EventConfigExport, type ImportSummary } from '$lib/admin/api';

	/**
	 * Sicherung: Export/Import der kompletten Event-Konfiguration als
	 * portable JSON-Datei (Ebene 11, hands-on gemeldet, 2026-08-08: "der
	 * import/export von speisekarten sollte auch möglich sein... generell
	 * ein datenformat für backups definieren um... komplette stände von
	 * system zu system umzuziehen"). Per Rückfrage bestätigt: EIN
	 * einheitliches Format statt getrennter Speisekarte-/Räume-Exporte,
	 * deckt alles ab (Speisekarte inkl. Kategorien/Komponenten, Räume &
	 * Tische, Stationen, Personal, Event-Profil, Bon-Layout), bewusst OHNE
	 * Bestellhistorie/Drucker-Zuordnung (siehe backup.ts serverseitig für
	 * die volle Begründung).
	 *
	 * Import ERSETZT den kompletten Stand jeder abgedeckten Domäne -- der
	 * Server lehnt das hart ab, sobald das aktuelle Event auch nur eine
	 * einzige Bestellung hat (kein Import "über" ein schon laufendes Fest
	 * mit echten Daten), zusätzlich hier eine deutliche Warnung + Bestätigung
	 * vor dem Senden.
	 */
	let exporting = $state(false);
	let exportError = $state<string | null>(null);

	async function exportConfig() {
		exporting = true;
		exportError = null;
		try {
			const data = await fetchEventConfigExport();
			const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
			const url = URL.createObjectURL(blob);
			const dateStamp = new Date().toISOString().slice(0, 10);
			const safeName = data.event.name.replace(/[^a-zA-Z0-9-_]+/g, '-');
			const a = document.createElement('a');
			a.href = url;
			a.download = `prosit-event-config-${safeName}-${dateStamp}.json`;
			a.click();
			URL.revokeObjectURL(url);
		} catch (err) {
			exportError = friendlyError(err, 'Export konnte nicht geladen werden');
		} finally {
			exporting = false;
		}
	}

	let fileInput = $state<HTMLInputElement | undefined>();
	let selectedFileName = $state<string | null>(null);
	let pendingData = $state<EventConfigExport | null>(null);
	let importing = $state(false);
	let importError = $state<string | null>(null);
	let importResult = $state<ImportSummary | null>(null);

	async function handleFileChange(event: Event) {
		const file = (event.currentTarget as HTMLInputElement).files?.[0];
		importError = null;
		importResult = null;
		pendingData = null;
		selectedFileName = file?.name ?? null;
		if (!file) return;
		try {
			const text = await file.text();
			const parsed = JSON.parse(text);
			if (parsed?.format !== 'prosit-event-config') {
				throw new Error('Das ist keine PROSIT-Event-Konfigurationsdatei (falsches Format).');
			}
			pendingData = parsed;
		} catch (err) {
			importError = err instanceof Error ? err.message : 'Datei konnte nicht gelesen werden.';
		}
	}

	async function runImport() {
		if (!pendingData) return;
		const summaryText = `${pendingData.categories.length} Kategorien, ${pendingData.products.length} Produkte, ${pendingData.rooms.length} Räume, ${pendingData.stations.length} Stationen, ${pendingData.staff.length} Personen`;
		if (
			!confirm(
				`Import ERSETZT die komplette aktuelle Speisekarte, Räume & Tische, Stationen, Personal und das Bon-Layout mit dem Inhalt dieser Datei (${summaryText}). Das kann nicht rückgängig gemacht werden. Fortfahren?`
			)
		) {
			return;
		}
		importing = true;
		importError = null;
		try {
			importResult = await importEventConfig(pendingData);
			await catalog.refreshCatalog();
			pendingData = null;
			selectedFileName = null;
			if (fileInput) fileInput.value = '';
		} catch (err) {
			importError = err instanceof Error ? err.message : 'Import fehlgeschlagen.';
		} finally {
			importing = false;
		}
	}
</script>

<svelte:head>
	<title>Verwaltung · Sicherung</title>
</svelte:head>

<section>
	<h2>Konfiguration exportieren</h2>
	<p class="hint">
		Lädt eine Datei mit Speisekarte (inkl. Kategorien/Komponenten), Räumen & Tischen, Stationen, Personal, Event-Profil
		und Bon-Layout herunter -- zum Übertragen auf ein anderes System oder als Startpunkt fürs nächste Fest. Enthält
		bewusst keine Bestellhistorie und keine Drucker-Zuordnung.
	</p>
	{#if exportError}
		<p class="error">{exportError}</p>
	{/if}
	<button class="primary" onclick={exportConfig} disabled={exporting}>
		{exporting ? 'Wird geladen…' : 'Exportieren'}
	</button>
</section>

<section>
	<h2>Konfiguration importieren</h2>
	<p class="hint warn">
		Ersetzt die komplette aktuelle Speisekarte, Räume & Tische, Stationen, Personal und das Bon-Layout mit dem Inhalt
		der Datei. Nur für ein frisches, leeres Event gedacht -- der Server lehnt den Import ab, sobald schon eine
		Bestellung existiert.
	</p>

	<input bind:this={fileInput} type="file" accept="application/json" onchange={handleFileChange} aria-label="Konfigurationsdatei" />

	{#if importError}
		<p class="error">{importError}</p>
	{/if}

	{#if pendingData}
		<div class="preview">
			<p class="file-name">{selectedFileName}</p>
			<p>
				Event „{pendingData.event.name}“ · {pendingData.categories.length} Kategorien · {pendingData.products.length} Produkte
				· {pendingData.rooms.length} Räume ({pendingData.rooms.reduce((s, r) => s + r.tables.length, 0)} Tische) ·
				{pendingData.stations.length} Stationen · {pendingData.staff.length} Personen
			</p>
			<button class="primary danger" onclick={runImport} disabled={importing}>
				{importing ? 'Wird importiert…' : 'Importieren (ersetzt alles)'}
			</button>
		</div>
	{/if}

	{#if importResult}
		<p class="result">
			Import abgeschlossen: {importResult.categories} Kategorien, {importResult.products} Produkte, {importResult.rooms}
			Räume, {importResult.tables} Tische, {importResult.stations} Stationen, {importResult.staff} Personen.
		</p>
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

	.hint.warn {
		color: var(--color-warn);
		font-weight: 600;
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.result {
		margin-top: var(--space-3);
		font-size: 0.9rem;
		color: var(--color-ok, var(--color-accent));
		font-weight: 600;
	}

	.primary {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}

	.primary:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.primary.danger {
		background: var(--color-crit);
	}

	input[type='file'] {
		display: block;
		margin-bottom: var(--space-3);
		font-size: 0.9rem;
	}

	.preview {
		padding: var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.file-name {
		margin: 0;
		font-weight: 700;
		font-size: 0.85rem;
	}

	.preview p:not(.file-name) {
		margin: 0;
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}
</style>
