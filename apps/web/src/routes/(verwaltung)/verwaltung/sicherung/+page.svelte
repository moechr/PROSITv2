<script lang="ts">
	import { lokalerDateiStempel, lokalesDatum } from '$lib/zeitstempel';
	import FeldKopf from '$lib/components/admin/FeldKopf.svelte';
	import { gebietsschema, t } from '$lib/i18n/index.svelte';
	import { onMount } from 'svelte';
	import { apiBase } from '$lib/api';
	import { authHeaders } from '$lib/auth';
	import { catalog } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import {
		fetchBackupStatus,
		fetchEvent,
		fetchEventConfigExport,
		importEventConfig,
		naechstesFestVorbereiten,
		resetDemoData,
		triggerBackupNow,
		type BackupStatus,
		type NaechstesFestErgebnis,
		type EventConfigExport,
		type ImportSummary
	} from '$lib/admin/api';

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
			const dateStamp = lokalesDatum();
			const safeName = data.event.name.replace(/[^a-zA-Z0-9-_]+/g, '-');
			const a = document.createElement('a');
			a.href = url;
			a.download = `prosit-event-config-${safeName}-${dateStamp}.json`;
			a.click();
			URL.revokeObjectURL(url);
		} catch (err) {
			exportError = friendlyError(err, t('sicherung.exportFehler'));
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
				throw new Error(t('sicherung.falschesFormat'));
			}
			pendingData = parsed;
		} catch (err) {
			importError = err instanceof Error ? err.message : t('sicherung.dateiNichtLesbar');
		}
	}

	async function runImport() {
		if (!pendingData) return;
		const summaryText = t('sicherung.zusammenfassung', {
			kategorien: pendingData.categories.length,
			produkte: pendingData.products.length,
			raeume: pendingData.rooms.length,
			stationen: pendingData.stations.length,
			personen: pendingData.staff.length
		});
		if (
			!confirm(
				t('sicherung.importFrage', { inhalt: summaryText })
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
			importError = err instanceof Error ? err.message : t('sicherung.importFehlgeschlagen');
		} finally {
			importing = false;
		}
	}

	/**
	 * Vollständige DB-Sicherung per `pg_dump` (Ebene 11, hands-on gemeldet,
	 * 2026-08-08: "als sicherungsoption soll auch der Stand der DB mit
	 * exportiert werden können um genau den zustand wiederherstellen zu
	 * können, wie er vorherrscht.") -- etwas anderes als der Konfigurations-
	 * Export oben: exakter "so wie es gerade ist"-Schnappschuss inkl.
	 * Bestellhistorie, für Disaster Recovery auf einem identischen System,
	 * siehe apps/server/src/backup/databaseDump.ts für die Begründung. Über
	 * fetch()+Blob statt eines einfachen `<a href>`-Links geladen, damit ein
	 * Fehler (z. B. `pg_dump` fehlt auf dem Server) hier sichtbar angezeigt
	 * werden kann statt als kaputter Download zu enden.
	 */
	let dbBackupLoading = $state(false);
	let dbBackupError = $state<string | null>(null);

	async function downloadDatabaseBackup() {
		dbBackupLoading = true;
		dbBackupError = null;
		try {
			const res = await fetch(`${apiBase}/database-backup`, { headers: authHeaders() });
			if (!res.ok) {
				const body = (await res.json().catch(() => null)) as { message?: string } | null;
				throw new Error(body?.message ?? `${t('sicherung.sicherungFehlgeschlagenStatus')} (${res.status})`);
			}
			const blob = await res.blob();
			const disposition = res.headers.get('Content-Disposition') ?? '';
			// Fallback nur, falls Content-Disposition mal nicht lesbar ist (CORS) --
			// mit Uhrzeit, gleiche Formatierung wie der vom Server vorgeschlagene Name.
			const fallbackStamp = lokalerDateiStempel();
			const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? `prosit-db-backup-${fallbackStamp}.sql`;
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			a.click();
			URL.revokeObjectURL(url);
		} catch (err) {
			dbBackupError = err instanceof Error ? err.message : t('sicherung.sicherungFehlgeschlagen');
		} finally {
			dbBackupLoading = false;
		}
	}

	/**
	 * Wiederherstellung über den Browser (hands-on gewünscht, 2026-08-18:
	 * "geht das nicht auch über den Browser?", nachdem bis dahin nur der
	 * Befehl unten als Text stand) -- siehe apps/server/src/backup/
	 * databaseRestore.ts für die ausführliche Sicherheitsabwägung. Roher
	 * Datei-Inhalt als Body (`Content-Type: application/sql`) statt eines
	 * JSON-Wrappers -- die Datei ist ohnehin schon reines SQL, ein Umweg über
	 * Base64/JSON würde nur unnötig aufblähen.
	 */
	let restoreFileInput = $state<HTMLInputElement | undefined>();
	let restoreFileName = $state<string | null>(null);
	let restoring = $state(false);
	let restoreError = $state<string | null>(null);
	let restoreDone = $state(false);

	function handleRestoreFileChange(event: Event) {
		const file = (event.currentTarget as HTMLInputElement).files?.[0];
		restoreError = null;
		restoreDone = false;
		restoreFileName = file?.name ?? null;
	}

	async function runRestore() {
		const file = restoreFileInput?.files?.[0];
		if (!file) return;
		if (
			!confirm(
				t('sicherung.wiederherstellenFrage')
			)
		) {
			return;
		}
		restoring = true;
		restoreError = null;
		restoreDone = false;
		try {
			const sql = await file.text();
			const res = await fetch(`${apiBase}/database-restore`, {
				method: 'POST',
				headers: { ...authHeaders(), 'Content-Type': 'application/sql' },
				body: sql
			});
			if (!res.ok) {
				const body = (await res.json().catch(() => null)) as { message?: string } | null;
				throw new Error(body?.message ?? `${t('sicherung.wiederherstellungFehlgeschlagenStatus')} (${res.status})`);
			}
			restoreDone = true;
			restoreFileName = null;
			if (restoreFileInput) restoreFileInput.value = '';
			await catalog.refreshCatalog();
		} catch (err) {
			restoreError = err instanceof Error ? err.message : t('sicherung.wiederherstellungFehlgeschlagen');
		} finally {
			restoring = false;
		}
	}

	/**
	 * Debug-Log für den Feldbetrieb (hands-on vorgemerkt, 2026-08-17): kein
	 * Terminal auf dem Fest, in das man schauen könnte, wenn etwas
	 * schiefläuft -- siehe apps/server/src/logging/fileLog.ts für die
	 * Rotation/Begründung. Gleiches Download-Muster wie die DB-Sicherung
	 * oben (über fetch()+Blob statt eines simplen Links, damit ein Fehler
	 * sichtbar angezeigt werden kann statt als kaputter Download zu enden).
	 */
	let logLoading = $state(false);
	let logError = $state<string | null>(null);

	async function downloadServerLog() {
		logLoading = true;
		logError = null;
		try {
			const res = await fetch(`${apiBase}/server-log`, { headers: authHeaders() });
			if (!res.ok) throw new Error(`${t('sicherung.logFehlerStatus')} (${res.status})`);
			const blob = await res.blob();
			const disposition = res.headers.get('Content-Disposition') ?? '';
			const fallbackStamp = lokalerDateiStempel();
			const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? `prosit-server-log-${fallbackStamp}.log`;
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			a.click();
			URL.revokeObjectURL(url);
		} catch (err) {
			logError = err instanceof Error ? err.message : t('sicherung.logFehler');
		} finally {
			logLoading = false;
		}
	}

	/**
	 * Diagnosepaket (Merkliste "Server-Infos", 2026-12-16, siehe
	 * apps/server/src/routes/diagnose.ts): alles zum Nachvollziehen einer
	 * Störung in einer ZIP-Datei. Gleiches Download-Muster wie die Logs.
	 */
	let diagnoseLoading = $state(false);
	let diagnoseError = $state<string | null>(null);

	async function downloadDiagnose() {
		diagnoseLoading = true;
		diagnoseError = null;
		try {
			const res = await fetch(`${apiBase}/diagnosepaket`, { headers: authHeaders() });
			if (!res.ok) throw new Error(`${t('sicherung.logFehlerStatus')} (${res.status})`);
			const blob = await res.blob();
			const disposition = res.headers.get('Content-Disposition') ?? '';
			const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? `prosit-diagnose-${lokalerDateiStempel()}.zip`;
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			a.click();
			URL.revokeObjectURL(url);
		} catch (err) {
			diagnoseError = err instanceof Error ? err.message : t('sicherung.logFehler');
		} finally {
			diagnoseLoading = false;
		}
	}

	/**
	 * Transaktionsprotokoll (hands-on nachgefragt, 2026-08-18, siehe
	 * apps/server/src/logging/actionLog.ts): WER hat WAS getan --
	 * bestellt/storniert/bearbeitet/fertig gemeldet/bezahlt. Gleiches
	 * Download-Muster wie das Server-Log oben, eigener Endpunkt/eigene Datei.
	 */
	let actionLogLoading = $state(false);
	let actionLogError = $state<string | null>(null);

	async function downloadActionLog() {
		actionLogLoading = true;
		actionLogError = null;
		try {
			const res = await fetch(`${apiBase}/action-log`, { headers: authHeaders() });
			if (!res.ok) throw new Error(`${t('sicherung.logFehlerStatus')} (${res.status})`);
			const blob = await res.blob();
			const disposition = res.headers.get('Content-Disposition') ?? '';
			const fallbackStamp = lokalerDateiStempel();
			const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? `prosit-action-log-${fallbackStamp}.log`;
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			a.click();
			URL.revokeObjectURL(url);
		} catch (err) {
			actionLogError = err instanceof Error ? err.message : t('sicherung.logFehler');
		} finally {
			actionLogLoading = false;
		}
	}

	/**
	 * "Demodaten füllen" (Ebene 12, hands-on gewünscht 2026-08-24, siehe
	 * apps/server/src/routes/demo.ts) -- löst den früheren nächtlichen
	 * automatischen Reset aus `infra/demo-deploy.sh` ab, der einer noch
	 * lokal wartenden Bestellung mitten in der Nacht den Tisch unter den
	 * Füßen wegziehen konnte. Nur sichtbar auf einer Instanz mit
	 * `DEMO_MODE=true` (`AdminEvent.demoModeEnabled`) -- auf einer echten
	 * Festival-Instanz existiert `/demo/reset` serverseitig gar nicht erst,
	 * dieser Abschnitt bliebe dort also ohnehin nur eine tote Schaltfläche;
	 * separat per `fetchEvent()` geladen statt über `catalog.eventSettings`,
	 * das dieses reine Deployment-Flag nicht an jedes Gerät im Saal
	 * mitschleppen muss.
	 */
	let demoModeEnabled = $state(false);
	let demoResetting = $state(false);
	let demoResetError = $state<string | null>(null);
	let demoResetResult = $state<string | null>(null);

	onMount(async () => {
		try {
			const event = await fetchEvent();
			demoModeEnabled = event.demoModeEnabled;
		} catch {
			// Kein Blocker für die restliche Seite -- der Knopf bleibt dann
			// einfach ausgeblendet, alle anderen Abschnitte funktionieren
			// unabhängig davon.
		}
	});

	async function runDemoReset() {
		if (!confirm(t('sicherung.demoFrage'))) {
			return;
		}
		demoResetting = true;
		demoResetError = null;
		demoResetResult = null;
		try {
			const { summary } = await resetDemoData();
			demoResetResult = summary;
			await catalog.refreshCatalog();
		} catch (err) {
			demoResetError = friendlyError(err, t('sicherung.demoFehler'));
		} finally {
			demoResetting = false;
		}
	}

	/**
	 * Nächstes Fest vorbereiten (Ebene 11, Festprofil): Bestellungen,
	 * Zahlungen und Mitteilungen des letzten Fests löschen, Einrichtung
	 * behalten.
	 *
	 * Der Weg dahin gab es vorher nicht: Ein Festprofil lässt sich bewusst
	 * nicht über ein Event mit Bestellungen legen -- damit stand ein benutztes
	 * System dem nächsten Fest im Weg. Der Server sichert vorher automatisch
	 * und lehnt ohne eingerichtete Sicherung ab.
	 */
	let festBusy = $state(false);
	let festError = $state<string | null>(null);
	let festErgebnis = $state<NaechstesFestErgebnis | null>(null);

	async function naechstesFest() {
		if (
			!confirm(
				t('sicherung.festFrage')
			)
		) {
			return;
		}
		festBusy = true;
		festError = null;
		festErgebnis = null;
		try {
			festErgebnis = await naechstesFestVorbereiten();
			await catalog.refreshCatalog();
		} catch (err) {
			festError = friendlyError(err, t('sicherung.festFehler'));
		} finally {
			festBusy = false;
		}
	}

	/**
	 * Zustand der automatischen Sicherung (Server:
	 * backup/scheduledBackup.ts). `null` = noch nicht geladen.
	 *
	 * Bewusst nur beim Öffnen der Seite geholt, kein Poll: Der Status ändert
	 * sich im Stundentakt, nicht im Sekundentakt -- ein Dauerabruf wäre genau
	 * die Art unnötiger Last, die diese App sonst überall vermeidet (siehe
	 * sse.ts/poll.ts). Nach "Jetzt sichern" wird er ohnehin direkt aus der
	 * Antwort aktualisiert.
	 */
	let backupStatus = $state<BackupStatus | null>(null);
	let backupNowLoading = $state(false);
	let backupNowError = $state<string | null>(null);

	onMount(async () => {
		try {
			backupStatus = await fetchBackupStatus();
		} catch {
			// Ältere Server kennen den Endpunkt nicht -- dann bleibt der
			// Abschnitt einfach im Ladezustand, statt die ganze Seite mit einem
			// Fehler zu behängen, der mit den übrigen Sicherungswegen nichts zu
			// tun hat.
		}
	});

	async function backupJetzt() {
		backupNowLoading = true;
		backupNowError = null;
		try {
			backupStatus = await triggerBackupNow();
			// Auch ein erfolgreich abgesetzter Aufruf kann eine fehlgeschlagene
			// Sicherung melden (Pfad nicht beschreibbar, pg_dump fehlt) -- das
			// steht dann in `backupStatus.lastError` und wird oben angezeigt.
		} catch (err) {
			backupNowError = friendlyError(err, t('sicherung.jetztFehler'));
		} finally {
			backupNowLoading = false;
		}
	}
	import OeffentlicheDemoGesperrt from '$lib/components/OeffentlicheDemoGesperrt.svelte';

	let gesperrt = $derived(catalog.eventSettings.publicDemoEnabled);
</script>

<svelte:head>
	<title>{t('sicherung.seitentitel')}</title>
</svelte:head>

{#if gesperrt}
	<OeffentlicheDemoGesperrt />
{:else}

{#if demoModeEnabled}
	<section>
		<h2>{t('sicherung.demoTitel')}</h2>
		<p class="hint warn">
			{t('sicherung.demoHinweis')}
		</p>
		{#if demoResetError}
			<p class="error">{demoResetError}</p>
		{/if}
		{#if demoResetResult}
			<p class="result">{demoResetResult}</p>
		{/if}
		<button class="primary danger" onclick={runDemoReset} disabled={demoResetting}>
			{demoResetting ? t('sicherung.wirdZurueckgesetzt') : t('sicherung.demoKnopf')}
		</button>
	</section>
{/if}

<section>
	<FeldKopf abschnitt={t('sicherung.exportTitel')} hilfe={t('sicherung.exportHinweis')}><h2 class="im-kopf">{t('sicherung.exportTitel')}</h2></FeldKopf>
	{#if exportError}
		<p class="error">{exportError}</p>
	{/if}
	<button class="primary" onclick={exportConfig} disabled={exporting}>
		{exporting ? t('sicherung.wirdGeladen') : t('sicherung.exportieren')}
	</button>
</section>

<section>
	<h2>{t('sicherung.importTitel')}</h2>
	<p class="hint warn">
		{t('sicherung.importHinweis')}
	</p>

	<input bind:this={fileInput} type="file" accept="application/json" onchange={handleFileChange} aria-label={t('sicherung.konfigurationsdatei')} />

	{#if importError}
		<p class="error">{importError}</p>
	{/if}

	{#if pendingData}
		<div class="preview">
			<p class="file-name">{selectedFileName}</p>
			<p>
				{t('sicherung.vorschau', {
					name: pendingData.event.name,
					kategorien: pendingData.categories.length,
					produkte: pendingData.products.length,
					raeume: pendingData.rooms.length,
					tische: pendingData.rooms.reduce((s, r) => s + r.tables.length, 0),
					stationen: pendingData.stations.length,
					personen: pendingData.staff.length
				})}
			</p>
			<button class="primary danger" onclick={runImport} disabled={importing}>
				{importing ? t('sicherung.wirdImportiert') : t('sicherung.importieren')}
			</button>
		</div>
	{/if}

	{#if importResult}
		<p class="result">
			{t('sicherung.importErgebnis', {
				kategorien: importResult.categories,
				produkte: importResult.products,
				raeume: importResult.rooms,
				tische: importResult.tables,
				stationen: importResult.stations,
				personen: importResult.staff
			})}
		</p>
	{/if}
</section>

<!-- Ganz vor die manuellen Wege: Wer hier hereinschaut, will als Erstes
     wissen, ob die Sicherung überhaupt läuft. Eine still fehlschlagende
     Sicherung ist schlimmer als gar keine -- sie wiegt in Sicherheit, und man
     merkt es genau dann, wenn man sie braucht. Deshalb steht der Fehlerfall
     hier genauso deutlich wie der Erfolg. -->
<section>
	<h2>{t('sicherung.festTitel')}</h2>
	<p class="hint">
		{t('sicherung.festLoescht')} <strong>{t('sicherung.festWas')}</strong> {t('sicherung.festRest')}
	</p>
	<p class="hint">
		{t('sicherung.festVorher')} <strong>{t('sicherung.festNicht')}</strong> {t('sicherung.festBestand')}
	</p>
	{#if festError}
		<p class="error">{festError}</p>
	{/if}
	{#if festErgebnis}
		<p class="result">
			{t('sicherung.geloescht', {
				bestellungen: festErgebnis.geloescht.bestellungen,
				zahlungen: festErgebnis.geloescht.zahlungen,
				mitteilungen: festErgebnis.geloescht.mitteilungen
			})}
			{#if festErgebnis.gesichertAls}
				{t('sicherung.vorherGesichert')} <code>{festErgebnis.gesichertAls}</code>.
			{/if}
		</p>
	{/if}
	<button class="primary danger" onclick={naechstesFest} disabled={festBusy}>
		{festBusy ? t('sicherung.wirdVorbereitet') : t('sicherung.festKnopf')}
	</button>
</section>

<section>
	<h2>{t('sicherung.autoTitel')}</h2>
	{#if backupStatus === null}
		<p class="hint">{t('sicherung.statusLaedt')}</p>
	{:else if !backupStatus.enabled}
		<p class="hint">
			{t('sicherung.nichtEingeschaltet')}<code>BACKUP_DIR</code>{t('sicherung.nichtEingeschaltetRest')}
		</p>
	{:else}
		{#if backupStatus.lastError}
			<p class="error" role="alert">
				{t('sicherung.letzteFehlgeschlagen', {
					wann: backupStatus.lastErrorAt ? ` (${new Date(backupStatus.lastErrorAt).toLocaleString(gebietsschema())})` : ''
				})}: {backupStatus.lastError}
			</p>
		{:else if backupStatus.lastSuccessAt}
			<p class="backup-ok">
				{t('sicherung.zuletztGesichert', { wann: new Date(backupStatus.lastSuccessAt).toLocaleString(gebietsschema()) })}
				{#if backupStatus.lastSizeBytes}
					· {Math.round(backupStatus.lastSizeBytes / 1024)} KB
				{/if}
			</p>
		{:else}
			<p class="hint">{t('sicherung.nochKeine')}</p>
		{/if}
		<p class="hint">
			{t('sicherung.ziel')} <code>{backupStatus.directory}</code> ·
			{t('sicherung.intervall', { minuten: backupStatus.intervalMinutes, staende: backupStatus.keep })}
			{#if backupStatus.lastFile}
				<br />{t('sicherung.letzteDatei')} <code>{backupStatus.lastFile}</code>
			{/if}
		</p>
		{#if backupNowError}
			<p class="error">{backupNowError}</p>
		{/if}
		<button class="secondary" onclick={backupJetzt} disabled={backupNowLoading}>
			{backupNowLoading ? t('sicherung.wirdGesichert') : t('sicherung.jetztSichern')}
		</button>
	{/if}
</section>

<section>
	<FeldKopf abschnitt={t('sicherung.dbTitel')} hilfe={t('sicherung.dbHinweis')}><h2 class="im-kopf">{t('sicherung.dbTitel')}</h2></FeldKopf>
	{#if dbBackupError}
		<p class="error">{dbBackupError}</p>
	{/if}
	<button class="primary" onclick={downloadDatabaseBackup} disabled={dbBackupLoading}>
		{dbBackupLoading ? t('sicherung.wirdErstellt') : t('sicherung.dbHerunterladen')}
	</button>

	<details class="restore-hint">
		<summary>{t('sicherung.kommandozeile')}</summary>
		<p>{t('sicherung.kommandozeileHinweis')}</p>
		<pre>psql "$DATABASE_URL" &lt; {t('sicherung.kommandozeileDatei')}</pre>
		<p class="hint">{t('sicherung.kommandozeileWarnung')}</p>
	</details>
</section>

<section>
	<h2>{t('sicherung.restoreTitel')}</h2>
	<p class="hint warn">
		{t('sicherung.restoreHinweis')}
	</p>

	<input
		bind:this={restoreFileInput}
		type="file"
		accept=".sql,application/sql"
		onchange={handleRestoreFileChange}
		aria-label={t('sicherung.dbDatei')}
	/>

	{#if restoreError}
		<p class="error">{restoreError}</p>
	{/if}
	{#if restoreDone}
		<p class="result">{t('sicherung.wiederhergestellt')}</p>
	{/if}

	{#if restoreFileName}
		<button class="primary danger" onclick={runRestore} disabled={restoring}>
			{restoring ? t('sicherung.wirdWiederhergestellt') : t('sicherung.wiederherstellen')}
		</button>
	{/if}
</section>

<section>
	<FeldKopf abschnitt={t('sicherung.diagnoseTitel')} hilfe={t('sicherung.diagnoseHinweis')}><h2 class="im-kopf">{t('sicherung.diagnoseTitel')}</h2></FeldKopf>
	{#if diagnoseError}
		<p class="error">{diagnoseError}</p>
	{/if}
	<button class="primary" onclick={downloadDiagnose} disabled={diagnoseLoading}>
		{diagnoseLoading ? t('sicherung.wirdGeladen') : t('sicherung.diagnoseHerunterladen')}
	</button>
</section>

<section>
	<FeldKopf abschnitt={t('sicherung.protokollTitel')} hilfe={t('sicherung.protokollHinweis')}><h2 class="im-kopf">{t('sicherung.protokollTitel')}</h2></FeldKopf>
	{#if actionLogError}
		<p class="error">{actionLogError}</p>
	{/if}
	<button class="primary" onclick={downloadActionLog} disabled={actionLogLoading}>
		{actionLogLoading ? t('sicherung.wirdGeladen') : t('sicherung.protokollHerunterladen')}
	</button>
</section>

<section>
	<FeldKopf abschnitt={t('sicherung.debugTitel')} hilfe={t('sicherung.debugHinweis')}><h2 class="im-kopf">{t('sicherung.debugTitel')}</h2></FeldKopf>
	{#if logError}
		<p class="error">{logError}</p>
	{/if}
	<button class="primary" onclick={downloadServerLog} disabled={logLoading}>
		{logLoading ? t('sicherung.wirdGeladen') : t('sicherung.serverLogHerunterladen')}
	</button>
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

	h2.im-kopf {
		margin: 0;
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

	/* Bewusst genauso deutlich wie `.error` daneben, nur in Grün: Auf einen
	   Blick erkennbar, ob die automatische Sicherung läuft -- das ist der
	   einzige Grund, warum dieser Abschnitt existiert. */
	.backup-ok {
		margin: 0 0 var(--space-2);
		color: var(--color-ok, var(--color-accent));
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

	.restore-hint {
		margin-top: var(--space-3);
		font-size: 0.85rem;
	}

	.restore-hint summary {
		cursor: pointer;
		font-weight: 600;
		color: var(--color-accent);
	}

	.restore-hint p {
		margin: var(--space-2) 0;
		color: var(--color-text-muted);
	}

	.restore-hint pre {
		margin: var(--space-2) 0;
		padding: var(--space-2) var(--space-3);
		background: var(--color-bg);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		font-family: monospace;
		font-size: 0.8rem;
		overflow-x: auto;
	}
</style>
