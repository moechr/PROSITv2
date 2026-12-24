<script lang="ts">
	import FeldKopf from '$lib/components/admin/FeldKopf.svelte';
	import DruckFehlerHilfe from '$lib/components/DruckFehlerHilfe.svelte';
	import Seitenkopf from '$lib/components/admin/Seitenkopf.svelte';
	import { t, uhrzeit } from '$lib/i18n/index.svelte';
	import { onDestroy } from 'svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { clockSync } from '$lib/clockSync.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import {
		ackPrintJob,
		assignStationPrinter,
		clearDeviceQueue,
		createPrintInstance,
		deleteWaitingJobs,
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
			agentError = friendlyError(err, t('drucker.agentenLadenFehler'));
		}
	}

	async function newPairingCode() {
		try {
			pairing = await createPairingCode();
			agentError = null;
		} catch (err) {
			agentError = friendlyError(err, t('drucker.kopplungscodeFehler'));
		}
	}

	async function removeAgent(id: string) {
		if (!confirm(t('drucker.agentEntfernenFrage'))) return;
		try {
			await deletePrintAgent(id);
			agents = agents.filter((a) => a.id !== id);
		} catch (err) {
			agentError = friendlyError(err, t('drucker.agentEntfernenFehler'));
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
		if (seconds < 60) return t('zeit.geradeEben');
		const minutes = Math.round(seconds / 60);
		if (minutes < 60) return t('zeit.vorMinuten', { minuten: minutes });
		return t('zeit.vorStunden', { stunden: Math.round(minutes / 60) });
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
			error = friendlyError(err, t('drucker.einstellungenFehler'));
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
			testPrintNotice = { ...testPrintNotice, [instanceId]: { ok: true, text: t('drucker.testdruckRaus') } };
			await load();
		} catch (err) {
			testPrintNotice = {
				...testPrintNotice,
				[instanceId]: { ok: false, text: friendlyError(err, t('drucker.testdruckFehler')) }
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
			queueError = friendlyError(err, t('drucker.warteschlangeFehler'));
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
			queueError = friendlyError(err, t('drucker.jobBestaetigenFehler'));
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
			error = friendlyError(err, t('drucker.ladenFehler'));
		} finally {
			loading = false;
		}
	}

	/**
	 * Nur die Betriebszahlen nachziehen: Eine gerade umgestellte Anbindung
	 * (Netzwerk gewählt, Adresse noch leer) steht nur hier und darf dabei
	 * nicht verloren gehen.
	 */
	async function refreshCounts(): Promise<void> {
		const frisch = new Map((await fetchPrintInstances()).map((i) => [i.id, i]));
		instances = instances.map((i) => {
			const neu = frisch.get(i.id);
			if (!neu) return i;
			const { pendingJobs, expiredJobs, geraetJobs, geraetLeeren, lastError, lastErrorAt, lastSeenAt } = neu;
			return { ...i, pendingJobs, expiredJobs, geraetJobs, geraetLeeren, lastError, lastErrorAt, lastSeenAt };
		});
	}

	// Während der Agent leert, zügig nachsehen; sonst reicht ein ruhiger Takt.
	let leerenLaeuft = $derived(instances.some((i) => i.geraetLeeren?.stand === 'laeuft'));
	$effect(() => {
		const timer = setInterval(() => refreshCounts().catch(() => {}), leerenLaeuft ? 3000 : 15_000);
		return () => clearInterval(timer);
	});

	let aufraeumen = $state(new Set<string>());
	let aufraeumFehler = $state<Record<string, string>>({});

	/** Klammer um beide Löschwege: frische Zahlen, Rückfrage, Sperre gegen Doppeltipp, Fehler am Drucker. */
	async function mitAufraeumen(id: string, fehlertext: string, tun: () => Promise<void>) {
		if (aufraeumen.has(id)) return;
		aufraeumen = new Set([...aufraeumen, id]);
		const { [id]: _alt, ...rest } = aufraeumFehler;
		aufraeumFehler = rest;
		try {
			await tun();
		} catch (err) {
			aufraeumFehler = { ...aufraeumFehler, [id]: friendlyError(err, fehlertext) };
		} finally {
			aufraeumen = new Set([...aufraeumen].filter((x) => x !== id));
		}
	}

	function deleteWaiting(id: string) {
		return mitAufraeumen(id, t('drucker.wartendeLoeschenFehler'), async () => {
			// Zeitpunkt VOR dem Nachladen: Was danach eingereiht wird, stand
			// nicht in der Rückfrage und bleibt deshalb stehen.
			const bis = clockSync.now();
			await refreshCounts();
			const drucker = instances.find((i) => i.id === id);
			const anzahl = (drucker?.pendingJobs ?? 0) + (drucker?.expiredJobs ?? 0);
			if (!drucker || anzahl === 0) return;
			if (!confirm(t('drucker.wartendeLoeschenFrage', { anzahl, name: drucker.name }))) return;
			await deleteWaitingJobs(id, bis);
			await refreshCounts();
			if (expandedQueue === id) await refreshQueue(id);
		});
	}

	function clearDevice(id: string) {
		return mitAufraeumen(id, t('drucker.geraetLeerenFehler'), async () => {
			await refreshCounts();
			const drucker = instances.find((i) => i.id === id);
			if (!drucker?.geraetJobs) return;
			if (!confirm(t('drucker.geraetLeerenFrage', { anzahl: drucker.geraetJobs, name: drucker.name }))) return;
			await clearDeviceQueue(id);
			await refreshCounts();
		});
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
			error = friendlyError(err, t('drucker.anlegenFehler'));
		}
	}

	async function removeInstance(id: string) {
		if (!confirm(t('drucker.entfernenFrage'))) return;
		try {
			await deletePrintInstance(id);
			instances = instances.filter((i) => i.id !== id);
			for (const station of catalog.stations) {
				if (station.printInstanceId === id) catalog.setStationPrintInstance(station.id, null);
			}
			if (expandedQueue === id) toggleQueue(id);
		} catch (err) {
			error = friendlyError(err, t('drucker.loeschenFehler'));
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
			error = friendlyError(err, t('drucker.zuordnungFehler'));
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
			posError = friendlyError(err, t('drucker.posLadenFehler'));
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
			posError = friendlyError(err, t('drucker.posSpeichernFehler'));
		} finally {
			posSaving = false;
		}
	}
	import OeffentlicheDemoGesperrt from '$lib/components/OeffentlicheDemoGesperrt.svelte';

	let gesperrt = $derived(catalog.eventSettings.publicDemoEnabled);
</script>

<svelte:head>
	<title>{t('drucker.seitentitel')}</title>
</svelte:head>

{#if gesperrt}
	<OeffentlicheDemoGesperrt />
{:else}

<section>
	<Seitenkopf titel={t('drucker.titel')}>
		<p>
			{t('drucker.hinweis')}
		</p>
	</Seitenkopf>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if loading}
		<Loading />
	{:else}
		<ul class="instance-list">
			{#each instances as instance (instance.id)}
				{@const testFehler = testPrintNotice[instance.id]?.ok === false ? testPrintNotice[instance.id].text : null}
				<li
					class="instance-item"
					class:expanded={expandedQueue === instance.id}
					class:hat-fehler={!!instance.lastError || !!testFehler}
				>
					<div class="instance-row">
						<span>{instance.name}</span>
						<div class="instance-actions">
							<button class="queue-toggle" onclick={() => toggleQueue(instance.id)}>
								{expandedQueue === instance.id ? t('drucker.warteschlangeAusblenden') : t('drucker.warteschlangeAnzeigen')}
							</button>
							<button class="remove" onclick={() => removeInstance(instance.id)} aria-label={t('drucker.entfernen')}>✕</button>
						</div>
					</div>

					<div class="transport">
						<label class="transport-field">
							<span>{t('drucker.anbindung')}</span>
							<select
								value={instance.transport}
								disabled={configSaving.has(instance.id)}
								onchange={(e) => changeTransport(instance, (e.target as HTMLSelectElement).value as PrintTransport)}
							>
								<option value="manual">{t('drucker.nurWarteschlange')}</option>
								<option value="network">{t('drucker.netzwerk')}</option>
								<option value="agent">{t('drucker.agentUsb')}</option>
							</select>
						</label>

						{#if instance.transport === 'network'}
							<label class="transport-field host">
								<span>{t('drucker.adresse')}</span>
								<input
									type="text"
									placeholder="192.168.1.50"
									value={instance.host ?? ''}
									disabled={configSaving.has(instance.id)}
									onchange={(e) => changeHostPort(instance, (e.target as HTMLInputElement).value, instance.port)}
								/>
							</label>
							<label class="transport-field port">
								<span>{t('drucker.port')}</span>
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
								{t('drucker.testdruck')}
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
							{t('drucker.adresseUngeprueft')} <strong>{t('drucker.testdruck')}</strong>
							{t('drucker.adresseUngeprueftRest')}
						</p>
					{/if}

					<p class="printer-status">
						{#if instance.transport === 'agent'}
							<span class="status-label">{t('drucker.wartetAufAgent')}</span>
						{/if}
						{#if instance.lastError}
							<!-- Fehler steht im roten Kasten darunter. -->
						{:else if instance.lastSeenAt}
							<span class="status-ok">{t('drucker.zuletztAktiv', { seit: formatSince(instance.lastSeenAt) })}</span>
						{:else if instance.transport !== 'manual'}
							<span class="status-label">{t('drucker.keinLebenszeichen')}</span>
						{/if}
						{#if instance.pendingJobs > 0}
							<span class="status-pending">{t('drucker.wartend', { anzahl: instance.pendingJobs })}</span>
						{/if}
						{#if instance.expiredJobs > 0}
							<!-- Sichtbar machen, was NICHT gedruckt wurde: stillschweigend
							     verworfene Bons wären schlimmer als gar kein Schutz. Der
							     Nachdruck an der Station holt sie bei Bedarf zurück. -->
							<span class="status-expired" title={t('drucker.zuAltTitel')}>
								{t('drucker.zuAlt', { anzahl: instance.expiredJobs })}
							</span>
						{/if}
						{#if instance.geraetJobs}
							<span class="status-expired">{t('drucker.imGeraet', { anzahl: instance.geraetJobs })}</span>
						{/if}
						{#if testPrintNotice[instance.id]?.ok}
							<span class="status-ok">{testPrintNotice[instance.id].text}</span>
						{/if}
					</p>
					<!-- Festhängende Bons loswerden: einmal hier im Server, einmal in der
					     Warteschlange des Rechners, an dem der Drucker hängt. -->
					{#if instance.pendingJobs + instance.expiredJobs > 0 || instance.geraetJobs || instance.geraetLeeren || aufraeumFehler[instance.id]}
						<div class="aufraeumen">
							{#if instance.pendingJobs + instance.expiredJobs > 0}
								<button class="loeschen" disabled={aufraeumen.has(instance.id)} onclick={() => deleteWaiting(instance.id)}>
									{t('drucker.wartendeLoeschen', { anzahl: instance.pendingJobs + instance.expiredJobs })}
								</button>
							{/if}
							{#if instance.geraetJobs && instance.geraetLeeren?.stand !== 'laeuft'}
								<button class="loeschen" disabled={aufraeumen.has(instance.id)} onclick={() => clearDevice(instance.id)}>
									{t('drucker.geraetLeeren', { anzahl: instance.geraetJobs })}
								</button>
							{/if}
							{#if instance.geraetLeeren}
								{@const leeren = instance.geraetLeeren}
								<span class="leeren-stand" role="status">
									{#if leeren.stand === 'laeuft'}
										{t('drucker.geraetLeerenLaeuft')}
									{:else if leeren.stand === 'keine_antwort'}
										{t('drucker.geraetLeerenKeineAntwort')}
									{:else if leeren.uebrig > 0 || leeren.fehler}
										{t('drucker.geraetLeerenRest', {
											entfernt: leeren.entfernt,
											uebrig: leeren.uebrig,
											fehler: leeren.fehler
										})}
									{:else}
										{t('drucker.geraetLeerenFertig', { entfernt: leeren.entfernt })}
									{/if}
								</span>
								{#if leeren.stand === 'fertig' && leeren.fehler}
									<DruckFehlerHilfe fehler={leeren.fehler} />
								{/if}
							{/if}
							{#if aufraeumFehler[instance.id]}
								<span class="leeren-stand status-error" role="alert">{aufraeumFehler[instance.id]}</span>
							{/if}
						</div>
					{/if}
					<!-- Druckfehler als roter Kasten (gewünscht 2026-12-16: "den Fehler
					     besser kennzeichnen, sonst geht das unter"), gleiche Optik wie
					     der Druckerhinweis an der Ausgabestelle. Rohmeldung zum
					     Nachschlagen, darunter die Erklärung aus druckFehler.ts. -->
					{#if instance.lastError || testFehler}
						<div class="druck-fehler" role="alert">
							<strong class="druck-fehler-titel">
								<span aria-hidden="true">⚠</span>
								{instance.lastError ? t('drucker.druckFehlerTitel') : t('drucker.testdruckFehler')}
							</strong>
							{#if instance.lastError}
								<span class="status-error">{t('drucker.letzterFehler', { fehler: instance.lastError })}</span>
							{/if}
							{#if testFehler}
								<span class="status-error">{testFehler}</span>
							{/if}
							<DruckFehlerHilfe fehler={instance.lastError ?? testFehler} />
						</div>
					{/if}
					{#if expandedQueue === instance.id}
						<div class="queue">
							{#if queueError}
								<p class="error">{queueError}</p>
							{/if}
							{#if queueLoading}
								<Loading />
							{:else if queueJobs.length === 0}
								<p class="muted">{t('drucker.nichtsInWarteschlange')}</p>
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
												{t('drucker.alsGedrucktBestaetigen')}
											</button>
										</li>
									{/each}
								</ul>
							{/if}
							<p class="hint queue-hint">
								{t('drucker.aktualisiertSich')}
								{#if instance.transport === 'network'}
									{t('drucker.hinweisNetzwerk')}
								{:else if instance.transport === 'agent'}
									{t('drucker.hinweisAgent')}
								{:else}
									{t('drucker.hinweisManuell')}
								{/if}
							</p>
						</div>
					{/if}
				</li>
			{/each}
			{#if instances.length === 0}
				<li class="muted">{t('drucker.nochKeiner')}</li>
			{/if}
		</ul>

		<form class="add-instance" onsubmit={(e) => (e.preventDefault(), addInstance())}>
			<input type="text" placeholder={t('drucker.namePlatzhalter')} aria-label={t('event.name')} bind:value={newInstanceName} />
			<button type="submit">{t('verwaltung.hinzufuegen')}</button>
		</form>
	{/if}
</section>

<!-- Lokale Druck-Agenten (Ebene 8, Stufe 2) -- nur relevant, wenn mindestens
     ein Drucker auf "Lokaler Druck-Agent" steht; sonst wäre es ein Abschnitt
     ohne Aufgabe. -->
{#if instances.some((i) => i.transport === 'agent') || agents.length > 0}
	<section>
		<FeldKopf abschnitt={t('drucker.agenten')} hilfe={t('drucker.agentenHinweis')}><h2 class="im-kopf">{t('drucker.agenten')}</h2></FeldKopf>

		{#if agentError}
			<p class="error">{agentError}</p>
		{/if}

		<ul class="agent-list">
			{#each agents as agent (agent.id)}
				<li class="agent-item">
					<span class="agent-name">{agent.name}</span>
					{#if agent.lastSeenAt}
						<span class="status-ok">{t('drucker.agentAktiv', { seit: formatSince(agent.lastSeenAt) })}</span>
					{:else}
						<span class="status-label">{t('drucker.nochKeinAbruf')}</span>
					{/if}
					<button class="remove" onclick={() => removeAgent(agent.id)} aria-label={t('drucker.agentEntfernen')}>✕</button>
				</li>
			{/each}
			{#if agents.length === 0}
				<li class="muted">{t('drucker.keinAgent')}</li>
			{/if}
		</ul>

		{#if pairing}
			<div class="pairing">
				<p class="pairing-label">{t('drucker.codeEingeben')}</p>
				<p class="pairing-code">{pairing.code}</p>
				<p class="hint">
					{t('drucker.gueltigBis', { zeit: uhrzeit(pairing.expiresAt) })} <code>apps/print-agent</code>:
					<code>npm run setup</code>
				</p>
			</div>
		{:else}
			<button class="pairing-start" onclick={newPairingCode}>{t('drucker.agentKoppeln')}</button>
		{/if}
	</section>
{/if}

<section>
	<h2>{t('drucker.zuordnungTitel')}</h2>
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
				⚠ {t('drucker.ohneDruckerStationen', { anzahl: unassignedStations.length })}
				<strong>{unassignedStations.map((s) => s.name).join(', ')}</strong>. {t('drucker.dortNichts')}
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
							<span class="digital-only">{t('drucker.reinDigital')}</span>
						{/if}
					</span>
					<select value={station.printInstanceId ?? ''} onchange={(e) => assign(station.id, e)} disabled={saving.has(station.id)}>
						<option value="">{t('verwaltung.keinDrucker')}</option>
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
		<FeldKopf abschnitt={t('drucker.posTitel')} hilfe={t('drucker.posHinweis')}><h2 class="im-kopf">{t('drucker.posTitel')}</h2></FeldKopf>

		{#if posError}
			<p class="error">{posError}</p>
		{/if}

		{#if !posEvent}
			<Loading />
		{:else}
			<div class="pos-kasse-settings">
				<label class="pos-field">
					<span>{t('verwaltung.modus')}</span>
					<select
						value={posEvent.posKasseReceiptMode}
						disabled={posSaving}
						onchange={(e) =>
							savePosKasseSettings({
								posKasseReceiptMode: (e.target as HTMLSelectElement).value as AdminEvent['posKasseReceiptMode']
							})}
					>
						<option value="aus">{t('verwaltung.aus')}</option>
						<option value="pro_station">{t('drucker.proStation')}</option>
						<option value="einzelbon">{t('drucker.sammelbon')}</option>
					</select>
				</label>

				{#if posEvent.posKasseReceiptMode !== 'aus'}
					<label class="pos-field">
						<span>{t('drucker.posDrucker')}</span>
						<select
							value={posEvent.posKassePrintInstanceId ?? ''}
							disabled={posSaving}
							onchange={(e) => {
								const value = (e.target as HTMLSelectElement).value;
								savePosKasseSettings({ posKassePrintInstanceId: value === '' ? null : value });
							}}
						>
							<option value="">{t('verwaltung.keinDrucker')}</option>
							{#each instances as instance (instance.id)}
								<option value={instance.id}>{instance.name}</option>
							{/each}
						</select>
					</label>
					{#if !posEvent.posKassePrintInstanceId}
						<p class="pos-hint warn">
							{posEvent.posKasseReceiptMode === 'pro_station'
								? t('drucker.ohneDruckerKeineAbholscheine')
								: t('drucker.ohneDruckerKeinSammelbon')}
						</p>
					{:else if posEvent.posKasseReceiptMode === 'pro_station'}
						<p class="pos-hint">
							{t('drucker.posEinzelzettel')}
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

	h2.im-kopf {
		margin: 0;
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

	.aufraeumen {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		margin-top: var(--space-2);
	}

	.loeschen {
		border: 1px solid var(--color-crit);
		background: none;
		color: var(--color-crit);
		border-radius: var(--radius-sm);
		padding: 0.4em 0.8em;
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
		min-height: var(--tap-min);
	}

	.loeschen:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.leeren-stand {
		font-size: 0.85rem;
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

	.instance-item.hat-fehler {
		border: 2px solid var(--color-crit);
	}

	.druck-fehler {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin-top: var(--space-2);
		padding: var(--space-2) var(--space-3);
		border-left: 4px solid var(--color-crit);
		border-radius: var(--radius-sm);
		background: var(--color-crit-bg);
		font-size: 0.85rem;
	}

	.druck-fehler-titel {
		color: var(--color-crit);
		font-size: 0.95rem;
	}

	.druck-fehler .status-error {
		word-break: break-word;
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
