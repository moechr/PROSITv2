<script lang="ts">
	import { page } from '$app/stores';
	import { replaceState } from '$app/navigation';
	import StationOpenOrders from '$lib/components/StationOpenOrders.svelte';
	import StationSummary from '$lib/components/StationSummary.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import {
		fetchStationLines,
		printLine,
		printLinesBatch,
		setLineStatus,
		setLineStatusBatch,
		POLL_INTERVAL_MS,
		type PrintScope,
		type StationLine
	} from '$lib/orderstate/api';
	import { isOpen, type LineStatus } from '$lib/orderstate/orderStatus';
	import { startPolling } from '$lib/poll';
	import { subscribeToEvents } from '$lib/sse';

	let stationId = $derived($page.params.id ?? '');

	/**
	 * Beide Ansichten (Ebene 7): tischweise für die Essensausgabe, Gesamtübersicht
	 * für alle am Herd. Per URL wählbar, damit zwei getrennte Bildschirme jeweils
	 * ihre eigene Ansicht als Lesezeichen speichern können — nicht nur ein Toggle.
	 */
	type ViewMode = 'beide' | 'tische' | 'gesamt';

	let mode = $state<ViewMode>('beide');

	// Startwert aus der URL übernehmen (?ansicht=tische) und Änderungen zurückschreiben.
	$effect(() => {
		const fromUrl = $page.url.searchParams.get('ansicht');
		if (fromUrl === 'tische' || fromUrl === 'gesamt' || fromUrl === 'beide') {
			if (mode !== fromUrl) mode = fromUrl;
		}
	});

	function setMode(next: ViewMode) {
		mode = next;
		const url = new URL($page.url);
		url.searchParams.set('ansicht', next);
		replaceState(url, {});
	}

	// Uhrzeit für Wartezeiten, sekündlich.
	let now = $state(Date.now());

	// Sichtbares Signal bei einer neuen Bestellung (Ebene 7). Bewusst andere Farbe
	// als die Veraltet-Warnung, damit "neue Bestellung" nicht wie "Verbindung weg" wirkt.
	let flash = $state(false);
	let knownLineIds = new Set<string>();
	let initialized = false;

	let lines = $state<StationLine[]>([]);
	let loadError = $state<string | null>(null);

	async function reload() {
		if (!stationId) return;
		try {
			lines = await fetchStationLines(stationId);
			loadError = null;
		} catch (err) {
			loadError = friendlyError(err);
		}
	}

	// Kein eigenes `reload()` mehr direkt nach der Aktion (hands-on gemeldet,
	// 2026-08-04, HAR-Analyse): der Server löst nach jeder dieser Aktionen
	// ohnehin ein SSE-"orders"-Event aus, das über `subscribeToEvents` unten
	// auf DERSELBEN Seite ein zweites `reload()` auslöst -- jede einzelne
	// Bestätigung lud den kompletten (unbegrenzt wachsenden) Stations-
	// Snapshot dadurch zweimal neu. Bei vielen Bestätigungen kurz hintereinander
	// (ganze Warteschlange schnell abhaken) summierte sich das zu einem
	// gemessenen Burst von ~200 Ladungen à ~410 KB in wenigen Sekunden. Der
	// SSE-Push kommt schnell genug, um allein zu reichen; der Poll (oben)
	// bleibt als Fallback, falls SSE gerade kurz weg ist.
	async function handleSetStatus(lineId: string, status: LineStatus) {
		try {
			await setLineStatus(lineId, status);
		} catch (err) {
			// Ohne das hier würde ein Fetch-Fehler unsichtbar verpuffen — der Klick
			// hätte scheinbar "nichts gemacht", ohne dass irgendwas davon zu sehen wäre.
			loadError = friendlyError(err, 'Status konnte nicht gesetzt werden');
		}
	}

	async function handleSetStatusBatch(lineIds: string[], status: LineStatus) {
		try {
			await setLineStatusBatch(lineIds, status);
		} catch (err) {
			loadError = friendlyError(err, 'Status konnte nicht gesetzt werden');
		}
	}

	async function handlePrint(lineId: string, scope: PrintScope) {
		try {
			await printLine(lineId, scope);
		} catch (err) {
			loadError = friendlyError(err, 'Drucken fehlgeschlagen');
		}
	}

	async function handlePrintBatch(lineIds: string[], scope: PrintScope) {
		try {
			await printLinesBatch(lineIds, scope);
		} catch (err) {
			loadError = friendlyError(err, 'Drucken fehlgeschlagen');
		}
	}

	// SSE (Ebene 4) treibt die Aktualisierung nahezu in Echtzeit; das lange
	// Poll-Intervall bleibt als Fallback, falls die SSE-Verbindung dauerhaft
	// nicht zustande kommt (siehe orderstate/api.ts).
	$effect(() => startPolling(reload, POLL_INTERVAL_MS));
	$effect(() =>
		subscribeToEvents((event) => {
			if (event.type === 'orders') reload();
		})
	);

	let openLines = $derived(lines.filter(({ line }) => isOpen(line)));
	// 'fertig' und 'storniert' teilen sich die "erledigt/zuletzt passiert"-Sektion —
	// ein Storno bleibt sichtbar statt kommentarlos zu verschwinden (Ebene 1).
	//
	// Deckelung hier bewusst großzügig (Sicherheitsgrenze gegen unbegrenztes
	// Wachstum über ein langes Fest hinweg), NICHT die eigentliche "wie viele
	// zeigen wir an"-Grenze -- die sitzt gruppenbewusst in StationSummary
	// (`finishedGroups`). Ein reiner Zeilen-Cap hier hatte einen echten Bug:
	// ein Batch-Abschluss von z. B. 85 Einheiten teilt sich exakt denselben
	// finished_at (siehe printLines), aber ein Cap von 8 rohen Zeilen zeigte
	// (und erlaubte Zurückholen für) nur 8 der 85 Einheiten -- unsichtbar für
	// die übrigen 77, die serverseitig trotzdem als 'fertig' stehen blieben.
	let finishedLines = $derived(
		lines
			.filter(({ line }) => line.status === 'fertig' || line.status === 'storniert')
			.sort((a, b) => (b.line.finishedAt ?? b.line.cancelledAt ?? 0) - (a.line.finishedAt ?? a.line.cancelledAt ?? 0))
			.slice(0, 500)
	);

	$effect(() => {
		const current = new Set(openLines.map(({ line }) => line.lineId));

		if (!initialized) {
			knownLineIds = current;
			initialized = true;
			return;
		}

		let hasNew = false;
		for (const id of current) {
			if (!knownLineIds.has(id)) {
				hasNew = true;
				break;
			}
		}
		knownLineIds = current;

		if (hasNew) {
			flash = true;
			const timer = setTimeout(() => (flash = false), 2500);
			return () => clearTimeout(timer);
		}
	});

	// Veraltet-Warnung: noch simulierbar statt aus einer echten Verbindungs-
	// Totzeit abgeleitet — SSE liefert inzwischen `orders`/`menu`, aber noch
	// kein eigenes Lebenszeichen-Event, an dem sich "seit wann kein Kontakt
	// mehr" robust festmachen ließe (der reine Heartbeat-Kommentar im
	// EventSource-Stream ist für App-Code nicht sichtbar).
	let stale = $state(false);

	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});

	const modes: { id: ViewMode; label: string }[] = [
		{ id: 'beide', label: 'Beides' },
		{ id: 'tische', label: 'Nach Tisch' },
		{ id: 'gesamt', label: 'Gesamt' }
	];
</script>

<div class="station" class:stale class:flash>
	<header class="topbar">
		<h1>{catalog.loaded ? catalog.stationLabel(stationId) : 'Lädt…'}</h1>
		<div class="modeswitch">
			{#each modes as m (m.id)}
				<button class:active={mode === m.id} onclick={() => setMode(m.id)}>{m.label}</button>
			{/each}
		</div>
		<button class="stale-toggle" onclick={() => (stale = !stale)}>
			{stale ? 'Verbindung ok' : 'Abriss simulieren'}
		</button>
	</header>

	{#if stale}
		<p class="stale-banner">
			Keine frischen Daten seit über einer Minute — Anzeige könnte veraltet sein.
		</p>
	{/if}

	{#if loadError}
		<p class="stale-banner">{loadError}</p>
	{/if}

	<div class="columns" class:single={mode !== 'beide'}>
		{#if mode === 'beide' || mode === 'tische'}
			<section class="scroll-shadows">
				<StationOpenOrders open={openLines} {now} onPrint={handlePrint} onPrintBatch={handlePrintBatch} />
			</section>
		{/if}
		{#if mode === 'beide' || mode === 'gesamt'}
			<section class="scroll-shadows">
				<StationSummary
					open={openLines}
					finished={finishedLines}
					{now}
					interactive={mode !== 'gesamt'}
					onSetStatus={handleSetStatus}
					onSetStatusBatch={handleSetStatusBatch}
					onPrint={handlePrint}
					onPrintBatch={handlePrintBatch}
				/>
			</section>
		{/if}
	</div>
</div>

<style>
	.station {
		min-height: 100vh;
		transition: background-color 0.3s;
	}

	/* Veraltet: dauerhaft rot, solange das Problem besteht. */
	.station.stale {
		background: var(--color-crit-bg);
	}

	/* Neue Bestellung: kurzes Pulsieren in Akzentfarbe, klingt von selbst ab. */
	.station.flash {
		animation: pulse 0.6s ease-in-out 4;
	}

	@keyframes pulse {
		0%,
		100% {
			background-color: transparent;
		}
		50% {
			background-color: var(--color-accent-soft);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.station.flash {
			animation: none;
			outline: 4px solid var(--color-accent);
			outline-offset: -4px;
		}
	}

	.topbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--space-3);
		padding: var(--space-4);
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
	}

	.modeswitch {
		display: flex;
		gap: var(--space-1);
	}

	.modeswitch button {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.modeswitch button.active {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	.stale-toggle {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px dashed var(--color-border);
		background: transparent;
		font-size: 0.85rem;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.stale-banner {
		margin: 0 var(--space-4) var(--space-4);
		font-weight: 700;
		color: var(--color-crit);
	}

	.columns {
		display: grid;
		grid-template-columns: 1fr;
		gap: var(--space-5);
		padding: 0 var(--space-4) var(--space-4);
	}

	/*
	 * Ab hier (Stations-Displays, feste Querformat-Fläche laut architecture.md
	 * Ebene 7) bekommt jede Spalte eine eigene, feststehende Scroll-Höhe statt
	 * die ganze Seite scrollen zu lassen -- Voraussetzung für den
	 * Scroll-Schatten unten: er zeigt an, dass oberhalb noch etwas wartet, das
	 * man beim Scrollen sonst vergisst (hands-on gemeldet, 2026-08-04). Auf
	 * schmalen Bildschirmen (Handy-Testzugriff) bleibt bewusst die einfache
	 * Ganzseiten-Scroll ohne diesen Effekt -- die Stationsdisplays selbst
	 * laufen nie schmaler als diese Grenze.
	 */
	@media (min-width: 800px) {
		.station {
			height: 100vh;
			display: flex;
			flex-direction: column;
			overflow: hidden;
		}

		.columns {
			flex: 1;
			min-height: 0;
			overflow: hidden;
			grid-template-columns: 1fr 1fr;
		}

		.columns.single {
			grid-template-columns: 1fr;
			max-width: 46rem;
		}

		.columns section {
			min-height: 0;
			height: 100%;
			overflow-y: auto;
			/* Seiten-Hintergrund statt des scroll-shadows-Defaults (Sheet-Oberfläche
			   --color-surface) -- hier keine Karte auf der Seite, sondern die Seite
			   selbst scrollt. */
			--scroll-shadow-bg: var(--color-bg);
		}
	}
</style>
