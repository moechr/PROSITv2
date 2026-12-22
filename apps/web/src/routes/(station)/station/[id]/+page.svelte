<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import type { TextSchluessel } from '$lib/i18n/de';
	import { get } from 'svelte/store';
	import { page } from '$app/stores';
	import { goto, replaceState } from '$app/navigation';
	import AppMenuButton from '$lib/components/AppMenuButton.svelte';
	import DruckFehlerHilfe from '$lib/components/DruckFehlerHilfe.svelte';
	import GridCubeSpinner from '$lib/components/GridCubeSpinner.svelte';
	import StationOpenOrders from '$lib/components/StationOpenOrders.svelte';
	import StationSummary from '$lib/components/StationSummary.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { clockSync } from '$lib/clockSync.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { stationsZeilenGesehen } from '$lib/messwerte';
	import {
		fetchStationLines,
		LineActionError,
		printLine,
		printLinesBatch,
		setLineStatus,
		setLineStatusBatch,
		POLL_INTERVAL_MS,
		SUPERVISION_STATION_ID,
		fetchStationPrinterStatus,
		reprintLine,
		reprintSince,
		type StationPrinterStatus,
		type PrintScope,
		type StationLine
	} from '$lib/orderstate/api';
	import { isOpen, type LineStatus, type ServerLine } from '$lib/orderstate/orderStatus';
	import { startPolling } from '$lib/poll';
	import { subscribeToEvents } from '$lib/sse';

	let stationId = $derived($page.params.id ?? '');
	/** Supervisions-Ansicht (Ebene 11, hands-on gemeldet, 2026-08-08): "alle" statt einer echten Stations-UUID -- siehe SUPERVISION_STATION_ID/fetchStationLines. */
	let supervision = $derived(stationId === SUPERVISION_STATION_ID);

	/**
	 * Nur noch zwei Ansichten (Ebene 7): Splitscreen (tischweise + Gesamtübersicht
	 * nebeneinander) oder die reine Kiosk-Gesamtübersicht. Die frühere dritte
	 * Option "Nach Tisch" (nur die tischweise Liste allein) ist raus (hands-on
	 * gemeldet, 2026-08-06: "die Nach Tisch Ansicht kann ganz raus") --
	 * `StationOpenOrders` selbst bleibt bestehen, nur der eigene Vollbild-Modus
	 * dafür ist weg, sie ist jetzt ausschließlich Teil von "Beides". Per URL
	 * wählbar, damit zwei getrennte Bildschirme jeweils ihre eigene Ansicht als
	 * Lesezeichen speichern können — nicht nur ein Toggle.
	 */
	type ViewMode = 'beide' | 'gesamt';

	function readModeFromUrl(url: URL): ViewMode | null {
		const fromUrl = url.searchParams.get('ansicht');
		return fromUrl === 'gesamt' || fromUrl === 'beide' ? fromUrl : null;
	}

	/**
	 * Startwert EINMALIG aus der URL übernehmen (?ansicht=gesamt), nicht als
	 * fortlaufend synchronisierender `$effect` (hands-on gemeldet,
	 * 2026-08-05: "Umschaltung ... funktioniert immer noch nicht", reproduziert
	 * und nachverfolgt per Debug-Logging): `replaceState()` unten aktualisiert
	 * den `$page`-Store aus `$app/stores` nicht rechtzeitig synchron -- ein
	 * Effekt, der `$page.url` als Abhängigkeit liest, sieht beim nächsten Lauf
	 * u. U. noch die ALTE URL und setzt `mode` sofort wieder zurück (sichtbar:
	 * Klick tut scheinbar nichts, erst ein Reload zeigt den neuen Modus). Ein
	 * echtes Zurückspiegeln ist ohnehin unnötig: `replaceState` (im Gegensatz
	 * zu `pushState`) erzeugt bewusst KEINEN Browser-Verlaufseintrag, "Vor/
	 * Zurück" hätte hier also nie zwischen Modi umgeschaltet — nur der
	 * Erstaufruf (Lesezeichen/Deep-Link) muss die URL lesen, danach ist die
	 * URL rein schreibend (siehe `setMode`).
	 */
	let mode = $state<ViewMode>(readModeFromUrl(get(page).url) ?? 'beide');

	function setMode(next: ViewMode) {
		mode = next;
		const url = new URL($page.url);
		url.searchParams.set('ansicht', next);
		replaceState(url, {});
	}

	/**
	 * Direkter Wechsel zu einer anderen Ausgabestelle (hands-on gemeldet,
	 * 2026-08-05): bisher ging das nur über den Umweg "zurück zur
	 * Stationsliste, dort erneut auswählen" -- an einem Gerät, das mehrere
	 * Stationen abdeckt (oder zum kurzen Reinschauen bei einer Nachbarstation),
	 * unnötig umständlich. Behält den gewählten Anzeigemodus (`?ansicht=`) über
	 * den Wechsel hinweg bei, da der eher am Bildschirm/Gerät hängt als an der
	 * konkreten Station.
	 */
	function switchStation(event: Event) {
		const newId = (event.target as HTMLSelectElement).value;
		if (!newId || newId === stationId) return;
		const url = new URL(`/station/${newId}`, window.location.href);
		url.searchParams.set('ansicht', mode);
		goto(url);
	}

	// Uhrzeit für Wartezeiten, sekündlich. clockSync.now() statt Date.now():
	// beide Werte, gegen die hier gerechnet wird (`orderedAt` für die
	// Wartezeit, `releasedAt` für das Änderungsfenster), kommen vom SERVER.
	// Geht die Uhr dieses Displays vor oder nach, wären alle Wartezeiten um
	// den Versatz verschoben -- und die Wartezeit steuert, was als Nächstes
	// gemacht wird. Beim Änderungsfenster wäre es mehr als eine Anzeige:
	// nachgehende Uhr -> die Ausgabe hält Positionen zurück, die längst frei
	// sind; vorgehende Uhr -> sie fängt etwas an, das die Bedienung noch
	// ändern darf.
	let now = $state(clockSync.now());

	// Sichtbares Signal bei einer neuen Bestellung (Ebene 7). Bewusst andere Farbe
	// als die Veraltet-Warnung, damit "neue Bestellung" nicht wie "Verbindung weg" wirkt.
	let flash = $state(false);
	let knownLineIds = new Set<string>();
	let initialized = false;

	let lines = $state<StationLine[]>([]);
	let loadError = $state<string | null>(null);
	/** Mindestens einmal erfolgreich geladen -- ohne das zeigte die leere Anfangsliste schon "Alles erledigt". */
	let geladen = $state(false);
	/** Vom Server mitgeteilt, siehe fetchStationLines -- "Verlauf der letzten X Stunden" bei "Zuletzt fertig". */
	let finishedHistoryHours = $state<number | null>(null);
	/** Ergänzende Zeilenobergrenze desselben Verlaufs, siehe fetchStationLines. */
	let finishedHistoryLimit = $state<number | null>(null);
	/** Offene Positionen, die der Server wegen seines Deckels nicht mitgeschickt hat, siehe fetchStationLines. */
	let openLinesHidden = $state(0);
	let openLinesLimit = $state<number | null>(null);

	/**
	 * Fehler direkt an der betroffenen Position statt nur im allgemeinen
	 * Banner oben (hands-on gemeldet, 2026-08-05, per HAR belegt: ein 409
	 * "bereits abgeschlossen" landete bisher nur als Banner, bei vielen
	 * offenen Positionen war nicht erkennbar, welche gemeint war). Läuft
	 * nach einer Weile von selbst ab, statt dauerhaft am Button zu kleben.
	 */
	const LINE_ERROR_TIMEOUT_MS = 6000;
	let lineErrors = $state(new Map<string, string>());

	function setLineError(lineId: string, message: string) {
		const next = new Map(lineErrors);
		next.set(lineId, message);
		lineErrors = next;
		setTimeout(() => {
			if (lineErrors.get(lineId) !== message) return; // inzwischen neuer Fehler oder schon gelöscht
			const cleared = new Map(lineErrors);
			cleared.delete(lineId);
			lineErrors = cleared;
		}, LINE_ERROR_TIMEOUT_MS);
	}

	/** lineId aus der Fehlerantwort, sonst (Netzwerkfehler ohne Antwort o. Ä.) die Zeile, auf die die Aktion selbst zielte. */
	function reportLineError(err: unknown, fallbackLineId: string, fallbackMessage: string) {
		const lineId = err instanceof LineActionError && err.lineId ? err.lineId : fallbackLineId;
		setLineError(lineId, friendlyError(err, fallbackMessage));
	}

	/**
	 * Druckerzustand dieser Ausgabestelle (hands-on gewünscht, 2026-08-10:
	 * "eine nachricht, wenn der drucker einen fehler hat der dann die
	 * wiederholung ermöglicht").
	 *
	 * Nötig, weil ein Druck schon als erfolgreich gilt, sobald das
	 * Betriebssystem den Auftrag angenommen hat -- bei ausgeschaltetem oder
	 * klemmendem Drucker fehlen die Bons still. Der lokale Druck-Agent
	 * erkennt das und meldet es; hier wird daraus eine Meldung, aus der sich
	 * der Nachdruck auslösen lässt.
	 */
	let printerStatus = $state<StationPrinterStatus | null>(null);
	let reprinting = $state(false);
	let reprintNotice = $state<string | null>(null);

	async function loadPrinterStatus() {
		if (!stationId || supervision) return;
		try {
			printerStatus = await fetchStationPrinterStatus(stationId);
		} catch {
			// Reine Zusatzinformation -- ein Fehler hier darf die Arbeitsansicht nicht stören.
		}
	}

	async function doReprint() {
		if (!printerStatus?.reprintSince) return;
		reprinting = true;
		try {
			const count = await reprintSince(printerStatus.id, printerStatus.reprintSince);
			reprintNotice = count === 0 ? t('station.nichtsNachzudrucken') : t('station.nachgedruckt', { anzahl: count });
			printerStatus = null;
		} catch (err) {
			reprintNotice = friendlyError(err, t('station.nachdruckFehler'));
		} finally {
			reprinting = false;
		}
	}

	/**
	 * `reloadSeq` sequenziert überlappende Aufrufe -- dieselbe Absicherung, die
	 * PaymentDialog.svelte schon hat, hier bei gedrosselter Verbindung real
	 * nachgemessen (2026-08-10): Poll und SSE-Nachladen überlappen, und ohne
	 * Sequenzierung gewinnt schlicht, wer zuerst ZURÜCKKOMMT, nicht wer zuletzt
	 * GESTARTET wurde. Konkret gesehen: ein noch vor dem Druck gestarteter
	 * Abruf kam erst danach zurück und schrieb die gerade abgeschlossene
	 * Position wieder als offen in die Liste -- sie blieb dann sekundenlang
	 * antippbar stehen, obwohl der Server sie längst abgeschlossen hatte.
	 */
	let reloadSeq = 0;
	async function reload() {
		if (!stationId) return;
		const seq = ++reloadSeq;
		try {
			const result = await fetchStationLines(stationId);
			if (seq !== reloadSeq) return; // inzwischen von einem neueren Abruf überholt
			lines = result.lines;
			stationsZeilenGesehen(
				result.lines.map((l) => ({
					lineId: l.line.lineId,
					sichtbarAb:
						l.line.orderedAt + (catalog.stations.find((s) => s.id === l.line.stationId)?.releaseDelaySeconds ?? 0) * 1000
				})),
				clockSync.now()
			);
			finishedHistoryHours = result.finishedHistoryHours;
			finishedHistoryLimit = result.finishedHistoryLimit;
			const geliefert = result.lines.filter((l) => l.line.status === 'offen' || l.line.status === 'in_arbeit').length;
			openLinesHidden = Math.max(0, (result.openLinesTotal ?? geliefert) - geliefert);
			openLinesLimit = result.openLinesLimit;
			loadError = null;
			geladen = true;
			void loadPrinterStatus();
		} catch (err) {
			if (seq !== reloadSeq) return;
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
			// Direkt an der Zeile statt nur im allgemeinen Banner — ohne das hier
			// würde ein Fetch-Fehler unsichtbar verpuffen, der Klick hätte
			// scheinbar "nichts gemacht", ohne erkennbar zu machen, welche
			// Position betroffen war.
			reportLineError(err, lineId, t('station.statusFehler'));
		}
	}

	async function handleSetStatusBatch(lineIds: string[], status: LineStatus) {
		try {
			await setLineStatusBatch(lineIds, status);
		} catch (err) {
			// Zusätzlich zum Banner (Batch als Ganzes gescheitert) die konkrete
			// Zeile markieren, falls der Server sie benennen konnte.
			loadError = friendlyError(err, t('station.statusFehler'));
			reportLineError(err, lineIds[0], t('station.statusFehler'));
		}
	}

	/**
	 * Meldet zurück, OB der Server den Abschluss bestätigt hat (hands-on
	 * gemeldet, 2026-08-10: "die gefahr ist nun, dass abgearbeitet wird obwohl
	 * gar keine verbindung zum server besteht"). `StationSummary` zieht eine
	 * angetippte Einheit sofort lokal ab, damit der nächste Tap die nächste
	 * trifft -- ohne diese Rückmeldung bliebe der Abzug auch dann stehen, wenn
	 * gar nichts ankam, und der Zähler liefe scheinbar sauber runter, während
	 * in Wirklichkeit nichts abgeschlossen wurde.
	 *
	 * Zusätzlich: ein Fehler OHNE Serverantwort (Netz weg, Zeitüberschreitung)
	 * kommt nicht nur an die Zeile, sondern auch ins Banner oben. Diese
	 * Ansicht hat bis heute keine echte Verbindungsanzeige (der frühere
	 * "Abriss simulieren"-Schalter war nie mehr als ein reiner
	 * Optik-Simulator, 2026-08-18 entfernt -- "das reicht in den Tests"), ein
	 * rein zeilenweiser Hinweis wäre beim schnellen Abarbeiten sonst leicht
	 * zu übersehen.
	 */
	async function handlePrint(lineId: string, scope: PrintScope): Promise<boolean> {
		try {
			await printLine(lineId, scope);
			return true;
		} catch (err) {
			reportLineError(err, lineId, t('station.druckenFehler'));
			if (!(err instanceof LineActionError)) loadError = friendlyError(err, t('station.druckenFehler'));
			return false;
		}
	}

	/**
	 * Bon einer bereits abgeschlossenen Position neu einreihen -- der Ausweg
	 * aus "nicht gedruckt" (hands-on gemeldet, 2026-08-11). `handlePrint`
	 * hilft dort nicht: das schließt ab und scheitert bei einer schon
	 * abgeschlossenen Position.
	 */
	async function handleReprintLine(lineId: string): Promise<boolean> {
		try {
			await reprintLine(lineId);
			await reload();
			return true;
		} catch (err) {
			reportLineError(err, lineId, t('station.nachdruckFehler'));
			if (!(err instanceof LineActionError)) loadError = friendlyError(err, t('station.nachdruckFehler'));
			return false;
		}
	}

	async function handlePrintBatch(lineIds: string[], scope: PrintScope): Promise<boolean> {
		try {
			await printLinesBatch(lineIds, scope);
			return true;
		} catch (err) {
			loadError = friendlyError(err, t('station.druckenFehler'));
			reportLineError(err, lineIds[0], t('station.druckenFehler'));
			return false;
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

	/**
	 * Unbedruckte, aber schon "fertig" abgeschlossene Positionen (hands-on
	 * gemeldet, 2026-08-07: "in der Ausgabeansicht sollen Elemente, die
	 * nicht gedruckt wurden, präsent bleiben. Das soll aber ein Setting
	 * werden") -- per `catalog.eventSettings.keepUnprintedVisible` (Default
	 * AUS, seit Ebene 11 Event-Einstellung in der Verwaltung statt
	 * geräte-lokal, siehe dortige Notiz zur Testphase) bleiben sie Teil von
	 * "Offene Bestellungen" statt sofort in "Zuletzt fertig" zu wandern, bis
	 * der zugehörige Druckauftrag wirklich durch ist (`printStatus === 'printed'`).
	 */
	function isUnprintedFinished(line: ServerLine): boolean {
		if (!catalog.eventSettings.keepUnprintedVisible) return false;
		if (line.status !== 'fertig' || line.printStatus === 'printed') return false;
		// Eine Ausgabestelle, die bewusst papierlos arbeitet (bonMode 'kein'),
		// erzeugt nie einen Bon -- dort wäre JEDE fertige Position dauerhaft
		// "noch nicht gedruckt" und die Liste würde nie wieder leer. Das ist
		// kein Rückstand, sondern die eingestellte Arbeitsweise.
		const station = catalog.stations.find((s) => s.id === line.stationId);
		return station?.bonMode !== 'kein';
	}

	/**
	 * Bons, die trotz abgeschlossener Position nicht auf Papier stehen (hands-on
	 * gemeldet, 2026-08-14: "gedruckt wurde auch nichts mehr aber in der
	 * stationsansicht wurden die bons abgearbeitet und sofort als gedruckt
	 * markiert").
	 *
	 * Das Abhaken setzt `printed_at` auf der Position -- das ist der
	 * Arbeitsschritt, nicht die Bestätigung des Druckers. Ob je Papier kam,
	 * steht allein in `printStatus`. Diese Zahl steht deshalb OBEN und nicht
	 * an der einzelnen Zeile: in der Kiosk-Ansicht und in der Spalte
	 * "Insgesamt" gibt es die einzelne Zeile gar nicht mehr, ein Rückstand war
	 * dort bisher unsichtbar.
	 *
	 * Bewusst unabhängig von `keepUnprintedVisible`: ob eine Position sichtbar
	 * BLEIBT, ist eine Anzeigeeinstellung -- dass ihr Bon fehlt, ist eine
	 * Tatsache.
	 */
	/**
	 * "Wartet noch" erst ab dieser Zeit seit dem Abhaken (hands-on gemeldet
	 * 2026-12-06, "das springen bei insgesamt herzustellen"): Bis ein Bon aus
	 * dem Drucker kommt, vergeht auch im Normalfall eine Sekunde oder zwei.
	 * Zeigte sich der Hinweis schon dann, erschien er bei JEDEM Abhaken kurz,
	 * schob die ganze Ansicht eine Zeile nach unten und gleich wieder zurück --
	 * mitten in die Liste, auf die gerade jemand tippt. Ein echter Rückstand
	 * ist nach wenigen Sekunden immer noch einer, und genau den soll der
	 * Hinweis melden. Gleiche Überlegung wie beim gestaffelten
	 * Verbindungsstreifen. Verfallene Bons zählen weiter sofort: Die kommen
	 * nie mehr.
	 */
	const DRUCK_WARTET_AB_MS = 8000;

	let ungedruckt = $derived.by(() => {
		let wartet = 0;
		let verfallen = 0;
		for (const { line } of lines) {
			if (line.status !== 'fertig') continue;
			if (line.printStatus === 'queued') {
				if (now - (line.finishedAt ?? 0) >= DRUCK_WARTET_AB_MS) wartet++;
			} else if (line.printStatus === 'expired') verfallen++;
		}
		return { wartet, verfallen };
	});

	let openLines = $derived(lines.filter(({ line }) => isOpen(line)));
	/** Dieselben unbedruckten "fertig"-Positionen, separat gereicht (siehe StationOpenOrders) -- nicht in `openLines` selbst gemischt, weil sie serverseitig bereits abgeschlossen sind und daher andere Aktionen (kein "Bon drucken" mehr) brauchen als eine echte offene Position. */
	let pendingPrintLines = $derived(lines.filter(({ line }) => isUnprintedFinished(line)));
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
			.filter(({ line }) => (line.status === 'fertig' || line.status === 'storniert') && !isUnprintedFinished(line))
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

	$effect(() => {
		const timer = setInterval(() => (now = clockSync.now()), 1000);
		return () => clearInterval(timer);
	});

	const modes: { id: ViewMode; label: TextSchluessel }[] = [
		{ id: 'beide', label: 'station.beides' },
		{ id: 'gesamt', label: 'station.gesamt' }
	];

	/**
	 * Auf schmalen Geräten passen die beiden Spalten von "Beides" nicht
	 * nebeneinander (hands-on gewünscht, 2026-08-13: "Bei mobilen Endgeräten
	 * soll zwischen der tischweisen Auswahl und der gruppierten Auswahl
	 * gewechselt werden können. sonst reicht die breite nicht"). Untereinander
	 * gestapelt waren sie zwar da, aber unbrauchbar: die zweite Liste begann
	 * erst nach der ganzen ersten, und beim Abarbeiten springt man ständig
	 * zwischen beiden.
	 *
	 * Deshalb auf schmalen Bildschirmen genau eine von beiden, mit
	 * vollflächigem Umschalter. Ab 800 px (die Stations-Displays laut Ebene 7)
	 * ändert sich nichts -- dort stehen weiterhin beide nebeneinander, und der
	 * Umschalter ist ausgeblendet.
	 */
	let mobileSpalte = $state<'tische' | 'gesamt'>('tische');
</script>

<div class="station" class:flash>
	<header class="topbar">
		<div class="title-group">
			<AppMenuButton />
			{#if catalog.loaded && catalog.stations.length > 1}
				<label class="station-switch">
					<span class="sr-only">{t('station.wechseln')}</span>
					<select value={stationId} onchange={switchStation}>
						{#each catalog.stations as s (s.id)}
							<option value={s.id}>{s.name}</option>
						{/each}
						<!-- Supervision (Ebene 11, hands-on gemeldet, 2026-08-08): alle
						     Stationen kombiniert, direkt aus dem Umschalter erreichbar wie
						     jede echte Station. -->
						<option value={SUPERVISION_STATION_ID}>{t('station.alleSupervision')}</option>
					</select>
					<svg class="chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="m6 9 6 6 6-6" />
					</svg>
				</label>
			{:else if supervision}
				<h1>{t('station.alleStationen')} <span class="supervision-tag">{t('station.supervision')}</span></h1>
			{:else}
				<h1>
					{#if catalog.loaded}
						{catalog.stationLabel(stationId)}
					{:else}
						<GridCubeSpinner /> {t('allgemein.laedt')}
					{/if}
				</h1>
			{/if}
		</div>
		<!-- Gleitendes Kissen statt eines reinen Segment-Rahmens (hands-on
		     gewünscht, 2026-09-02: "beides/gesamt auch als schöneren toggle
		     slider/button anlegen") -- exakt dasselbe Muster wie schon beim
		     Tischliste/Zahlenfeld-Umschalter (tables/+page.svelte, dort
		     ausführlich begründet), hier nur auf zwei kompakte statt volle
		     Breite angewandt: `role="tablist"`/`role="tab"` bleiben, nur das
		     `<span>` fürs Kissen ist neu. -->
		<div class="modeswitch" role="tablist" aria-label={t('station.ansicht')}>
			<span class="modeswitch-kissen" class:rechts={mode === 'gesamt'} aria-hidden="true"></span>
			{#each modes as m (m.id)}
				<button role="tab" aria-selected={mode === m.id} class:active={mode === m.id} onclick={() => setMode(m.id)}>{t(m.label)}</button>
			{/each}
		</div>
	</header>

	{#if loadError}
		<p class="stale-banner">{loadError}</p>
	{/if}

	<!-- Druckerproblem samt Nachdruck (hands-on gewünscht, 2026-08-10). Hier
	     und nicht in der Verwaltung, weil an der Ausgabe jemand steht, der
	     merkt, dass ein Bon fehlt -- und weil genau hier gleich weitergearbeitet
	     wird. Bewusst auffällig: die Bons gelten serverseitig längst als
	     gedruckt, es gibt sonst nichts, woran das auffiele. -->
	{#if printerStatus?.lastError}
		<div class="printer-alarm">
			<div class="printer-alarm-text">
				<strong>{t('station.druckerProblem', { name: printerStatus.name })}</strong>
				{printerStatus.lastError}
				<DruckFehlerHilfe fehler={printerStatus.lastError} />
				{#if printerStatus.affectedJobs > 0}
					<span class="printer-alarm-count">
						{t('station.alsGedruckt', { anzahl: printerStatus.affectedJobs })}
					</span>
				{/if}
			</div>
			{#if printerStatus.affectedJobs > 0}
				<button class="reprint" disabled={reprinting} onclick={doReprint}>
					{reprinting ? t('station.wirdEingereiht') : t('station.erneutDrucken', { anzahl: printerStatus.affectedJobs })}
				</button>
			{/if}
		</div>
	{/if}

	<!-- Rückstand auf dem Papier, unabhängig vom Drucker-Alarm oben: der meldet
	     sich nur, wenn ÜBERHAUPT jemand etwas meldet. Läuft gar kein Druck-Agent,
	     bleibt er stumm -- diese Zahl nicht. -->
	{#if ungedruckt.verfallen > 0 || ungedruckt.wartet > 0}
		<p class="unprinted-banner" class:kritisch={ungedruckt.verfallen > 0}>
			{#if ungedruckt.verfallen > 0}
				<strong>{t('station.nieGedruckt', { anzahl: ungedruckt.verfallen })}</strong>
				{t('station.nieGedrucktErklaerung')}
			{/if}
			{#if ungedruckt.wartet > 0}
				{t('station.wartenAufDrucker', { anzahl: ungedruckt.wartet })}
			{/if}
		</p>
	{/if}

	<!-- Der Server schickt je Station nur die ältesten Positionen (Lasttest
	     2026-10-29) -- ohne diesen Hinweis sähe ein Rückstand kleiner aus, als er ist. -->
	{#if openLinesHidden > 0}
		<p class="unprinted-banner">
			{t('station.weitereOffene', { anzahl: openLinesHidden, gezeigt: openLinesLimit ?? 0 })}
		</p>
	{/if}

	{#if reprintNotice}
		<p class="stale-banner">{reprintNotice}</p>
	{/if}

	{#if mode === 'beide'}
		<div class="spalten-umschalter" role="tablist" aria-label={t('station.sichtbareListe')}>
			<button
				role="tab"
				aria-selected={mobileSpalte === 'tische'}
				class:active={mobileSpalte === 'tische'}
				onclick={() => (mobileSpalte = 'tische')}
			>
				{t('station.nachTisch')}
			</button>
			<button
				role="tab"
				aria-selected={mobileSpalte === 'gesamt'}
				class:active={mobileSpalte === 'gesamt'}
				onclick={() => (mobileSpalte = 'gesamt')}
			>
				{t('station.insgesamt')}
			</button>
		</div>
	{/if}

	<div class="columns" class:kiosk={mode === 'gesamt'}>
		{#if mode === 'beide'}
			<section class:versteckt={mobileSpalte !== 'tische'}>
				<StationOpenOrders
				open={openLines}
				pendingPrint={pendingPrintLines}
				{now}
				{lineErrors}
				{supervision}
				onPrint={handlePrint}
				onPrintBatch={handlePrintBatch}
				onReprint={handleReprintLine}
			/>
			</section>
		{/if}
		{#if mode === 'beide' || mode === 'gesamt'}
			<section class:versteckt={mode === 'beide' && mobileSpalte !== 'gesamt'}>
				<StationSummary
					open={openLines}
					finished={finishedLines}
					{now}
					{lineErrors}
					{finishedHistoryHours}
					{finishedHistoryLimit}
					interactive={mode !== 'gesamt'}
					standVerlaesslich={geladen && !loadError}
					{supervision}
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

	/* "Alles erledigt" (StationSummary): die ganze Seite grün, nicht nur
	   das Panel -- sonst bliebe ein heller Rand um die grüne Fläche. */
	.station:has(:global(.panel.alles-erledigt)) {
		background: #1f7a3d;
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
		/* Menü-Icon sitzt hier drin (AppMenuButton, in .title-group) -- ohne
		   den Zuschlag liefe es auf einem iPhone unter Kerbe/Dynamic Island
		   (hands-on gemeldet, 2026-08-25, Fix betrifft den ganzen App-Rand,
		   nicht nur unten). */
		padding-top: calc(var(--space-4) + var(--safe-top));
	}

	/* Menü-Icon und Titel/Umschalter gehören zusammen an den linken Rand --
	   ohne eigenen Wrapper würde `justify-content: space-between` auf der
	   Topbar sie stattdessen als eigene, auseinandergezogene Blöcke
	   behandeln (Menü ganz links, Titel in der Mitte, Modus-Umschalter
	   rechts). */
	.title-group {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		/* Ohne das hier greift `.station-switch`s eigenes `min-width: 0`
		   nicht: Ein Flex-Item schrumpft nie unter die Inhaltsbreite seiner
		   KINDER, solange nicht JEDE Ebene der Kette selbst `min-width: 0`
		   setzt -- sonst bestimmt weiterhin der längste Stationsname (übers
		   native <select>) die Breite dieser ganzen Gruppe und schiebt die
		   Seite seitlich raus (Regression gefunden 2026-08-26, e2e
		   `ausgabe-mobil.spec.ts` schlug wieder fehl: 581px auf einem
		   390-px-Gerät -- derselbe 2026-08-05 schon einmal behobene Fall). */
		min-width: 0;
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
	}

	.supervision-tag {
		margin-left: 0.4em;
		padding: 0.15em 0.55em;
		border-radius: 999px;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-size: 0.65rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		vertical-align: middle;
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}

	/* Direkter Stationswechsel (hands-on gemeldet, 2026-08-05), sobald es mehr
	   als eine Ausgabestelle gibt (bei nur einer bleibt die schlichte
	   Überschrift, ein Umschalter mit einer einzigen Option wäre sinnlos).
	   Deutlich als Umschalter erkennbar statt wie reiner Text auszusehen
	   (hands-on gemeldet, 2026-08-05: "ausklappmenü ... noch besser sichtbar")
	   -- Rahmen, hinterlegte Fläche und ein eigener, größerer Pfeil statt nur
	   dem winzigen nativen Browser-Pfeil. */
	.station-switch {
		position: relative;
		display: inline-flex;
		align-items: center;
		/* Ohne diese Begrenzung wächst das Auswahlfeld mit dem längsten
		   Stationsnamen und schiebt die Seite auf einem Handy seitlich über
		   den Rand hinaus (gemessen: 393 px auf einem 390-px-Gerät). */
		max-width: 100%;
		min-width: 0;
	}

	.station-switch select {
		max-width: 100%;
	}

	.station-switch select {
		appearance: none;
		-webkit-appearance: none;
		margin: 0;
		padding: 0.35em 2.6em 0.35em 0.9em;
		border: 2px solid var(--color-accent);
		border-radius: var(--radius-sm);
		background: var(--color-accent-soft);
		font-family: inherit;
		font-size: 1.4rem;
		font-weight: 700;
		color: inherit;
		cursor: pointer;
		min-height: var(--tap-min);
	}

	.station-switch .chevron {
		position: absolute;
		right: 0.7em;
		color: var(--color-accent);
		pointer-events: none;
	}

	/* Ein zusammenhängender Segment-Schalter statt drei einzelner Pillen mit
	   Lücken dazwischen (hands-on gemeldet, 2026-08-04: zu viel Platz, wirkte
	   unaufgeräumt). Seit 2026-09-02 ein gleitendes Kissen statt eines reinen
	   Segment-Rahmens (hands-on gewünscht: "beides/gesamt auch als
	   schöneren toggle slider/button anlegen") -- dasselbe Muster wie beim
	   Tischliste/Zahlenfeld-Umschalter (tables/+page.svelte), hier kompakt
	   statt über die volle Breite. `position: relative` als Bezugspunkt fürs
	   Kissen. */
	.modeswitch {
		position: relative;
		display: grid;
		grid-template-columns: 1fr 1fr;
		padding: var(--space-1);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
	}

	/* Das gleitende Kissen selbst: exakt eine Hälfte breit (die feste
	   Innenpolster-Randbreite --space-1 links/rechts abgezogen), gleitet per
	   translateX(100%) -- prozentual zu SEINER EIGENEN Breite, deshalb ohne
	   JS-Breitenmessung exakt auf der zweiten Hälfte. */
	.modeswitch-kissen {
		position: absolute;
		top: var(--space-1);
		bottom: var(--space-1);
		left: var(--space-1);
		width: calc(50% - var(--space-1));
		border-radius: calc(var(--radius) - 2px);
		background: var(--color-accent);
		transition: transform 0.2s ease;
	}

	.modeswitch-kissen.rechts {
		transform: translateX(100%);
	}

	.modeswitch button {
		position: relative;
		/* Über dem Kissen sichtbar, damit die Beschriftung beim Gleiten
		   nicht verdeckt wird. */
		z-index: 1;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border: none;
		border-radius: calc(var(--radius) - 2px);
		background: transparent;
		font-weight: 600;
		font-size: 0.9rem;
		color: var(--color-text-muted);
		cursor: pointer;
		/* Läuft synchron zum Kissen mit: sobald die Fläche darunter die
		   Textfarbe erreicht, ist der Umschlag fertig, nicht vorher/nachher. */
		transition: color 0.2s ease;
	}

	.modeswitch button.active {
		color: var(--color-accent-contrast);
	}

	/* Druckerproblem: soll aus einigen Metern auffallen -- an der Ausgabe
	   schaut niemand aus der Nähe auf den Bildschirm. */
	.printer-alarm {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--space-3);
		margin: 0 0 var(--space-3);
		padding: var(--space-3);
		border: 2px solid var(--color-crit);
		border-radius: var(--radius);
		background: var(--color-crit-bg);
		color: var(--color-crit);
	}

	.printer-alarm-text {
		flex: 1;
		min-width: 16rem;
		font-size: 0.95rem;
	}

	.printer-alarm-count {
		display: block;
		margin-top: 0.2em;
		font-weight: 700;
	}

	.reprint {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border: 0;
		border-radius: var(--radius-sm);
		background: var(--color-crit);
		color: var(--color-bg);
		font-size: 0.95rem;
		font-weight: 700;
		cursor: pointer;
	}

	.reprint:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.stale-banner {
		margin: 0 var(--space-4) var(--space-4);
		font-weight: 700;
		color: var(--color-crit);
	}

	/* Rückstand auf dem Papier. Gedämpft, solange die Bons nur warten (das
	   löst sich von allein), deutlich, sobald welche verfallen sind (das nicht). */
	.unprinted-banner {
		margin: 0 var(--space-4) var(--space-4);
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-size: 0.95rem;
	}

	.unprinted-banner.kritisch {
		border-color: var(--color-crit);
		color: var(--color-crit);
	}

	.columns {
		display: grid;
		grid-template-columns: 1fr;
		gap: var(--space-5);
		padding: 0 var(--space-4) var(--space-4);
	}

	/* Zwei gleich große Flächen über die volle Breite -- dieselbe Form wie in
	   der Tischauswahl, damit dieselbe Geste überall dasselbe bedeutet. */
	.spalten-umschalter {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--space-2);
		padding: 0 var(--space-4) var(--space-3);
	}

	.spalten-umschalter button {
		min-height: 3rem;
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}

	.spalten-umschalter button.active {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	/* Nur auf schmalen Geräten wird wirklich versteckt. */
	@media (max-width: 799px) {
		.columns section.versteckt {
			display: none;
		}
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
		/* Ab hier stehen beide Listen nebeneinander -- dann gibt es nichts
		   umzuschalten, und der Umschalter wäre nur ein irreführender Knopf. */
		.spalten-umschalter {
			display: none;
		}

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

		/*
		 * "Gesamt" ist die einzige verbleibende Einzelspalten-Ansicht (die
		 * frühere separate "Nach Tisch"-Ansicht ist raus, hands-on gemeldet
		 * 2026-08-06) -- eine reine Kiosk-Übersicht für einen großen, fest
		 * montierten Monitor, keine schmale Lesespalte wie eine bedienbare
		 * Liste bräuchte. Volle Breite, StationSummary nutzt sie selbst über
		 * ein Karten-Raster (siehe dort).
		 */
		.columns.kiosk {
			grid-template-columns: 1fr;
			max-width: none;
		}

		/* Scrollt nicht mehr selbst (hands-on gemeldet, 2026-08-04) -- jede
		   Komponente darin (StationOpenOrders/StationSummary) besitzt jetzt
		   ihre eigene, in Kopf-/Scroll-/Fuß-Bereich aufgeteilte Fläche, siehe
		   deren eigenen Style-Block. Diese Sektion gibt nur noch die Höhe vor. */
		.columns section {
			min-height: 0;
			height: 100%;
			overflow: hidden;
		}
	}
</style>
