<script lang="ts">
	import { onDestroy } from 'svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { clockSync } from '$lib/clockSync.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import {
		ackPrintJob,
		assignStationPrinter,
		createPrintInstance,
		deletePrintInstance,
		fetchEvent,
		fetchNextPrintJobs,
		fetchPrintAgents,
		fetchPrintInstances,
		createPairingCode,
		deletePrintAgent,
		savePrintInstanceConfig,
		saveEvent,
		testPrint,
		type AdminEvent,
		type PrintAgent,
		type PrintInstance,
		type PrintInstanceConfig,
		type PrintTransport,
		type QueuedPrintJob
	} from '$lib/admin/api';

	/**
	 * Drucker-Zuordnung (Ebene 8) -- Modell direkt aus der OrderSprinter-
	 * Analyse übernommen (docs/architecture.md): `print_instances` ist eine
	 * reine Namens-/Routing-Indirektion, beliebig viele Stationen dürfen
	 * dieselbe Instanz teilen (geteilter Drucker). Die UI selbst ist bewusst
	 * NICHT an OrderSprinters eigene Admin-Oberfläche angelehnt (die war laut
	 * hands-on-Vorgabe nur als Konzept-, nicht als UI-Vorlage gedacht) --
	 * eine einfache Liste + Zuordnung reicht für den Erstwurf.
	 */
	let instances = $state<PrintInstance[]>([]);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let newInstanceName = $state('');
	let saving = $state(new Set<string>());

	/**
	 * Ausgabestellen, die drucken SOLLEN, aber keinen Drucker haben.
	 *
	 * Zwei Einschränkungen, ohne die die Warnung zum Rauschen würde:
	 * - Ohne angelegte Drucker-Instanz ist "kein Drucker" der einzig mögliche
	 *   Zustand (hands-on gemeldet, 2026-08-10).
	 * - Eine Ausgabestelle mit `bonMode = 'kein'` arbeitet bewusst rein
	 *   digital (hands-on geklärt, 2026-08-11: "die andere option ist, die
	 *   bearbeitung rein digital ohne bon zu erledigen"). Dort ist "kein
	 *   Drucker" die richtige Einstellung, keine Lücke -- eine Dauerwarnung
	 *   dafür lehrt einen nur, sie zu übersehen.
	 */
	let unassignedStations = $derived(
		instances.length === 0 ? [] : catalog.stations.filter((s) => s.bonMode !== 'kein' && !s.printInstanceId)
	);

	/**
	 * Warteschlangen-Vorschau je Drucker (hands-on gemeldet, 2026-08-05:
	 * "wie sehe ich die Vorschau der Bons?") -- immer nur EIN Drucker
	 * gleichzeitig aufgeklappt, dessen Warteschlange dann pollt (dieselbe
	 * Route, die auch ein echter Druck-Client abfragen würde, siehe
	 * printing.ts). Solange es keinen echten lokalen Druck-Client gibt (siehe
	 * docs/architecture.md), ist "bestätigen" hier zugleich der einzige Weg,
	 * die Warteschlange abzuarbeiten.
	 */
	/**
	 * Transport-Konfiguration je Drucker (Ebene 8, 2026-08-10). Bewusst
	 * "wie wird der Drucker erreicht" statt "von welcher Station bekommt er
	 * seine Daten": ein Browser/Tablet kann einen Drucker gar nicht selbst
	 * ansteuern (kein Raw-TCP, WebUSB nicht auf iOS), die Stations-Zuordnung
	 * weiter unten bleibt deshalb die reine Workflow-Frage "wessen Bons landen
	 * hier". Siehe docs/architecture.md, Ebene 8.
	 */
	const DEFAULT_PRINTER_PORT = 9100;
	let configSaving = $state(new Set<string>());
	let testPrintNotice = $state<Record<string, { ok: boolean; text: string }>>({});

	/**
	 * Lokale Druck-Agenten (Ebene 8, Stufe 2). Gekoppelt wird über einen
	 * kurzlebigen Code -- der Agent gibt ihn bei seiner Einrichtung einmal ein
	 * und braucht danach keine handgepflegte Konfigurationsdatei mehr.
	 */
	let agents = $state<PrintAgent[]>([]);
	let pairing = $state<{ code: string; expiresAt: number } | null>(null);
	let agentError = $state<string | null>(null);

	async function loadAgents() {
		try {
			agents = await fetchPrintAgents();
			agentError = null;
		} catch (err) {
			agentError = friendlyError(err, 'Druck-Agenten konnten nicht geladen werden');
		}
	}

	async function newPairingCode() {
		try {
			pairing = await createPairingCode();
			agentError = null;
		} catch (err) {
			agentError = friendlyError(err, 'Kopplungscode konnte nicht erzeugt werden');
		}
	}

	async function removeAgent(id: string) {
		if (!confirm('Diesen Agenten wirklich entfernen? Er kann danach nichts mehr drucken, bis er neu gekoppelt wird.')) return;
		try {
			await deletePrintAgent(id);
			agents = agents.filter((a) => a.id !== id);
		} catch (err) {
			agentError = friendlyError(err, 'Agent konnte nicht entfernt werden');
		}
	}

	/**
	 * `timestamp` ist immer ein SERVER-Zeitstempel (`lastSeenAt`), verglichen
	 * wird gegen die serverzeit-korrigierte Uhr statt gegen die des Geräts.
	 *
	 * Ohne die Korrektur war ausgerechnet die Anzeige unbrauchbar, die einen
	 * toten Drucker aufdecken soll: geht die Uhr dieses Geräts nach, wird die
	 * Differenz negativ, `Math.max(0, …)` macht daraus "gerade eben" -- ein
	 * seit Stunden stummer Drucker sähe dauerhaft quicklebendig aus.
	 */
	function formatSince(timestamp: number): string {
		const seconds = Math.max(0, Math.round((clockSync.now() - timestamp) / 1000));
		if (seconds < 60) return 'gerade eben';
		const minutes = Math.round(seconds / 60);
		if (minutes < 60) return `vor ${minutes} Min.`;
		return `vor ${Math.round(minutes / 60)} Std.`;
	}

	async function saveConfig(instance: PrintInstance, patch: Partial<PrintInstanceConfig>) {
		const next = new Set(configSaving);
		next.add(instance.id);
		configSaving = next;
		try {
			const config: PrintInstanceConfig = {
				transport: patch.transport ?? instance.transport,
				host: patch.host !== undefined ? patch.host : instance.host,
				port: patch.port !== undefined ? patch.port : instance.port
			};
			await savePrintInstanceConfig(instance.id, config);
			// Neu laden statt lokal zu mischen -- der Server räumt beim
			// Umkonfigurieren u.a. last_error weg, das soll die Anzeige
			// mitbekommen.
			await load();
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Drucker-Einstellungen konnten nicht gespeichert werden');
		} finally {
			const cleared = new Set(configSaving);
			cleared.delete(instance.id);
			configSaving = cleared;
		}
	}

	function changeTransport(instance: PrintInstance, transport: PrintTransport) {
		// Beim Wechsel auf 'network' braucht der Server zwingend host+port
		// (DB-Constraint) -- Port mit dem üblichen 9100 vorbelegen, damit die
		// Auswahl allein noch nicht scheitert. Ohne Adresse wird erst gar nicht
		// gespeichert, sonst käme eine 400 zurück, die niemand erklären kann.
		if (transport === 'network') {
			const host = instance.host ?? '';
			if (!host.trim()) {
				instances = instances.map((i) => (i.id === instance.id ? { ...i, transport, port: i.port ?? DEFAULT_PRINTER_PORT } : i));
				return;
			}
			saveConfig(instance, { transport, host, port: instance.port ?? DEFAULT_PRINTER_PORT });
			return;
		}
		saveConfig(instance, { transport, host: null, port: null });
	}

	function changeHostPort(instance: PrintInstance, host: string | null, port: number | null) {
		const trimmed = host?.trim() ?? '';
		if (!trimmed) return;
		saveConfig(instance, { transport: 'network', host: trimmed, port: port ?? DEFAULT_PRINTER_PORT });
	}

	async function runTestPrint(instanceId: string) {
		const next = new Set(configSaving);
		next.add(instanceId);
		configSaving = next;
		try {
			await testPrint(instanceId);
			testPrintNotice = { ...testPrintNotice, [instanceId]: { ok: true, text: 'Testdruck rausgeschickt.' } };
			await load();
		} catch (err) {
			testPrintNotice = {
				...testPrintNotice,
				[instanceId]: { ok: false, text: friendlyError(err, 'Testdruck fehlgeschlagen') }
			};
		} finally {
			const cleared = new Set(configSaving);
			cleared.delete(instanceId);
			configSaving = cleared;
		}
	}

	let expandedQueue = $state<string | null>(null);
	let queueJobs = $state<QueuedPrintJob[]>([]);
	let queueLoading = $state(false);
	let queueError = $state<string | null>(null);
	let ackingJobs = $state(new Set<string>());
	let queuePollTimer: ReturnType<typeof setInterval> | null = null;

	async function refreshQueue(instanceId: string) {
		try {
			queueJobs = await fetchNextPrintJobs(instanceId);
			queueError = null;
		} catch (err) {
			queueError = friendlyError(err, 'Warteschlange konnte nicht geladen werden');
		} finally {
			queueLoading = false;
		}
	}

	function toggleQueue(instanceId: string) {
		if (queuePollTimer) {
			clearInterval(queuePollTimer);
			queuePollTimer = null;
		}
		if (expandedQueue === instanceId) {
			expandedQueue = null;
			queueJobs = [];
			return;
		}
		expandedQueue = instanceId;
		queueJobs = [];
		queueLoading = true;
		queueError = null;
		refreshQueue(instanceId);
		queuePollTimer = setInterval(() => refreshQueue(instanceId), 4000);
	}

	async function ackJob(jobId: string) {
		const next = new Set(ackingJobs);
		next.add(jobId);
		ackingJobs = next;
		try {
			await ackPrintJob(jobId);
			queueJobs = queueJobs.filter((j) => j.id !== jobId);
		} catch (err) {
			queueError = friendlyError(err, 'Druck-Job konnte nicht bestätigt werden');
		} finally {
			const cleared = new Set(ackingJobs);
			cleared.delete(jobId);
			ackingJobs = cleared;
		}
	}

	async function load() {
		loading = true;
		try {
			instances = await fetchPrintInstances();
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Drucker konnten nicht geladen werden');
		} finally {
			loading = false;
		}
	}

	load();
	loadAgents();

	onDestroy(() => {
		if (queuePollTimer) clearInterval(queuePollTimer);
	});

	async function addInstance() {
		const name = newInstanceName.trim();
		if (!name) return;
		try {
			const created = await createPrintInstance(name);
			instances = [...instances, created].sort((a, b) => a.name.localeCompare(b.name, 'de'));
			newInstanceName = '';
		} catch (err) {
			error = friendlyError(err, 'Drucker konnte nicht angelegt werden');
		}
	}

	async function removeInstance(id: string) {
		if (!confirm('Diesen Drucker wirklich entfernen? Zugeordnete Stationen verlieren dadurch ihre Zuordnung.')) return;
		try {
			await deletePrintInstance(id);
			instances = instances.filter((i) => i.id !== id);
			for (const station of catalog.stations) {
				if (station.printInstanceId === id) catalog.setStationPrintInstance(station.id, null);
			}
			if (expandedQueue === id) toggleQueue(id);
		} catch (err) {
			error = friendlyError(err, 'Drucker konnte nicht gelöscht werden');
		}
	}

	async function assign(stationId: string, event: Event) {
		const value = (event.target as HTMLSelectElement).value;
		const printInstanceId = value === '' ? null : value;
		const next = new Set(saving);
		next.add(stationId);
		saving = next;
		try {
			await assignStationPrinter(stationId, printInstanceId);
			catalog.setStationPrintInstance(stationId, printInstanceId);
		} catch (err) {
			error = friendlyError(err, 'Zuordnung konnte nicht gespeichert werden');
		} finally {
			const cleared = new Set(saving);
			cleared.delete(stationId);
			saving = cleared;
		}
	}

	/**
	 * Abholschein-Druck an der POS-Kasse (Ebene 11, hands-on gemeldet,
	 * 2026-08-10: "Per option in der verwaltung soll es auf jedenfall
	 * möglich sein, dass an der POS-Kasse direkt die Abholscheine gedruckt
	 * werden können ... Bei der druckerzuordnugn sollte dann der POS
	 * Kassendrucker auch mit auftauchen"). Bewusst HIER auf der Drucker-Seite
	 * statt auf der Event-Einstellungsseite -- inhaltlich gehört die Frage
	 * "welcher Drucker bekommt was" zur bestehenden Drucker-Zuordnung
	 * darunter, nicht zu den Ja/Nein-Schaltern dort. Modus 'pro_station'
	 * braucht keine eigene Zuordnung -- nutzt die Drucker, die den
	 * Ausgabestellen unten ohnehin schon zugewiesen sind.
	 */
	let posEvent = $state<AdminEvent | null>(null);
	let posSaving = $state(false);
	let posError = $state<string | null>(null);

	async function loadPosKasseSettings() {
		try {
			posEvent = await fetchEvent();
		} catch (err) {
			posError = friendlyError(err, 'POS-Kasse-Einstellungen konnten nicht geladen werden');
		}
	}
	loadPosKasseSettings();

	async function savePosKasseSettings(patch: Partial<Pick<AdminEvent, 'posKasseReceiptMode' | 'posKassePrintInstanceId'>>) {
		if (!posEvent) return;
		const previous = posEvent;
		posEvent = { ...posEvent, ...patch };
		posSaving = true;
		posError = null;
		try {
			// `...rest` statt jedes Feld einzeln (dieselbe Regressionsklasse wie
			// beim Event-Formular, siehe dortiger Kommentar) -- robust gegen jedes
			// künftige neue Event-Feld, das diese Seite nicht selbst kennt.
			const { id, ...rest } = posEvent;
			await saveEvent(rest);
		} catch (err) {
			posEvent = previous;
			posError = friendlyError(err, 'POS-Kasse-Einstellungen konnten nicht gespeichert werden');
		} finally {
			posSaving = false;
		}
	}
	import OeffentlicheDemoGesperrt from '$lib/components/OeffentlicheDemoGesperrt.svelte';

	let gesperrt = $derived(catalog.eventSettings.publicDemoEnabled);
</script>

<svelte:head>
	<title>Verwaltung · Drucker</title>
</svelte:head>

{#if gesperrt}
	<OeffentlicheDemoGesperrt />
{:else}

<section>
	<h2>Drucker</h2>
	<p class="hint">
		Ein Drucker (unten "Instanz" genannt) kann von mehreren Ausgabestellen gemeinsam genutzt werden -- weist einfach
		mehreren Stationen denselben Drucker zu.
	</p>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if loading}
		<Loading />
	{:else}
		<ul class="instance-list">
			{#each instances as instance (instance.id)}
				<li class="instance-item" class:expanded={expandedQueue === instance.id}>
					<div class="instance-row">
						<span>{instance.name}</span>
						<div class="instance-actions">
							<button class="queue-toggle" onclick={() => toggleQueue(instance.id)}>
								{expandedQueue === instance.id ? 'Warteschlange ausblenden' : 'Warteschlange anzeigen'}
							</button>
							<button class="remove" onclick={() => removeInstance(instance.id)} aria-label="Drucker entfernen">✕</button>
						</div>
					</div>

					<div class="transport">
						<label class="transport-field">
							<span>Anbindung</span>
							<select
								value={instance.transport}
								disabled={configSaving.has(instance.id)}
								onchange={(e) => changeTransport(instance, (e.target as HTMLSelectElement).value as PrintTransport)}
							>
								<option value="manual">Nur Warteschlange (hier bestätigen)</option>
								<option value="network">Netzwerkdrucker (Server druckt direkt)</option>
								<option value="agent">Lokaler Druck-Agent (USB)</option>
							</select>
						</label>

						{#if instance.transport === 'network'}
							<label class="transport-field host">
								<span>Adresse</span>
								<input
									type="text"
									placeholder="192.168.1.50"
									value={instance.host ?? ''}
									disabled={configSaving.has(instance.id)}
									onchange={(e) => changeHostPort(instance, (e.target as HTMLInputElement).value, instance.port)}
								/>
							</label>
							<label class="transport-field port">
								<span>Port</span>
								<input
									type="number"
									value={instance.port ?? DEFAULT_PRINTER_PORT}
									disabled={configSaving.has(instance.id)}
									onchange={(e) => changeHostPort(instance, instance.host, Number((e.target as HTMLInputElement).value))}
								/>
							</label>
							<button
								class="test-print"
								disabled={configSaving.has(instance.id) || !instance.host}
								onclick={() => runTestPrint(instance.id)}
							>
								Testdruck
							</button>
						{/if}
					</div>

					{#if instance.transport === 'network' && instance.host && instance.addressConfirmedAt === null}
						<!-- Adresse ungeprüft (Migration 0039). Steht typischerweise
						     nach einem Festprofil hier: Die Adresse stammt dann vom
						     LETZTEN Ort und ist eine Vermutung. Ein erfolgreicher
						     Testdruck ist der Beweis, dass sie hier stimmt -- und
						     genau er räumt diesen Hinweis weg. -->
						<p class="adresse-ungeprueft">
							Adresse noch nicht bestätigt — mit <strong>Testdruck</strong> prüfen, ob sie an diesem Ort
							stimmt.
						</p>
					{/if}

					<p class="printer-status">
						{#if instance.transport === 'agent'}
							<span class="status-label">Wartet auf einen lokalen Agenten.</span>
						{/if}
						{#if instance.lastError}
							<span class="status-error">Letzter Fehler: {instance.lastError}</span>
						{:else if instance.lastSeenAt}
							<span class="status-ok">Zuletzt aktiv: {formatSince(instance.lastSeenAt)}</span>
						{:else if instance.transport !== 'manual'}
							<span class="status-label">Noch kein Lebenszeichen.</span>
						{/if}
						{#if instance.pendingJobs > 0}
							<span class="status-pending">{instance.pendingJobs} wartend</span>
						{/if}
						{#if instance.expiredJobs > 0}
							<!-- Sichtbar machen, was NICHT gedruckt wurde: stillschweigend
							     verworfene Bons wären schlimmer als gar kein Schutz. Der
							     Nachdruck an der Station holt sie bei Bedarf zurück. -->
							<span class="status-expired" title="Zu alt zum Drucken (älter als 30 Minuten) — nicht gedruckt, aber nicht verloren. Über „Nachdruck“ an der Ausgabestelle wieder einreihbar.">
								{instance.expiredJobs} zu alt, nicht gedruckt
							</span>
						{/if}
						{#if testPrintNotice[instance.id]}
							<span class:status-error={!testPrintNotice[instance.id].ok} class:status-ok={testPrintNotice[instance.id].ok}>
								{testPrintNotice[instance.id].text}
							</span>
						{/if}
					</p>
					{#if expandedQueue === instance.id}
						<div class="queue">
							{#if queueError}
								<p class="error">{queueError}</p>
							{/if}
							{#if queueLoading}
								<Loading />
							{:else if queueJobs.length === 0}
								<p class="muted">Nichts in der Warteschlange.</p>
							{:else}
								<ul class="job-list">
									{#each queueJobs as job (job.id)}
										<li class="job">
											<pre class="job-preview">{job.preview}</pre>
											<button
												class="ack"
												disabled={ackingJobs.has(job.id)}
												onclick={() => ackJob(job.id)}
											>
												als gedruckt bestätigen
											</button>
										</li>
									{/each}
								</ul>
							{/if}
							<p class="hint queue-hint">
								Aktualisiert sich automatisch alle paar Sekunden.
								{#if instance.transport === 'network'}
									Bei einem Netzwerkdrucker arbeitet der Server die Warteschlange selbst ab -- was hier steht, ist noch
									nicht gedruckt (z. B. weil der Drucker aus ist). "Bestätigen" verwirft den Job von Hand.
								{:else if instance.transport === 'agent'}
									Diese Jobs holt der lokale Druck-Agent ab.
								{:else}
									Bei dieser Anbindung ist "bestätigen" der einzige Weg, einen Job aus der Warteschlange zu entfernen.
								{/if}
							</p>
						</div>
					{/if}
				</li>
			{/each}
			{#if instances.length === 0}
				<li class="muted">Noch kein Drucker angelegt.</li>
			{/if}
		</ul>

		<form class="add-instance" onsubmit={(e) => (e.preventDefault(), addInstance())}>
			<input type="text" placeholder="Name, z. B. „Theke-Drucker“" bind:value={newInstanceName} />
			<button type="submit">Hinzufügen</button>
		</form>
	{/if}
</section>

<!-- Lokale Druck-Agenten (Ebene 8, Stufe 2) -- nur relevant, wenn mindestens
     ein Drucker auf "Lokaler Druck-Agent" steht; sonst wäre es ein Abschnitt
     ohne Aufgabe. -->
{#if instances.some((i) => i.transport === 'agent') || agents.length > 0}
	<section>
		<h2>Druck-Agenten</h2>
		<p class="hint">
			Für Drucker mit der Anbindung „Lokaler Druck-Agent“: ein kleines Programm auf dem Rechner, an dem der Drucker hängt
			(Windows oder Linux). Es holt die Bons ab und gibt sie an das Drucksystem weiter — ein Agent kann dabei mehrere
			Drucker gleichzeitig bedienen.
		</p>

		{#if agentError}
			<p class="error">{agentError}</p>
		{/if}

		<ul class="agent-list">
			{#each agents as agent (agent.id)}
				<li class="agent-item">
					<span class="agent-name">{agent.name}</span>
					{#if agent.lastSeenAt}
						<span class="status-ok">aktiv · zuletzt {formatSince(agent.lastSeenAt)}</span>
					{:else}
						<span class="status-label">noch kein Abruf — läuft der Agent schon?</span>
					{/if}
					<button class="remove" onclick={() => removeAgent(agent.id)} aria-label="Agent entfernen">✕</button>
				</li>
			{/each}
			{#if agents.length === 0}
				<li class="muted">Noch kein Agent gekoppelt.</li>
			{/if}
		</ul>

		{#if pairing}
			<div class="pairing">
				<p class="pairing-label">Diesen Code am Agenten eingeben:</p>
				<p class="pairing-code">{pairing.code}</p>
				<p class="hint">
					Gültig bis {new Date(pairing.expiresAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} und
					nur einmal verwendbar. Am Zielrechner im Ordner <code>apps/print-agent</code>:
					<code>npm run setup</code>
				</p>
			</div>
		{:else}
			<button class="pairing-start" onclick={newPairingCode}>Agent koppeln</button>
		{/if}
	</section>
{/if}

<section>
	<h2>Zuordnung je Ausgabestelle</h2>
	{#if !catalog.loaded}
		<Loading />
	{:else}
		{#if unassignedStations.length > 0}
			<!-- Nur wenn es überhaupt Drucker gibt: ohne angelegte Instanz ist
			     "kein Drucker" der einzig mögliche Zustand, die Warnung wäre
			     dann reines Rauschen. Sind welche da, ist eine leere Zuordnung
			     dagegen fast immer ein Versehen -- die Bons dieser Ausgabestelle
			     kommen nirgends heraus, und das fällt erst im Betrieb auf, wenn
			     jemand vor dem Drucker steht und wartet. -->
			<p class="assign-warning">
				⚠ {unassignedStations.length === 1
					? 'Eine Ausgabestelle hat'
					: `${unassignedStations.length} Ausgabestellen haben`} keinen Drucker:
				<strong>{unassignedStations.map((s) => s.name).join(', ')}</strong>. Dort wird nichts gedruckt.
			</p>
		{/if}
		<ul class="station-list">
			{#each catalog.stations as station (station.id)}
				<li class:unassigned={instances.length > 0 && station.bonMode !== 'kein' && !station.printInstanceId}>
					<span class="station-name">
						{station.name}
						{#if station.bonMode === 'kein'}
							<!-- Sichtbar machen, warum hier bewusst kein Drucker steht --
							     sonst sieht es wie eine vergessene Zuordnung aus. -->
							<span class="digital-only">rein digital, kein Bon</span>
						{/if}
					</span>
					<select value={station.printInstanceId ?? ''} onchange={(e) => assign(station.id, e)} disabled={saving.has(station.id)}>
						<option value="">Kein Drucker</option>
						{#each instances as instance (instance.id)}
							<option value={instance.id}>{instance.name}</option>
						{/each}
					</select>
				</li>
			{/each}
		</ul>
	{/if}
</section>

{#if catalog.eventSettings.direktverkaufEnabled}
	<section>
		<h2>POS-Kasse (Abholscheine)</h2>
		<p class="hint">
			Druckt beim Kassieren an der POS-Kasse sofort Abholscheine -- unabhängig davon, wann eine Station eine Position
			später als fertig markiert.
		</p>

		{#if posError}
			<p class="error">{posError}</p>
		{/if}

		{#if !posEvent}
			<Loading />
		{:else}
			<div class="pos-kasse-settings">
				<label class="pos-field">
					<span>Modus</span>
					<select
						value={posEvent.posKasseReceiptMode}
						disabled={posSaving}
						onchange={(e) =>
							savePosKasseSettings({
								posKasseReceiptMode: (e.target as HTMLSelectElement).value as AdminEvent['posKasseReceiptMode']
							})}
					>
						<option value="aus">Aus</option>
						<option value="pro_station">Ein Bon pro Ausgabestelle</option>
						<option value="einzelbon">Ein Sammelbon</option>
					</select>
				</label>

				{#if posEvent.posKasseReceiptMode !== 'aus'}
					<label class="pos-field">
						<span>POS-Kassendrucker</span>
						<select
							value={posEvent.posKassePrintInstanceId ?? ''}
							disabled={posSaving}
							onchange={(e) => {
								const value = (e.target as HTMLSelectElement).value;
								savePosKasseSettings({ posKassePrintInstanceId: value === '' ? null : value });
							}}
						>
							<option value="">Kein Drucker</option>
							{#each instances as instance (instance.id)}
								<option value={instance.id}>{instance.name}</option>
							{/each}
						</select>
					</label>
					{#if !posEvent.posKassePrintInstanceId}
						<p class="pos-hint warn">
							{posEvent.posKasseReceiptMode === 'pro_station'
								? 'Ohne Drucker werden keine Abholscheine gedruckt.'
								: 'Ohne Drucker wird kein Sammelbon gedruckt.'}
						</p>
					{:else if posEvent.posKasseReceiptMode === 'pro_station'}
						<p class="pos-hint">
							Alle Einzelzettel (einer pro betroffener Ausgabestelle) kommen an diesem einen Drucker heraus -- die
							Ausgabestellen selbst bekommen dabei keinen eigenen Abholschein, sondern drucken wie gewohnt nur
							ihren normalen Arbeitsbon beim Fertigmarkieren.
						</p>
					{/if}
				{/if}
			</div>
		{/if}
	</section>
{/if}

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

	.instance-list,
	.station-list {
		list-style: none;
		margin: 0 0 var(--space-3);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.station-list li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	/* Betroffene Zeile mitmarkieren, nicht nur oben sammeln -- sonst muss man
	   den Namen aus der Warnung in der Liste erst wiederfinden. */
	.station-list li.unassigned {
		border-color: var(--color-warn);
	}

	.digital-only {
		margin-left: var(--space-2);
		color: var(--color-text-muted);
		font-size: 0.85em;
		font-weight: 400;
	}

	.assign-warning {
		margin: 0 0 var(--space-3);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-warn);
		border-radius: var(--radius-sm);
		/* Eigene Hintergrundvariante statt Transparenz: die Token bringen für
		   den dunklen Modus einen eigenen Wert mit, ein aufgehellter Warnton
		   wäre dort zu grell. */
		background: var(--color-warn-bg);
		color: var(--color-text);
	}

	.instance-item {
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.instance-item.expanded {
		border-color: var(--color-accent);
	}

	.instance-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}

	.instance-actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.queue-toggle {
		border: 1px solid var(--color-border);
		background: none;
		border-radius: var(--radius-sm);
		padding: 0.3em 0.7em;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--color-accent);
		cursor: pointer;
		min-height: 2.2em;
	}

	.transport {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: var(--space-2);
		margin-top: var(--space-2);
	}

	.transport-field {
		display: flex;
		flex-direction: column;
		gap: 0.2em;
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.transport-field select,
	.transport-field input {
		font-size: 0.9rem;
		padding: 0.35em 0.5em;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-text);
		min-height: 2.2em;
	}

	.transport-field.host input {
		width: 11em;
	}

	.transport-field.port input {
		width: 6em;
	}

	.test-print {
		border: 1px solid var(--color-border);
		background: none;
		border-radius: var(--radius-sm);
		padding: 0.35em 0.8em;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--color-accent);
		cursor: pointer;
		min-height: 2.2em;
	}

	.test-print:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	/* Deutlich, aber kein Alarm: Eine unbestätigte Adresse ist der
	   Normalzustand direkt nach dem Aufbau, kein Fehler. */
	.adresse-ungeprueft {
		margin: var(--space-2) 0 0;
		padding: var(--space-2) var(--space-3);
		border-left: 3px solid var(--color-warn);
		background: var(--color-warn-bg);
		color: var(--color-warn);
		font-size: 0.85rem;
		font-weight: 600;
	}

	.printer-status {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin: var(--space-2) 0 0;
		font-size: 0.8rem;
	}

	.printer-status:empty {
		display: none;
	}

	.status-label {
		color: var(--color-text-muted);
	}

	.status-ok {
		color: var(--color-ok);
	}

	.status-error {
		color: var(--color-crit);
	}

	.status-pending {
		color: var(--color-text-muted);
	}

	/* Warnfarbe, nicht Fehlerfarbe: nichts ist kaputt, aber es ist etwas
	   liegengeblieben, das jemand bewerten sollte. */
	.status-expired {
		color: var(--color-warn);
	}

	.agent-list {
		list-style: none;
		margin: 0 0 var(--space-3);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.agent-item {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		font-size: 0.9rem;
	}

	.agent-name {
		font-weight: 600;
		flex: 1;
	}

	.pairing {
		padding: var(--space-3);
		border: 2px dashed var(--color-accent);
		border-radius: var(--radius-sm);
		background: var(--color-accent-soft);
	}

	.pairing-label {
		margin: 0 0 0.2em;
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	/* Der Code wird von einem Bildschirm abgetippt -- gross, einzeln stehend
	   und weit gesperrt, damit Zeichen nicht verschmelzen. */
	.pairing-code {
		margin: 0 0 var(--space-2);
		font-family: var(--font-mono, ui-monospace, monospace);
		font-size: 2rem;
		font-weight: 700;
		letter-spacing: 0.35em;
		color: var(--color-accent);
	}

	.pairing-start {
		border: 1px solid var(--color-accent);
		background: none;
		color: var(--color-accent);
		border-radius: var(--radius-sm);
		padding: 0.4em 0.9em;
		font-size: 0.9rem;
		font-weight: 600;
		cursor: pointer;
		min-height: var(--tap-min);
	}

	.queue {
		margin-top: var(--space-3);
		padding-top: var(--space-3);
		border-top: 1px dashed var(--color-border);
	}

	.job-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.job {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-2);
		background: var(--color-bg);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.job-preview {
		margin: 0;
		font-family: monospace;
		font-size: 0.8rem;
		white-space: pre-wrap;
		word-break: break-word;
	}

	.ack {
		align-self: flex-start;
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-radius: var(--radius-sm);
		padding: 0.4em 0.8em;
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
		min-height: var(--tap-min);
	}

	.queue-hint {
		margin: var(--space-2) 0 0;
	}

	.station-name {
		font-weight: 600;
	}

	.remove {
		border: none;
		background: none;
		color: var(--color-crit);
		font-weight: 700;
		cursor: pointer;
		min-height: var(--tap-min);
		min-width: var(--tap-min);
	}

	.add-instance {
		display: flex;
		gap: var(--space-2);
	}

	.add-instance input {
		flex: 1;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.add-instance button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}

	select {
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
	}

	.pos-kasse-settings {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		max-width: 20rem;
	}

	.pos-field {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.pos-hint {
		margin: calc(var(--space-2) * -1) 0 0;
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.pos-hint.warn {
		color: var(--color-warn);
	}
</style>
