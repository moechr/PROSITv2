<script lang="ts">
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
				throw new Error(body?.message ?? `Sicherung fehlgeschlagen (${res.status})`);
			}
			const blob = await res.blob();
			const disposition = res.headers.get('Content-Disposition') ?? '';
			// Fallback nur, falls Content-Disposition mal nicht lesbar ist (CORS) --
			// mit Uhrzeit, gleiche Formatierung wie der vom Server vorgeschlagene Name.
			const fallbackStamp = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
			const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? `prosit-db-backup-${fallbackStamp}.sql`;
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			a.click();
			URL.revokeObjectURL(url);
		} catch (err) {
			dbBackupError = err instanceof Error ? err.message : 'Sicherung fehlgeschlagen.';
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
				'Das ERSETZT die komplette Datenbank dieses Systems mit dem Inhalt dieser Datei. Nur für ein frisches, leeres System vorgesehen -- der Server lehnt ab, sobald schon eine Bestellung existiert. Das kann nicht rückgängig gemacht werden. Fortfahren?'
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
				throw new Error(body?.message ?? `Wiederherstellung fehlgeschlagen (${res.status})`);
			}
			restoreDone = true;
			restoreFileName = null;
			if (restoreFileInput) restoreFileInput.value = '';
			await catalog.refreshCatalog();
		} catch (err) {
			restoreError = err instanceof Error ? err.message : 'Wiederherstellung fehlgeschlagen.';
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
			if (!res.ok) throw new Error(`Log konnte nicht geladen werden (${res.status})`);
			const blob = await res.blob();
			const disposition = res.headers.get('Content-Disposition') ?? '';
			const fallbackStamp = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
			const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? `prosit-server-log-${fallbackStamp}.log`;
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			a.click();
			URL.revokeObjectURL(url);
		} catch (err) {
			logError = err instanceof Error ? err.message : 'Log konnte nicht geladen werden.';
		} finally {
			logLoading = false;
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
			if (!res.ok) throw new Error(`Log konnte nicht geladen werden (${res.status})`);
			const blob = await res.blob();
			const disposition = res.headers.get('Content-Disposition') ?? '';
			const fallbackStamp = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
			const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? `prosit-action-log-${fallbackStamp}.log`;
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = filename;
			a.click();
			URL.revokeObjectURL(url);
		} catch (err) {
			actionLogError = err instanceof Error ? err.message : 'Log konnte nicht geladen werden.';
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
		if (!confirm('Das ERSETZT das komplette Demo-Fest (Speisekarte, Räume/Tische, Personal, Bestellhistorie) mit einem frischen Datensatz. Das kann nicht rückgängig gemacht werden. Fortfahren?')) {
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
			demoResetError = friendlyError(err, 'Demodaten konnten nicht zurückgesetzt werden');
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
				'Alle Bestellungen, Zahlungen und Mitteilungen des letzten Fests LÖSCHEN?\n\nSpeisekarte, Tische, Personal, Drucker und Bon-Layout bleiben unverändert.\n\nVorher wird automatisch eine vollständige Sicherung angelegt. Trotzdem: Das ist die Abrechnungsgrundlage des letzten Fests. Wirklich fortfahren?'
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
			festError = friendlyError(err, 'Vorbereiten fehlgeschlagen');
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
			backupNowError = friendlyError(err, 'Sicherung konnte nicht ausgelöst werden');
		} finally {
			backupNowLoading = false;
		}
	}
	import OeffentlicheDemoGesperrt from '$lib/components/OeffentlicheDemoGesperrt.svelte';

	let gesperrt = $derived(catalog.eventSettings.publicDemoEnabled);
</script>

<svelte:head>
	<title>Verwaltung · Sicherung</title>
</svelte:head>

{#if gesperrt}
	<OeffentlicheDemoGesperrt />
{:else}

{#if demoModeEnabled}
	<section>
		<h2>Demodaten füllen</h2>
		<p class="hint warn">
			Nur auf dieser Vorführinstanz sichtbar (DEMO_MODE). Ersetzt das komplette „Demo-Fest“ -- Speisekarte, Räume/Tische,
			Personal, Bestellhistorie -- mit einem frischen Datensatz. Läuft nicht mehr automatisch nachts (früher
			`infra/demo-deploy.sh`, abgeschafft: eine noch lokal wartende Bestellung verlor sonst mitten in der Nacht ihren
			Tisch), sondern nur noch bewusst hier ausgelöst.
		</p>
		{#if demoResetError}
			<p class="error">{demoResetError}</p>
		{/if}
		{#if demoResetResult}
			<p class="result">{demoResetResult}</p>
		{/if}
		<button class="primary danger" onclick={runDemoReset} disabled={demoResetting}>
			{demoResetting ? 'Wird zurückgesetzt…' : 'Demodaten füllen (ersetzt alles)'}
		</button>
	</section>
{/if}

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

<!-- Ganz vor die manuellen Wege: Wer hier hereinschaut, will als Erstes
     wissen, ob die Sicherung überhaupt läuft. Eine still fehlschlagende
     Sicherung ist schlimmer als gar keine -- sie wiegt in Sicherheit, und man
     merkt es genau dann, wenn man sie braucht. Deshalb steht der Fehlerfall
     hier genauso deutlich wie der Erfolg. -->
<section>
	<h2>Nächstes Fest vorbereiten</h2>
	<p class="hint">
		Löscht <strong>Bestellungen, Zahlungen und Mitteilungen</strong> des letzten Fests. Speisekarte,
		Räume &amp; Tische, Personal, Ausgabestellen, Drucker und Bon-Layout bleiben unverändert
		stehen — genau das, was beim nächsten Aufbau wieder gebraucht wird.
	</p>
	<p class="hint">
		Vorher legt der Server automatisch eine vollständige Sicherung an. Ohne eingerichtete
		Sicherung wird nichts gelöscht. Der Bestand wird <strong>nicht</strong> zurückgesetzt — was noch
		im Regal steht, weißt nur ihr.
	</p>
	{#if festError}
		<p class="error">{festError}</p>
	{/if}
	{#if festErgebnis}
		<p class="result">
			Gelöscht: {festErgebnis.geloescht.bestellungen} Bestellungen, {festErgebnis.geloescht.zahlungen}
			Zahlungen, {festErgebnis.geloescht.mitteilungen} Mitteilungen.
			{#if festErgebnis.gesichertAls}
				Vorher gesichert als <code>{festErgebnis.gesichertAls}</code>.
			{/if}
		</p>
	{/if}
	<button class="primary danger" onclick={naechstesFest} disabled={festBusy}>
		{festBusy ? 'Wird vorbereitet…' : 'Nächstes Fest vorbereiten'}
	</button>
</section>

<section>
	<h2>Automatische Sicherung</h2>
	{#if backupStatus === null}
		<p class="hint">Status wird geladen…</p>
	{:else if !backupStatus.enabled}
		<p class="hint">
			Nicht eingeschaltet. Der Server sichert nur automatisch, wenn beim Start ein Zielverzeichnis
			gesetzt ist (<code>BACKUP_DIR</code>) -- am besten ein externer Datenträger, damit die Stände
			einen Ausfall dieses Rechners überleben.
		</p>
	{:else}
		{#if backupStatus.lastError}
			<p class="error" role="alert">
				Letzte Sicherung FEHLGESCHLAGEN{backupStatus.lastErrorAt
					? ` (${new Date(backupStatus.lastErrorAt).toLocaleString('de-DE')})`
					: ''}: {backupStatus.lastError}
			</p>
		{:else if backupStatus.lastSuccessAt}
			<p class="backup-ok">
				✓ Zuletzt gesichert: {new Date(backupStatus.lastSuccessAt).toLocaleString('de-DE')}
				{#if backupStatus.lastSizeBytes}
					· {Math.round(backupStatus.lastSizeBytes / 1024)} KB
				{/if}
			</p>
		{:else}
			<p class="hint">Eingeschaltet, aber noch keine Sicherung gelaufen.</p>
		{/if}
		<p class="hint">
			Ziel: <code>{backupStatus.directory}</code> · alle {backupStatus.intervalMinutes} Minuten ·
			{backupStatus.keep} Stände werden aufgehoben
			{#if backupStatus.lastFile}
				<br />Letzte Datei: <code>{backupStatus.lastFile}</code>
			{/if}
		</p>
		{#if backupNowError}
			<p class="error">{backupNowError}</p>
		{/if}
		<button class="secondary" onclick={backupJetzt} disabled={backupNowLoading}>
			{backupNowLoading ? 'Wird gesichert…' : 'Jetzt sichern'}
		</button>
	{/if}
</section>

<section>
	<h2>Vollständige Datenbank-Sicherung</h2>
	<p class="hint">
		Exakter Schnappschuss der kompletten Datenbank inkl. Bestellhistorie, Zahlungen und Nachrichten -- für die
		Wiederherstellung nach einem Totalausfall auf einem identischen System. Anders als die Konfigurationsdatei oben
		NICHT zum Übertragen zwischen unterschiedlichen Systemen gedacht (keine Namens-Auflösung, 1:1-Abbild der
		Datenbank).
	</p>
	{#if dbBackupError}
		<p class="error">{dbBackupError}</p>
	{/if}
	<button class="primary" onclick={downloadDatabaseBackup} disabled={dbBackupLoading}>
		{dbBackupLoading ? 'Wird erstellt…' : 'Datenbank-Sicherung herunterladen'}
	</button>

	<details class="restore-hint">
		<summary>Per Kommandozeile wiederherstellen</summary>
		<p>Auf dem Zielsystem, App vorher anhalten (nichts darf während der Wiederherstellung gleichzeitig schreiben):</p>
		<pre>psql "$DATABASE_URL" &lt; prosit-db-backup-JJJJ-MM-TT.sql</pre>
		<p class="hint">Ersetzt den kompletten Inhalt der Zieldatenbank -- nur auf einer leeren/neuen Datenbank ausführen.</p>
	</details>
</section>

<section>
	<h2>Datenbank wiederherstellen</h2>
	<p class="hint warn">
		Ersetzt die komplette Datenbank DIESES Systems mit dem Inhalt der hochgeladenen Sicherungsdatei -- Speisekarte,
		Personal, Bestellhistorie, wirklich alles. Nur für ein frisches, leeres System gedacht (z. B. ein neu
		aufgesetzter Rechner vor dem Fest): der Server lehnt ab, sobald hier schon eine Bestellung existiert.
	</p>

	<input
		bind:this={restoreFileInput}
		type="file"
		accept=".sql,application/sql"
		onchange={handleRestoreFileChange}
		aria-label="Datenbank-Sicherungsdatei"
	/>

	{#if restoreError}
		<p class="error">{restoreError}</p>
	{/if}
	{#if restoreDone}
		<p class="result">Wiederhergestellt. Die Ansicht lädt gleich den neuen Stand.</p>
	{/if}

	{#if restoreFileName}
		<button class="primary danger" onclick={runRestore} disabled={restoring}>
			{restoring ? 'Wird wiederhergestellt…' : 'Wiederherstellen (ersetzt alles)'}
		</button>
	{/if}
</section>

<section>
	<h2>Transaktionsprotokoll</h2>
	<p class="hint">
		Wer hat was getan: bestellt, storniert, bearbeitet, fertig gemeldet, nachgedruckt, bezahlt -- mit Zeit, Person
		und Tisch/Artikel, so weit bekannt. Der erste Blick bei einer Reklamation oder Unstimmigkeit ("wer hat Tisch 7
		bezahlt?"). Läuft im Hintergrund immer mit, größenbegrenzt (~10 MB).
	</p>
	{#if actionLogError}
		<p class="error">{actionLogError}</p>
	{/if}
	<button class="primary" onclick={downloadActionLog} disabled={actionLogLoading}>
		{actionLogLoading ? 'Wird geladen…' : 'Transaktionsprotokoll herunterladen'}
	</button>
</section>

<section>
	<h2>Server-Debug-Log</h2>
	<p class="hint">
		Für den Fall, dass am Fest etwas nicht wie erwartet läuft und niemand vor Ort ins Terminal schauen kann: die
		letzten Server-Ereignisse (Anfragen, Fehler) als Datei -- Systemdiagnose, nicht der Ablauf des Betriebs (dafür
		siehe Transaktionsprotokoll oben). Läuft im Hintergrund immer mit, größenbegrenzt (~10 MB).
	</p>
	{#if logError}
		<p class="error">{logError}</p>
	{/if}
	<button class="primary" onclick={downloadServerLog} disabled={logLoading}>
		{logLoading ? 'Wird geladen…' : 'Server-Log herunterladen'}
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
