<script lang="ts">
	import { onDestroy } from 'svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import {
		ackPrintJob,
		assignStationPrinter,
		createPrintInstance,
		deletePrintInstance,
		fetchNextPrintJobs,
		fetchPrintInstances,
		type PrintInstance,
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
	 * Warteschlangen-Vorschau je Drucker (hands-on gemeldet, 2026-08-05:
	 * "wie sehe ich die Vorschau der Bons?") -- immer nur EIN Drucker
	 * gleichzeitig aufgeklappt, dessen Warteschlange dann pollt (dieselbe
	 * Route, die auch ein echter Druck-Client abfragen würde, siehe
	 * printing.ts). Solange es keinen echten lokalen Druck-Client gibt (siehe
	 * docs/architecture.md), ist "bestätigen" hier zugleich der einzige Weg,
	 * die Warteschlange abzuarbeiten.
	 */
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
</script>

<svelte:head>
	<title>Verwaltung · Drucker</title>
</svelte:head>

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
		<p class="muted">Lädt…</p>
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
					{#if expandedQueue === instance.id}
						<div class="queue">
							{#if queueError}
								<p class="error">{queueError}</p>
							{/if}
							{#if queueLoading}
								<p class="muted">Lädt…</p>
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
								Aktualisiert sich automatisch alle paar Sekunden. Solange es noch keinen echten Druck-Client gibt (nur
								Software-Vorschau, siehe Architekturdoku), ist "bestätigen" der einzige Weg, einen Job aus der
								Warteschlange zu entfernen.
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

<section>
	<h2>Zuordnung je Ausgabestelle</h2>
	{#if !catalog.loaded}
		<p class="muted">Lädt…</p>
	{:else}
		<ul class="station-list">
			{#each catalog.stations as station (station.id)}
				<li>
					<span class="station-name">{station.name}</span>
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
</style>
