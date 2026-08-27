<script lang="ts">
	import {
		clearDeviceRole,
		fetchDevices,
		fetchStationsAdmin,
		setDeviceRole,
		type AdminDevice,
		type AdminDeviceZuordnung,
		type AdminStation
	} from '$lib/admin/api';
	import Loading from '$lib/components/Loading.svelte';
	import { deviceId, deviceName, setDeviceName } from '$lib/deviceId';
	import { friendlyError } from '$lib/friendlyError';
	import { startPolling } from '$lib/poll';
	import { subscribeToEvents } from '$lib/sse';

	/**
	 * Geräte-Übersicht (Ebene 11) -- der letzte fehlende Verwaltungsbereich.
	 * Ersetzt das alte OrderSprinter-Zusatztool "Spider".
	 *
	 * Beantwortet genau eine Frage, die im Festbetrieb sonst niemand
	 * beantworten kann: **arbeitet dieses Gerät noch mit?** Ein ausgefallenes
	 * Tablet an einer Ausgabestelle merkt man sonst erst daran, dass dort
	 * nichts mehr fertig wird -- und dann sucht man den Fehler zuerst im
	 * Ablauf statt am Gerät.
	 *
	 * Die Liste kommt aus den offenen SSE-Verbindungen (Server:
	 * devices/registry.ts), es gibt keine Geräte-Tabelle und keine An-/
	 * Abmeldung: im Zelt meldet sich kein Gerät ab, es geht aus oder verliert
	 * WLAN.
	 */
	const rollenLabel: Record<AdminDevice['rolle'], string> = {
		bedienung: 'Bedienung',
		station: 'Ausgabestelle',
		kasse: 'POS-Kasse',
		verwaltung: 'Verwaltung',
		unbekannt: 'unbekannt'
	};

	let devices = $state<AdminDevice[]>([]);
	/**
	 * Zugeordnete Geräte, die gerade nicht verbunden sind. Beim Aufbau ist das
	 * der wichtigere Teil der Liste ("das Küchen-Tablet fehlt noch") -- eine
	 * Übersicht, die nur zeigt, was ohnehin schon läuft, hilft dabei nicht.
	 */
	let zugeordnetOffline = $state<AdminDeviceZuordnung[]>([]);
	let stationen = $state<AdminStation[]>([]);
	let error = $state<string | null>(null);
	let geladen = $state(false);
	/** Gerät, dessen Zuordnung gerade gespeichert wird -- sperrt nur dessen Auswahlfeld. */
	let speichert = $state<string | null>(null);

	async function load() {
		try {
			const daten = await fetchDevices();
			devices = daten.devices;
			zugeordnetOffline = daten.zugeordnetOffline;
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Geräte konnten nicht geladen werden');
		} finally {
			geladen = true;
		}
	}

	async function stationenLaden() {
		try {
			stationen = await fetchStationsAdmin();
		} catch {
			// Ohne Stationsliste bleibt die Zuordnung eben ungenutzt -- die
			// Übersicht selbst ist wichtiger und soll dafür nicht ausfallen.
		}
	}

	/**
	 * Zuordnung setzen oder lösen. Der Name kommt aus dem, was das Gerät über
	 * sich sagt -- so steht in der Übersicht auch dann etwas Sprechendes, wenn
	 * das Gerät gerade aus ist und niemand mehr weiß, welches "Gerät 4f2a" das
	 * war.
	 */
	async function zuordnen(geraet: { id: string; name: string | null }, stationId: string) {
		speichert = geraet.id;
		try {
			if (stationId) {
				await setDeviceRole(geraet.id, { role: 'station', stationId, name: geraet.name });
			} else {
				await clearDeviceRole(geraet.id);
			}
			await load();
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Zuordnung konnte nicht gespeichert werden');
		} finally {
			speichert = null;
		}
	}

	function stationsName(id: string | null): string {
		return stationen.find((s) => s.id === id)?.name ?? 'unbekannte Ausgabestelle';
	}

	load();
	stationenLaden();
	// Ein Gerät, das gerade weggeht, meldet das über den Ereigniskanal --
	// dazu ein ruhiger Takt als Netz für verpasste Ereignisse und für die
	// mitlaufende "zuletzt gesehen"-Zeit.
	$effect(() => startPolling(load, 10000));
	$effect(() =>
		subscribeToEvents((event) => {
			if (event.type === 'devices') load();
		})
	);

	let jetzt = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => (jetzt = Date.now()), 5000);
		return () => clearInterval(timer);
	});

	function dauer(ms: number): string {
		const sekunden = Math.max(0, Math.round(ms / 1000));
		if (sekunden < 60) return `${sekunden} s`;
		const minuten = Math.round(sekunden / 60);
		if (minuten < 60) return `${minuten} min`;
		return `${Math.round(minuten / 60)} h`;
	}

	let eigeneId = $derived(deviceId());
	let eigenerName = $state(deviceName() ?? '');
	let namensHinweis = $state(false);

	function nameSpeichern() {
		setDeviceName(eigenerName);
		namensHinweis = true;
		setTimeout(() => (namensHinweis = false), 3000);
	}

	let onlineAnzahl = $derived(devices.filter((g) => g.online).length);
</script>

<h2>Geräte</h2>
<p class="hint">
	Wer gerade mit dem Server verbunden ist. Die Liste entsteht aus den laufenden Verbindungen — ein Gerät verschwindet
	von selbst, wenn es ausgeht oder das WLAN verliert, und bleibt danach noch eine Weile mit Zeitstempel stehen.
</p>
<p class="hint">
	Ein Gerät kann fest einer Ausgabestelle zugeordnet werden. Es geht beim Einschalten dann direkt dorthin, statt dass
	beim Aufbau an jedem Display jemand durch die Liste tippt — und die Zuordnung wandert mit dem Festprofil ans nächste
	Fest mit. Voraussetzung ist, dass das Gerät einmal angemeldet wurde; die Anmeldung bleibt darauf. Eine andere
	Ausgabestelle wählt man dort jederzeit über Menü → „Andere Ausgabestelle wählen".
</p>

{#if error}
	<p class="error">{error}</p>
{/if}

{#if geladen && devices.length === 0}
	<p class="empty">Kein Gerät verbunden.</p>
{:else if devices.length > 0}
	<p class="summary">{onlineAnzahl} von {devices.length} {devices.length === 1 ? 'Gerät' : 'Geräten'} online.</p>
	<ul class="devices">
		{#each devices as geraet (geraet.id)}
			<!-- Kennung am Element: Zwei Geräte können denselben Namen tragen
			     (dieselbe Person meldet sich am Ersatztablet an) -- ohne sie
			     ist eine Zeile nicht eindeutig benennbar, weder beim Suchen
			     noch im Test. -->
			<li data-geraet={geraet.id} class:offline={!geraet.online} class:eigenes={geraet.id === eigeneId}>
				<div class="zeile">
					<span class="punkt" class:an={geraet.online} aria-hidden="true"></span>
					<span class="haupt">
						<span class="name">
							{geraet.name ?? geraet.zugewiesenerName ?? 'Ohne Namen'}
							{#if geraet.id === eigeneId}<span class="marker">dieses Gerät</span>{/if}
						</span>
						<span class="meta">
							{rollenLabel[geraet.rolle]}
							{#if geraet.plattform}
								· {geraet.plattform}
							{/if}
							{#if geraet.verbindungen > 1}
								· {geraet.verbindungen} Fenster
							{/if}
							·
							{#if geraet.online}
								seit {dauer(jetzt - (geraet.verbundenSeit ?? jetzt))} verbunden
							{:else}
								zuletzt vor {dauer(jetzt - geraet.zuletztGesehen)}
							{/if}
						</span>
					</span>
					<span class="status">{geraet.online ? 'online' : 'weg'}</span>
				</div>
				{#if stationen.length > 0}
					<label class="zuordnung">
						<span>Feste Ausgabestelle</span>
						<select
							value={geraet.stationId ?? ''}
							disabled={speichert === geraet.id}
							onchange={(e) => zuordnen(geraet, e.currentTarget.value)}
						>
							<option value="">— keine —</option>
							{#each stationen as station (station.id)}
								<option value={station.id}>{station.name}</option>
							{/each}
						</select>
					</label>
				{/if}
			</li>
		{/each}
	</ul>
{:else}
	<Loading />
{/if}

{#if zugeordnetOffline.length > 0}
	<section class="fehlend">
		<h3>Zugeordnet, aber nicht da</h3>
		<p class="hint">
			Diese Geräte haben eine feste Ausgabestelle, sind aber gerade nicht verbunden. Beim Aufbau ist das die
			eigentliche Checkliste: Was hier steht, fehlt noch.
		</p>
		<!-- Eigene Klasse statt `.devices`: Das ist eine ANDERE Liste (was fehlt,
		     nicht wer da ist). Über denselben Namen zählten Tests und Blick
		     beides zusammen. -->
		<ul class="zuordnungen">
			{#each zugeordnetOffline as zuordnung (zuordnung.deviceId)}
				<li class="offline">
					<div class="zeile">
						<span class="punkt" aria-hidden="true"></span>
						<span class="haupt">
							<span class="name">{zuordnung.name ?? 'Ohne Namen'}</span>
							<span class="meta">{stationsName(zuordnung.stationId)}</span>
						</span>
						<button
							class="loesen"
							disabled={speichert === zuordnung.deviceId}
							onclick={() => zuordnen({ id: zuordnung.deviceId, name: zuordnung.name }, '')}
						>
							Zuordnung lösen
						</button>
					</div>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<section class="eigenes-geraet">
	<h3>Name dieses Geräts</h3>
	<p class="hint">
		Ohne eigenen Namen steht hier das angemeldete Personal, dazu Gerät und Browser. Ein fester Name („Theke links“,
		„Küche“) ist dann sinnvoll, wenn dasselbe Gerät immer am selben Platz steht — er bleibt auf dem Gerät und hat sonst
		keine Wirkung.
	</p>
	<div class="namensfeld">
		<input type="text" bind:value={eigenerName} placeholder="z. B. Theke links" aria-label="Gerätename" />
		<button onclick={nameSpeichern}>Speichern</button>
	</div>
	{#if namensHinweis}
		<p class="gespeichert">Gespeichert — wirkt beim nächsten Verbindungsaufbau.</p>
	{/if}
</section>

<style>
	h2 {
		margin: 0 0 var(--space-2);
		font-size: 1.1rem;
	}

	h3 {
		margin: 0 0 var(--space-1);
		font-size: 1rem;
	}

	.hint,
	.empty,
	.summary,
	.gespeichert {
		margin: 0 0 var(--space-3);
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.error {
		margin: 0 0 var(--space-3);
		color: var(--color-crit);
		font-weight: 600;
	}

	.devices,
	.zuordnungen {
		list-style: none;
		margin: 0 0 var(--space-5);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	li {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
	}

	.zeile {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}

	/* Zuordnung eine Zeile tiefer statt daneben: Auf einem Handy wäre die
	   Auswahl neben Name und Status nicht mehr treffsicher zu tippen. */
	.zuordnung {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.zuordnung select {
		flex: 1;
		min-width: 0;
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
	}

	.loesen {
		flex-shrink: 0;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: 0.8rem;
		cursor: pointer;
	}

	.fehlend {
		border-top: 1px solid var(--color-border);
		padding-top: var(--space-4);
		margin-bottom: var(--space-5);
	}

	li.offline {
		opacity: 0.7;
		border-style: dashed;
	}

	li.eigenes {
		border-color: var(--color-accent);
	}

	/* Farbe UND Wort: im Zelt bei Sonne ist ein Punkt allein nicht lesbar. */
	.punkt {
		flex-shrink: 0;
		width: 0.7rem;
		height: 0.7rem;
		border-radius: 999px;
		background: var(--color-text-muted);
	}

	.punkt.an {
		background: var(--color-ok);
	}

	.haupt {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
	}

	.name {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.marker {
		margin-left: var(--space-2);
		font-size: 0.7rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		color: var(--color-accent);
	}

	.meta {
		font-size: 0.78rem;
		color: var(--color-text-muted);
	}

	.status {
		flex-shrink: 0;
		font-size: 0.78rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		color: var(--color-text-muted);
	}

	li:not(.offline) .status {
		color: var(--color-ok);
	}

	.eigenes-geraet {
		border-top: 1px solid var(--color-border);
		padding-top: var(--space-4);
	}

	.namensfeld {
		display: flex;
		gap: var(--space-2);
	}

	.namensfeld input {
		flex: 1;
		min-width: 0;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
	}

	.namensfeld button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius);
		border: 1px solid transparent;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
</style>
