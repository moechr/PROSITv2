<script lang="ts">
	import { fetchDevices, type AdminDevice } from '$lib/admin/api';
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
	let error = $state<string | null>(null);
	let geladen = $state(false);

	async function load() {
		try {
			devices = await fetchDevices();
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Geräte konnten nicht geladen werden');
		} finally {
			geladen = true;
		}
	}

	load();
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

{#if error}
	<p class="error">{error}</p>
{/if}

{#if geladen && devices.length === 0}
	<p class="empty">Kein Gerät verbunden.</p>
{:else if devices.length > 0}
	<p class="summary">{onlineAnzahl} von {devices.length} {devices.length === 1 ? 'Gerät' : 'Geräten'} online.</p>
	<ul class="devices">
		{#each devices as geraet (geraet.id)}
			<li class:offline={!geraet.online} class:eigenes={geraet.id === eigeneId}>
				<span class="punkt" class:an={geraet.online} aria-hidden="true"></span>
				<span class="haupt">
					<span class="name">
						{geraet.name ?? 'Ohne Namen'}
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
			</li>
		{/each}
	</ul>
{:else}
	<Loading />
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

	.devices {
		list-style: none;
		margin: 0 0 var(--space-5);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	li {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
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
