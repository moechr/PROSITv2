<script lang="ts">
	import { sortiereGruppen, type SortMode } from '$lib/stationSortierung';
	import { t, tischName, uhrzeit } from '$lib/i18n/index.svelte';
	import type { TextSchluessel } from '$lib/i18n/de';
	import { untrack } from 'svelte';
	import { fade, slide } from 'svelte/transition';
	import { flip } from 'svelte/animate';
	import type { PrintScope, StationLine } from '$lib/orderstate/api';
	import {
		formatComponents,
		formatWaitTime,
		mixKey,
		shortLineId,
		waitVariant,
		type LineStatus
	} from '$lib/orderstate/orderStatus';
	import { createPendingTracker } from '$lib/pendingActions.svelte';
	import Spinner from '$lib/components/Spinner.svelte';
	import { computeGraceDisplay } from '$lib/graceHold';
	import { computeGridFit } from '$lib/gridFit';
	import { catalog } from '$lib/catalog.svelte';

	/**
	 * `interactive` löst die Spannung aus der Backlog-Notiz (Ebene 7) auf: als
	 * eigenständige "Gesamt"-Vollbildansicht (weit entfernter Monitor) bleibt
	 * die Ansicht bewusst reine Information ohne Bedienelemente, große Schrift.
	 * Im Splitscreen ("beide", direkt an einem bedienbaren Touchscreen) wird
	 * sie zusätzlich bedienbar — Abarbeiten direkt von hier aus, ohne den Umweg
	 * über die tischweise Ansicht.
	 */
	let {
		open,
		finished = [],
		now,
		lineErrors,
		finishedHistoryHours = null,
		finishedHistoryLimit = null,
		interactive = false,
		standVerlaesslich = true,
		supervision = false,
		onSetStatus,
		onSetStatusBatch,
		onPrint,
		onPrintBatch
	}: {
		open: StationLine[];
		finished?: StationLine[];
		now: number;
		/** Fehler direkt an der betroffenen Zeile statt nur im allgemeinen Banner, siehe +page.svelte. */
		lineErrors?: Map<string, string>;
		/**
		 * Wie viele Stunden "Zuletzt fertig/storniert" tatsächlich zurückreicht
		 * (vom Server mitgeteilt, siehe fetchStationLines) -- noch eine feste
		 * Zahl, kein Setting (hands-on gemeldet, 2026-08-05: "sowas wird auch
		 * mal konfigurierbar werden"). `null` blendet den Hinweis aus.
		 */
		finishedHistoryHours?: number | null;
		/**
		 * Ergänzende Zeilenobergrenze desselben Verlaufs (vom Server mitgeteilt,
		 * ergänzt 2026-08-09 per Stresstest-Fund -- ohne Obergrenze konnte die
		 * Antwort bei sehr hohem Durchsatz auf über 1 MB anwachsen). `null`
		 * blendet den Zusatz aus, dieselbe Bedingung wie `finishedHistoryHours`.
		 */
		finishedHistoryLimit?: number | null;
		interactive?: boolean;
		/**
		 * Ist der angezeigte Stand verlässlich (mindestens einmal geladen, letzter
		 * Abruf ohne Fehler)? Nur dann darf die Kiosk-Gesamtansicht bei leerer
		 * Liste groß und grün "Alles erledigt" zeigen (Feedback Weihnachtsfeier
		 * 2026-12-19: "nichts offen" soll aus Entfernung erkennbar sein). Ohne
		 * Verbindung wäre ein grünes Feld eine falsche Entwarnung -- dann bleibt
		 * es beim schlichten Hinweis.
		 */
		standVerlaesslich?: boolean;
		/** Supervisions-Ansicht (Ebene 11, hands-on gemeldet, 2026-08-08): true, wenn `open`/`finished` über ALLE Stationen kombiniert sind -- zeigt dann pro Produktgruppe zusätzlich ein Stations-Badge (alle Zeilen einer Gruppe teilen sich dieselbe Station, da sie über `productId` gruppiert sind). */
		supervision?: boolean;
		/** Nur noch für "zurückholen" bei zuletzt fertig/storniert -- der Abschluss selbst läuft über onPrint. */
		onSetStatus?: (lineId: string, status: LineStatus) => void | Promise<void>;
		/** Für "alle N zurückholen" bei einer Batch-Gruppe -- eine Transaktion statt N Einzelaufrufen, siehe undoGroup() unten. */
		onSetStatusBatch?: (lineIds: string[], status: LineStatus) => void | Promise<void>;
		/** `false` = der Server hat NICHT bestätigt (Netz weg, Fehler) -- ein lokal schon abgezogener Posten wird dann sofort zurückgeholt, siehe `dispatched`. */
		onPrint?: (lineId: string, scope: PrintScope) => void | Promise<void | boolean>;
		/** Für "alle" bei mehreren zugrunde liegenden Zeilen -- eine Transaktion, damit sie sich für das gruppierte Zurückholen als zusammengehörig erkennen lassen. */
		onPrintBatch?: (lineIds: string[], scope: PrintScope) => void | Promise<void | boolean>;
	} = $props();

	/** Sperrt den jeweiligen Button, solange seine eigene Anfrage läuft -- siehe pendingActions.svelte.ts. */
	const pending = createPendingTracker();

	/**
	 * "Insgesamt herzustellen" (+ Sortierung) bleibt als Kopfzeile fest oben
	 * stehen, "Zuletzt fertig / storniert" fest unten -- nur der mittlere
	 * Produkt-Bereich scrollt (hands-on gemeldet, 2026-08-04, dieselbe Idee
	 * wie schon der frühere reine Scroll-Hinweis). Eigene Scrollfläche
	 * (`.panel-body`) statt der Elternseite, siehe StationOpenOrders.svelte
	 * für dasselbe Muster.
	 */
	let scrollEl: HTMLDivElement | null = $state(null);
	let scrolledAway = $state(false);

	function handleScroll() {
		scrolledAway = (scrollEl?.scrollTop ?? 0) > 40;
	}

	/**
	 * "Zuletzt fertig" springt bei einer echten Aktualisierung immer wieder
	 * nach oben (hands-on gemeldet, 2026-08-04) -- die Liste ist absteigend
	 * sortiert, ein neues Ereignis landet also oben, und genau dorthin soll
	 * der Blick automatisch zurückkehren, statt irgendwo weiter unten in
	 * älteren Einträgen stehen zu bleiben. Reagiert bewusst auf `finished`
	 * (die rohen Server-Daten von der Elternkomponente), nicht auf
	 * `finishedGroups`/`visibleFinishedGroups` -- die ändern sich auch durch
	 * ein bloßes Auf-/Zuklappen der Bedienung selbst, das soll NICHT
	 * zurückspringen.
	 */
	let finishedScrollEl: HTMLDivElement | null = $state(null);
	$effect(() => {
		finished;
		finishedScrollEl?.scrollTo({ top: 0 });
	});

	/** Der Hinweis ist selbst der schnellste Weg zurück nach oben -- ein Tap erledigt beides. */
	function scrollToTop() {
		scrollEl?.scrollTo({ top: 0, behavior: 'smooth' });
	}

	/**
	 * Auf einem unbedienten Wandmonitor (Kiosk-"Gesamt") ist Scrollen selbst
	 * schon eine Interaktion, die dort niemand ausführen kann (hands-on
	 * gemeldet, 2026-08-05: "scrollen kann man auch nicht und das muss ich
	 * noch, wenn ich alles sehen will") -- das reine Vergrößern/Entkappen
	 * allein reicht deshalb nicht, wenn der Inhalt trotzdem nicht auf einmal
	 * passt. Ein erster Versuch war automatisches, zeitgesteuertes
	 * Weiterscrollen -- auf Nachfrage ("vor dem gescrollt wird würde ich eher
	 * ein dynamisches Zoomen bevorzugen") stattdessen durch echtes
	 * Verkleinern ersetzt: passt der natürlich gerenderte Inhalt nicht in die
	 * verfügbare Höhe, wird `kioskFitEl` per `zoom` so weit heruntergezoomt,
	 * bis er passt (nach unten begrenzt durch `KIOSK_MIN_ZOOM`, damit Text
	 * nicht bis zur Unlesbarkeit schrumpft) -- alles bleibt so auf einen
	 * Blick sichtbar, ganz ohne Scrollen oder Klicken. `zoom` (kein
	 * Web-Standard, aber von jedem Chromium-Kiosk-Browser unterstützt) statt
	 * `transform: scale`, weil `zoom` das Layout wirklich neu fließen lässt
	 * -- mit `transform` bliebe der eingenommene Platz trotz kleinerer
	 * Darstellung unverändert groß.
	 */
	const KIOSK_MIN_ZOOM = 0.5;
	let kioskFitEl: HTMLDivElement | null = $state(null);

	/**
	 * Wie viele Spalten das Karten-Raster bekommt und wie hoch eine Kachel
	 * dabei wird -- berechnet statt einer festen `minmax(20rem, 1fr)`-Breite
	 * (hands-on gemeldet, 2026-08-06: "warum werden die Kacheln nicht so
	 * umgelegt, dass diese maximiert die gesamte Darstellungsfläche
	 * einnehmen?"). Reine Rechenlogik in `$lib/gridFit.ts` (unit-getestet),
	 * hier nur Messen (ResizeObserver auf denselben Container wie beim
	 * Zoom-Fit unten) + Anwenden als CSS-Variablen. Läuft VOR dem Zoom-Fit
	 * unten -- der bleibt als Sicherheitsnetz, falls echter Inhalt (z. B.
	 * eine lange Anmerkung) trotz optimal berechneter Kachelgröße mehr Platz
	 * braucht, als rechnerisch vorgesehen war.
	 */
	let kioskCols = $state(1);
	let kioskTileHeight = $state<number | null>(null);
	/**
	 * Skaliert Menge/Name/Wartezeit MIT der berechneten Kachelgröße (hands-on
	 * gemeldet, 2026-09-01, per Screenshot: "die schriftgrößenaussnutzung der
	 * gesamtansicht ist immer noch nicht maximiert") -- die Kachel selbst
	 * füllte die Fläche seit dem Grid-Fit oben schon aus, der TEXT darin blieb
	 * aber auf einer festen Größe stehen und ließ bei wenigen Positionen auf
	 * einem großen Monitor viel Kachel zwischen Text und Abhak-Knopf leer.
	 * Siehe `$lib/gridFit.ts` (`contentScale`, unit-getestet) für die
	 * eigentliche Rechnung.
	 */
	let kioskContentScale = $state(1);
	$effect(() => {
		if (interactive) return;
		// `displaySummary.length`, NICHT `summary.length` (echter Fund,
		// hands-on gemeldet 2026-09-02, per Screenshot: "die Kacheln sind
		// nicht mehr alle gleich groß" + "die Skalierung ... ist viele
		// Sekunden versetzt"): `summary` ändert sich SOFORT, wenn eine
		// Position abgeschlossen wird -- die tatsächlich GERENDERTEN Kacheln
		// (`displaySummary`) hängen dagegen absichtlich bis zu
		// REMOVE_HOLD_MS + REORDER_SETTLE_MS (zusammen gut 2 s) hinterher,
		// siehe die Halte-Logik oben. Mit `summary.length` rechnete dieses
		// Raster für einen Kachel-BESTAND, der auf dem Bildschirm so noch gar
		// nicht ankam -- in der Übergangsphase passten `--kiosk-cols`/
		// `--kiosk-content-scale` dadurch nicht zur tatsächlich sichtbaren
		// Kachelzahl (ungleiche letzte Zeile), und weil sich `summary.length`
		// oft schon wieder geändert hatte, BEVOR der Effekt hier überhaupt
		// erneut lief, wirkte die Anpassung insgesamt spürbar verzögert.
		// `displaySummary.length` ist exakt die Zahl der Kacheln im DOM in
		// genau diesem Moment -- das Raster passt dadurch immer zu dem, was
		// wirklich zu sehen ist.
		const itemCount = displaySummary.length;
		const container = scrollEl;
		if (!container) return;

		function recompute() {
			if (!container) return;
			const width = container.clientWidth;
			const height = container.clientHeight;
			if (width <= 0 || height <= 0 || itemCount === 0) return;
			const fit = computeGridFit(itemCount, width, height);
			kioskCols = fit.columns;
			kioskTileHeight = fit.tileHeight;
			kioskContentScale = fit.contentScale;
		}
		recompute();
		const ro = new ResizeObserver(recompute);
		ro.observe(container);
		return () => ro.disconnect();
	});

	$effect(() => {
		if (interactive) {
			// Zurückgesetzt statt einfach nichts zu tun (hands-on gemeldet,
			// 2026-08-06: "Umschaltung zwischen Beides und Gesamt ändert die
			// Textgröße bei 'Insgesamt herzustellen', wenn ich wieder zu
			// 'Beides' zurückwechsle") -- dieselbe `.kiosk-fit`-Instanz bleibt
			// beim Moduswechsel im DOM erhalten (kein Remount), ein zuvor im
			// Kiosk-Modus gesetzter `zoom`-Wert blieb bisher als Inline-Style
			// einfach stehen und verkleinerte die eigentlich unbedienbare,
			// unskalierte Splitscreen-Ansicht mit.
			if (kioskFitEl) kioskFitEl.style.zoom = '1';
			return;
		}
		// Neu berechnen, wenn sich der Inhalt selbst ändert (mehr/weniger
		// Positionen) -- nicht nur einmalig beim Mount.
		summary;
		const container = scrollEl;
		const content = kioskFitEl;
		if (!container || !content) return;

		let cancelled = false;
		// Echt gemessen statt theoretisch hergeleitet (hands-on gemeldet,
		// 2026-08-06, per Debug-Logging nachverfolgt -- siehe damalige Notiz im
		// Commit): `element.scrollHeight` eines Elements ändert sich NICHT mit
		// dessen EIGENEM `zoom`-Wert (misst offenbar im eigenen, unskalierten
		// Koordinatenraum) -- ein früherer Versuch, das rückzurechnen
		// (`scrollHeight / currentZoom`), hat den "natürlichen" Wert dadurch
		// bei jedem weiteren Durchlauf künstlich vergrößert und so einen
		// Abwärts-Sog bis zum Minimum ausgelöst, obwohl der Inhalt oft schon
		// nach der ersten Korrektur gepasst hätte. `scrollHeight` einfach direkt
		// verwenden behebt das; ein zweiter Durchlauf bleibt trotzdem als
		// Sicherheitsnetz, falls sich durch die neue verfügbare (Kachel-)Breite
		// die Zeilenumbrüche im Text selbst ändern.
		const MAX_FIT_ATTEMPTS = 2;
		function fit(attempt = 0) {
			if (cancelled || !container || !content) return;
			// Erst nach dem nächsten Frame messen -- `scrollHeight` bräuchte
			// sonst noch den alten Layoutstand.
			requestAnimationFrame(() => {
				if (cancelled || !container || !content) return;
				const currentZoom = Number(content.style.zoom) || 1;
				const natural = content.scrollHeight;
				const available = container.clientHeight;
				const factor = natural > available && natural > 0 ? Math.max(KIOSK_MIN_ZOOM, available / natural) : 1;
				content.style.zoom = String(factor);
				if (attempt < MAX_FIT_ATTEMPTS && Math.abs(factor - currentZoom) > 0.01) fit(attempt + 1);
			});
		}
		content.style.zoom = '1';
		fit();
		// Größenänderung der Fläche (Fenster/Monitor-Auflösung) soll ebenfalls
		// neu einpassen, nicht nur ein Inhaltswechsel.
		const ro = new ResizeObserver(() => fit());
		ro.observe(container);
		return () => {
			cancelled = true;
			ro.disconnect();
		};
	});

	function minutesSince(timestamp: number) {
		return Math.max(0, Math.round((now - timestamp) / 60000));
	}

	interface ProductGroup {
		key: string;
		name: string;
		note?: string;
		/** Zutaten eines gemischten Getränks (Migration 0037) -- der Ausschank muss sehen, was hinein soll. */
		components?: { id: string; name: string; qty: number }[];
		lines: StationLine[];
		qty: number;
		oldestOrderedAt: number;
		/**
		 * Wie viele Einheiten dieser Gruppe aus einem Direktverkauf stammen --
		 * dort steht ein Gast vor der Ausgabe und wartet.
		 *
		 * Sichtbar gemacht, weil die Gruppierung nach Produkt sie sonst
		 * unsichtbar macht (hands-on gemeldet, 2026-08-11: "die
		 * direktverkaufsposten scheinen rechts nicht aufzutauchen"). Sie waren
		 * mitgezählt -- 153× Bier waren 131 Tischbestellungen plus 22
		 * Direktverkäufe -- aber nichts wies darauf hin. Der bisherige Hinweis
		 * hing an der NÄCHSTEN Einheit und erschien deshalb gar nicht, sobald
		 * die zufällig von einem Tisch kam.
		 */
		direktverkaufQty: number;
	}

	function groupByProduct(entries: StationLine[]): ProductGroup[] {
		const byProduct = new Map<
			string,
			{
				key: string;
				name: string;
				note?: string;
				/** Zutaten eines gemischten Getränks (Migration 0037) -- der Ausschank muss sehen, was hinein soll. */
				components?: { id: string; name: string; qty: number }[];
				lines: StationLine[];
			}
		>();
		for (const entry of entries) {
			// Sonderwünsche bewusst als eigene Zeile: "3× Pommes" und
			// "1× Pommes ohne Salz" sind in der Küche zwei verschiedene Aufgaben.
			// Wie im Bestellstatus: Die Zusammenstellung gehört in den Schlüssel
			// (Migration 0037), sonst verschmelzen zwei verschiedene Cocktails.
			const key = `${entry.line.productId}|${entry.line.note ?? ''}|${mixKey(entry.line.components)}`;
			const existing = byProduct.get(key);
			if (existing) existing.lines.push(entry);
			else
				byProduct.set(key, {
					key,
					name: entry.line.name,
					note: entry.line.note,
					components: entry.line.components,
					lines: [entry]
				});
		}
		return [...byProduct.values()].map((group) => {
			// Reihenfolge INNERHALB einer Produktgruppe -- sie entscheidet, welche
			// Einheit "1×" als Nächstes nimmt (und was "als Nächstes" anzeigt).
			//
			// Standard ist streng nach Eingang. Ist "Direktverkäufe zuerst
			// abarbeiten" eingeschaltet (Event-Einstellung, Migration 0024,
			// hands-on gewünscht 2026-08-11), kommen wartende Gäste zuerst dran:
			// beim Direktverkauf steht jemand vor der Ausgabe, während eine
			// Tischbestellung erst noch von einem Helfer ausgetragen wird.
			// Innerhalb beider Gruppen bleibt es bei der Eingangsreihenfolge --
			// vorgezogen wird die Sorte, nicht die Willkür.
			const prioritize = catalog.eventSettings.prioritizeDirektverkauf;
			const sortedLines = [...group.lines].sort((a, b) => {
				if (prioritize) {
					const rank = Number(b.line.isDirektverkauf ?? false) - Number(a.line.isDirektverkauf ?? false);
					if (rank !== 0) return rank;
				}
				return a.line.orderedAt - b.line.orderedAt;
			});
			return {
				...group,
				lines: sortedLines,
				qty: sortedLines.reduce((sum, { line }) => sum + line.qty, 0),
				direktverkaufQty: sortedLines.reduce((sum, { line }) => sum + (line.isDirektverkauf ? line.qty : 0), 0),
				// Bewusst das Minimum statt `sortedLines[0]`: die Wartezeit der
				// Gruppe ist "seit wann wartet hier überhaupt jemand" und darf
				// sich nicht ändern, nur weil das Vorziehen die Reihenfolge
				// umstellt. Sonst spränge sie beim Umlegen des Schalters.
				oldestOrderedAt: Math.min(...sortedLines.map(({ line }) => line.orderedAt))
			};
		});
	}

	/**
	 * "Insgesamt herzustellen" gruppiert nach Produkt statt nach Tisch (genau
	 * andersherum als `StationOpenOrders`) — per Antippen aufklappbar, welche
	 * Tische diesen Posten noch bekommen, ohne dafür in die tischweise Ansicht
	 * wechseln zu müssen. Nur im interaktiven Splitscreen (Touchscreen
	 * vorhanden); die reine Vollbild-"Gesamt"-Ansicht bleibt unbedienbar.
	 */
	let expandedKeys = $state(new Set<string>());
	function toggleExpanded(key: string) {
		const next = new Set(expandedKeys);
		if (next.has(key)) next.delete(key);
		else next.add(key);
		expandedKeys = next;
	}

	/**
	 * Sortierung ist reine Anzeige-Reihenfolge (hands-on gemeldet, 2026-08-04)
	 * -- die Abarbeitung selbst bleibt davon unberührt: `printOldest()`/
	 * `printAll()` unten greifen auf `group.lines`, das unabhängig vom
	 * gewählten `sortMode` immer nach `orderedAt` sortiert ist (siehe
	 * `groupByProduct()`), "1×" trifft also immer die älteste Einheit,
	 * egal wonach die Liste gerade angezeigt wird.
	 */
	let sortMode = $state<SortMode>('wait');
	const SORT_MODES: { id: SortMode; label: TextSchluessel }[] = [
		{ id: 'wait', label: 'uebersicht.wartezeit' },
		{ id: 'qty', label: 'uebersicht.anzahl' },
		{ id: 'name', label: 'uebersicht.name' }
	];

	/**
	 * Schon abgeschickte, aber noch nicht aus `open` verschwundene Einheiten
	 * (hands-on gemeldet, 2026-08-10, mit gedrosselter Verbindung: "das erste
	 * absenden geht sofort mit einem haken einher. beim zweiten tippen erhalte
	 * ich dann die meldung, dass der posten schon mal bearbeitet worden sei").
	 *
	 * Ursache: `printOldest()` schickt immer `group.lines[0]` -- die älteste
	 * Einheit. Bis die aktualisierte Liste eintrifft, zeigt `lines[0]`
	 * weiterhin auf die GERADE ERST gedruckte Zeile, ein zweiter Tap ging also
	 * an dieselbe lineId und lief in "Position ist bereits abgeschlossen". Auf
	 * schneller Verbindung fiel das nie auf, weil die Aktualisierung zwischen
	 * zwei Taps ankam -- ausgerechnet in dieser Ansicht ist wiederholtes
	 * Tippen aber der Normalfall (eine Gruppe mit 140 Stück abarbeiten).
	 *
	 * Die `pending`-Sperre half hier nicht: sie verhindert GLEICHZEITIGE Taps
	 * auf dieselbe Gruppe, nicht AUFEINANDERFOLGENDE nach dem Auflösen.
	 *
	 * Deshalb werden abgeschickte Einheiten lokal schon abgezogen -- der
	 * nächste Tap trifft dadurch von selbst die nächste Einheit, und der
	 * Zähler zählt sichtbar runter, statt bis zur Aktualisierung stehenzubleiben.
	 */
	const DISPATCH_TTL_MS = 10_000;
	let dispatched = $state<Record<string, { units: number; qtyAtDispatch: number; at: number }>>({});

	function markDispatched(lineId: string, units: number) {
		const serverQty = open.find((e) => e.line.lineId === lineId)?.line.qty ?? units;
		const existing = dispatched[lineId];
		dispatched = {
			...dispatched,
			[lineId]: {
				units: Math.min(serverQty, (existing?.units ?? 0) + units),
				qtyAtDispatch: serverQty,
				at: Date.now()
			}
		};
	}

	/**
	 * Nimmt den lokalen Abzug sofort zurück, wenn der Server NICHT bestätigt
	 * hat (hands-on gemeldet, 2026-08-10: "die gefahr ist nun, dass
	 * abgearbeitet wird obwohl gar keine verbindung zum server besteht").
	 * Ohne das liefe der Zähler bei fehlender Verbindung scheinbar sauber
	 * runter, obwohl nichts abgeschlossen wurde -- die Einheit käme erst nach
	 * Ablauf der TTL zurück, und der Fehlerhinweis hinge derweil an einer
	 * gerade ausgeblendeten Zeile.
	 */
	function revertDispatched(lineId: string, units: number) {
		const existing = dispatched[lineId];
		if (!existing) return;
		const remaining = existing.units - units;
		const next = { ...dispatched };
		if (remaining > 0) next[lineId] = { ...existing, units: remaining };
		else delete next[lineId];
		dispatched = next;
	}

	/**
	 * Räumt Einträge weg, sobald der Server nachgezogen hat (Zeile ganz weg
	 * oder Menge verändert). Die TTL im Filter unten ist zusätzlich das
	 * Sicherheitsnetz für den Fall, dass der Druck fehlschlug -- dann taucht
	 * die Einheit nach kurzer Zeit wieder auf, statt unsichtbar zu bleiben.
	 */
	$effect(() => {
		const serverQtyById = new Map(open.map((e) => [e.line.lineId, e.line.qty]));
		const current = untrack(() => dispatched);
		let changed = false;
		const next = { ...current };
		for (const [lineId, entry] of Object.entries(current)) {
			const serverQty = serverQtyById.get(lineId);
			if (serverQty === undefined || serverQty !== entry.qtyAtDispatch) {
				delete next[lineId];
				changed = true;
			}
		}
		if (changed) dispatched = next;
	});

	/** `open` abzüglich der schon abgeschickten Einheiten. */
	let effectiveOpen = $derived.by(() =>
		open.flatMap((entry) => {
			const marked = dispatched[entry.line.lineId];
			if (!marked || marked.qtyAtDispatch !== entry.line.qty || now - marked.at > DISPATCH_TTL_MS) return [entry];
			const remaining = entry.line.qty - marked.units;
			if (remaining <= 0) return [];
			return [{ ...entry, line: { ...entry.line, qty: remaining } }];
		})
	);

	let summary = $derived.by(() => {
		// Mit fester Regel bei Gleichstand -- sonst tauschten gleich lang
		// wartende Artikel bei jeder Aktualisierung die Plätze (siehe dort).
		return sortiereGruppen(groupByProduct(effectiveOpen), sortMode);
	});
	let totalItems = $derived(summary.reduce((sum, entry) => sum + entry.qty, 0));
	/**
	 * Kiosk-Gesamtansicht ohne einen einzigen offenen Posten (Feedback
	 * Weihnachtsfeier 2026-12-19): die ganze Fläche wird grün mit großem
	 * "Alles erledigt", damit man es aus der Entfernung sieht. Nur bei
	 * verlässlichem Stand, siehe `standVerlaesslich`. Sobald wieder etwas
	 * hereinkommt, ist `summary` nicht mehr leer und die Ansicht normal.
	 */
	let allesErledigt = $derived(!interactive && standVerlaesslich && summary.length === 0);

	/**
	 * Zwei verwandte, aber getrennte "nicht sofort" -Verzögerungen für die
	 * Produktgruppen-Kacheln/-Zeilen, beide hands-on gemeldet (2026-08-06):
	 *
	 * 1. Verschwindet eine Produktgruppe komplett (letzte Einheit
	 *    abgeschlossen/zurückgeholt -- egal ob durch den eigenen Tap oder
	 *    eine fremde Aktion), bleibt sie noch `REMOVE_HOLD_MS` als leerer
	 *    Platzhalter an ungefähr derselben Stelle stehen, bevor sie sichtbar
	 *    kollabiert ("wenn der letzte Artikel weggedrückt wird, soll nicht
	 *    sofort der nächste nachrücken ... um Fehltippen zu vermeiden").
	 * 2. Ändert sich nur die REIHENFOLGE bestehender Gruppen (z. B. weil das
	 *    schnelle Abhaken einer Einheit die verbleibende älteste Wartezeit
	 *    der Gruppe verschiebt, `sortMode: 'wait'` sortiert danach neu), wird
	 *    diese neue Sortierung NICHT sofort übernommen, sondern erst nach
	 *    `REORDER_SETTLE_MS` Ruhe seit der letzten Änderung ("beim schnellen
	 *    Tippen hintereinander dreht sich auf einmal die Sortierung ... soll
	 *    etwas träger werden"). Neue Gruppen erscheinen davon unbeeinflusst
	 *    sofort. `animate:flip` am `{#each}` unten macht eine tatsächliche
	 *    Umsortierung als kleine Gleitbewegung sichtbar statt eines harten
	 *    Sprungs.
	 *
	 * `renderOrder` ist die eine Quelle der Wahrheit für die angezeigte
	 * Reihenfolge, `displaySummary` mischt sie nur noch mit den aktuellen
	 * (immer live) Karteninhalten bzw. haltenden Platzhaltern zusammen. Reine
	 * Positions-Logik dafür ausgelagert nach `$lib/graceHold.ts`
	 * (unit-getestet).
	 */
	const REMOVE_HOLD_MS = 900;
	const REORDER_SETTLE_MS = 1200;
	let renderOrder = $state<string[]>([]);
	/**
	 * `$state`-verpackt, nicht nur eine rohe Map (hands-on gemeldet,
	 * 2026-08-06: "das Abhaken des letzten Artikels klappt auch noch nicht
	 * ... die Kacheln rücken sofort nach") -- ohne das war die Halte-Logik
	 * zwar korrekt gedacht, griff aber nicht rechtzeitig: der `$effect`
	 * unten, der einen verschwundenen Key als haltenden Platzhalter
	 * registriert, lief bisher als normaler `$effect`, der erst NACH dem
	 * DOM-Update feuert -- `displaySummary` hatte die Kachel für den ersten
	 * Render-Durchlauf also schon entfernt, bevor der Platzhalter überhaupt
	 * registriert war (kurzes Verschwinden+Wiederauftauchen, sichtbar als
	 * sofortiges Nachrücken). Behoben durch `$effect.pre` (läuft VOR dem
	 * DOM-Update) weiter unten, `$state` hier sorgt zusätzlich dafür, dass
	 * eine reine Map-Mutation (`.set`/`.delete`) überhaupt als Änderung
	 * erkannt wird.
	 */
	let holdingSummary = $state(new Map<string, ProductGroup>());
	let summaryHoldTimers = new Map<string, ReturnType<typeof setTimeout>>();
	let previousReal: ProductGroup[] = [];
	let reorderTimer: ReturnType<typeof setTimeout> | null = null;

	let displaySummary = $derived.by(() => {
		const byKey = new Map(summary.map((g) => [g.key, g]));
		const result: ProductGroup[] = [];
		for (const key of renderOrder) {
			const item = byKey.get(key) ?? holdingSummary.get(key);
			if (item) result.push(item);
		}
		return result;
	});

	$effect.pre(() => {
		const real = summary;
		const realKeys = real.map((g) => g.key);
		const realKeySet = new Set(realKeys);
		const previousByKey = new Map(previousReal.map((g) => [g.key, g]));

		// Neu verschwundene Keys: Halte-Frist starten, letzten bekannten Inhalt sichern.
		for (const key of renderOrder) {
			if (realKeySet.has(key) || summaryHoldTimers.has(key)) continue;
			const lastKnown = previousByKey.get(key);
			if (!lastKnown) continue;
			holdingSummary.set(key, lastKnown);
			const timer = setTimeout(() => {
				summaryHoldTimers.delete(key);
				holdingSummary.delete(key);
				renderOrder = renderOrder.filter((k) => k !== key);
			}, REMOVE_HOLD_MS);
			summaryHoldTimers.set(key, timer);
		}
		// Während der Halte-Frist zurückgekehrte Keys (z. B. Undo) brauchen keinen Platzhalter mehr.
		for (const key of [...holdingSummary.keys()]) {
			if (realKeySet.has(key)) {
				clearTimeout(summaryHoldTimers.get(key));
				summaryHoldTimers.delete(key);
				holdingSummary.delete(key);
			}
		}

		// Neue Keys sofort anhängen -- eine neue Bestellung soll direkt
		// erscheinen, nicht erst nach der "träge"-Ruhephase unten.
		const known = new Set(renderOrder);
		const withNew = [...renderOrder];
		let appendedSomething = false;
		for (const key of realKeys) {
			if (!known.has(key)) {
				withNew.push(key);
				appendedSomething = true;
			}
		}
		if (appendedSomething) renderOrder = withNew;

		// Tatsächliches Umsortieren erst nach einer ruhigen Phase -- der Timer
		// wird bei jeder weiteren Änderung neu gestartet (debounced).
		if (reorderTimer) clearTimeout(reorderTimer);
		reorderTimer = setTimeout(() => {
			reorderTimer = null;
			renderOrder = computeGraceDisplay(real, renderOrder, holdingSummary).map((g) => g.key);
		}, REORDER_SETTLE_MS);

		previousReal = real;
	});

	/** "Einen drucken": druckt/schließt eine Einheit der ältesten Position der Gruppe ab (spaltet bei qty>1 serverseitig ab) — FIFO über alle Tische hinweg. */
	async function printOldest(group: ProductGroup) {
		// `group.lines` stammt aus `effectiveOpen`, enthält also nur noch nicht
		// abgeschickte Einheiten -- [0] ist damit auch beim schnellen
		// Hintereinandertippen immer die NÄCHSTE, nie erneut dieselbe.
		const target = group.lines[0];
		if (!target) return;
		markDispatched(target.line.lineId, 1);
		// `false` heißt: der Server hat nicht bestätigt -> Abzug zurücknehmen,
		// die Einheit erscheint sofort wieder als offen.
		if ((await onPrint?.(target.line.lineId, 'one')) === false) {
			revertDispatched(target.line.lineId, 1);
		}
	}

	/** Ab dieser Menge fragt "Alle drucken" sicherheitshalber nach — ein Fehltipp soll nicht versehentlich zweistellig viele Bons auf einmal auslösen. */
	const CONFIRM_PRINT_ALL_THRESHOLD = 10;

	/** "Alle drucken": druckt/schließt jede zugrunde liegende Zeile dieser Produktgruppe ab. */
	async function printAll(group: ProductGroup) {
		if (!onPrint) return;
		// Menge (Artikel), nicht Zeilenanzahl -- eine einzelne Zeile mit qty=15
		// ist genauso "auf einmal 15 Stück abschließen" wie 15 einzelne Zeilen.
		if (
			group.qty >= CONFIRM_PRINT_ALL_THRESHOLD &&
			!confirm(t('uebersicht.wirklichDrucken', { anzahl: group.qty, name: group.name }))
		) {
			return;
		}
		// Mehrere echte Zeilen (aus unterschiedlichen Bestellungen): als eine
		// Batch-Aktion, damit sie sich beim Zurückholen als zusammengehörig
		// erkennen lassen. Nur eine Zeile (ggf. mit qty>1): ein normaler
		// printLine-Aufruf reicht, keine Gruppierung nötig.
		// Genau wie bei "1×" lokal schon abziehen -- sonst stünde die Gruppe bis
		// zur Aktualisierung unverändert da und ein weiterer Tap ginge an
		// dieselben, bereits abgeschlossenen Zeilen.
		const dispatchedNow = group.lines.map(({ line }) => ({ lineId: line.lineId, qty: line.qty }));
		for (const { lineId, qty } of dispatchedNow) markDispatched(lineId, qty);

		if (group.lines.length > 1 && onPrintBatch) {
			if ((await onPrintBatch(dispatchedNow.map((l) => l.lineId), 'all')) === false) {
				// Der Batch ist EINE Server-Transaktion -- schlägt er fehl, ist
				// keine der Zeilen abgeschlossen, also alle zurückholen.
				for (const { lineId, qty } of dispatchedNow) revertDispatched(lineId, qty);
			}
		} else {
			for (const { lineId, qty } of dispatchedNow) {
				if ((await onPrint(lineId, 'all')) === false) revertDispatched(lineId, qty);
			}
		}
	}

	/**
	 * Großformatige Wanduhr für die eigenständige Vollbild-"Gesamt"-Ansicht —
	 * von Weitem lesbar, ohne dass jemand hingehen muss. Mit Sekunden (hands-on
	 * gemeldet, 2026-08-04) -- ohne wirkte die Anzeige leicht wie eingefroren,
	 * die Sekunden sind der sichtbare Beweis, dass hier laufend aktualisiert
	 * wird, nicht nur ein statisches Bild.
	 */
	let clock = $derived(
		uhrzeit(now, true)
	);

	function formatTimeShort(ts: number) {
		return uhrzeit(ts);
	}

	interface FinishedGroup {
		key: string;
		entries: StationLine[];
		/** Mehrere Zeilen mit exakt demselben finished_at -- gemeinsam per Batch gedruckt/abgeschlossen (siehe printLines auf dem Server). */
		isBatch: boolean;
	}

	/**
	 * `finished` kommt bereits absteigend nach finishedAt/cancelledAt sortiert
	 * (Elternkomponente) -- Einträge mit exakt demselben Zeitstempel liegen
	 * also garantiert nebeneinander. Gruppieren statt gleiche Zeitstempel nur
	 * zufällig nebeneinander zu erwarten.
	 *
	 * Kein Gruppen-Limit mehr hier (hands-on gemeldet, 2026-08-05): ein
	 * früherer harter Deckel (`MAX_FINISHED_GROUPS = 8`) verhinderte, dass der
	 * "… N weitere anzeigen"-Ausklapper unten je mehr als 8 Ereignisse zeigen
	 * konnte -- ein Deckel VOR dem Ausklappen widerspricht dem Sinn eines
	 * Ausklappers. Die einzige verbleibende Grenze ist die großzügige,
	 * rohe Sicherheitsgrenze in der Elternkomponente (`finishedLines.slice(0,
	 * 500)`), nicht mehr eine zusätzliche hier.
	 */
	let finishedGroups = $derived.by(() => {
		const groups: FinishedGroup[] = [];
		for (const entry of finished) {
			const ts = entry.line.status === 'fertig' ? entry.line.finishedAt : undefined;
			const last = groups.at(-1);
			const lastEntry = last?.entries[0];
			if (ts !== undefined && last && lastEntry?.line.status === 'fertig' && lastEntry.line.finishedAt === ts) {
				last.entries.push(entry);
				last.isBatch = true;
			} else {
				groups.push({ key: entry.line.lineId, entries: [entry], isBatch: false });
			}
		}
		return groups;
	});

	/**
	 * "Zuletzt fertig" könnte bei vielen Ereignissen selbst schon lang und
	 * unübersichtlich werden (hands-on gemeldet, 2026-08-04) -- standardmäßig
	 * werden deshalb nur die neuesten COLLAPSED_FINISHED_GROUPS gezeigt, der
	 * Rest hinter einem "… N weitere" Ausklapper -- jetzt ohne Obergrenze,
	 * wie viele davon insgesamt erreichbar sind.
	 */
	const COLLAPSED_FINISHED_GROUPS = 3;
	/**
	 * Kompakte Kiosk-Fassung (siehe Template unten) -- nur noch ein
	 * Sicherheitsnetz gegen unnötig viel DOM, keine feste Anzeige-Obergrenze
	 * mehr (hands-on gemeldet, 2026-08-06: "so viele anzeigen wie auf der
	 * Bildschirmbreite Platz haben") -- CSS (`flex-wrap: nowrap` +
	 * `overflow: hidden` am Container) entscheidet selbst, wie viele davon
	 * tatsächlich in eine Zeile passen.
	 */
	const KIOSK_FINISHED_COUNT = 40;
	let finishedExpanded = $state(false);
	/**
	 * Die Vollbild-"Gesamt"-Ansicht hat keine Maus/Touch (hands-on gemeldet,
	 * 2026-08-05: "ohne Mausinteraktion immer alles möglichst groß angezeigt")
	 * -- ein Ausklapper wäre dort nie erreichbar, alles dahinter bliebe
	 * dauerhaft unsichtbar. Dort deshalb immer alles zeigen, die Deckelung
	 * gilt nur noch im bedienbaren Splitscreen.
	 */
	let visibleFinishedGroups = $derived(
		!interactive || finishedExpanded ? finishedGroups : finishedGroups.slice(0, COLLAPSED_FINISHED_GROUPS)
	);

	/**
	 * Deckelt zusätzlich die Zeilen INNERHALB einer einzelnen Batch-Klammer --
	 * die Gruppen-Deckelung oben allein reichte nicht: ein einzelner Batch
	 * von z. B. 50 gemeinsam abgeschlossenen Einheiten zählt zwar nur als
	 * EIN Ereignis/eine Gruppe, zeigte aber trotzdem alle 50 Einzelzeilen
	 * ungekürzt (hands-on per Screenshot gemeldet, 2026-08-04). Eigener,
	 * pro Batch gemerkter Ausklapp-Zustand (wie `expandedKeys` oben bei der
	 * Tisch-Aufschlüsselung), nicht ein globaler Schalter -- mehrere große
	 * Batches sollen unabhängig voneinander auf-/zuklappbar sein.
	 */
	const COLLAPSED_BATCH_ROWS = 5;
	let expandedBatchKeys = $state(new Set<string>());
	function toggleBatchExpanded(key: string) {
		const next = new Set(expandedBatchKeys);
		if (next.has(key)) next.delete(key);
		else next.add(key);
		expandedBatchKeys = next;
	}

	/**
	 * Holt eine ganze Batch-Gruppe auf einmal zurück, statt Zeile für Zeile --
	 * wirklich als eine Aktion (`onSetStatusBatch`, eine Transaktion/ein
	 * SSE-Event serverseitig), nicht nur N ungebremst nacheinander gefeuerte
	 * Einzelaufrufe (das war hier vorher der Fall und hat bei einer großen
	 * Gruppe einen echten Traffic-/Reload-Sturm ausgelöst, hands-on per HAR
	 * gefunden 2026-08-04). `onSetStatus` bleibt der Fallback für den
	 * Einzeleintrag-Fall weiter unten im Template.
	 */
	function undoGroup(group: FinishedGroup) {
		onSetStatusBatch?.(group.entries.map(({ line }) => line.lineId), 'offen');
	}
</script>

<!--
	Häkchen ODER Spinner -- solange die eigene Anfrage läuft, ersetzt der
	Spinner das Häkchen (hands-on gemeldet, 2026-08-10: "wann immer auf den
	server gewartet wird bei langsamen verbindungen"). Bewusst ersetzt statt
	danebengestellt: die Aktion ist ja noch nicht passiert, ein weiterhin
	sichtbares Häkchen würde das Gegenteil signalisieren.
-->
{#snippet actionIcon(key: string, size: number)}
	{#if pending.has(key)}
		<Spinner {size} />
	{:else}
		<svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M20 6 9 17l-5-5" />
		</svg>
	{/if}
{/snippet}

<div class="panel" class:alles-erledigt={allesErledigt}>
	<div class="panel-header">
		{#if !interactive}
			<!-- Kiosk-Kopf als echte Zeile über die volle Breite (hands-on
			     gemeldet, 2026-08-05, per Screenshot: Titel/Zähler saßen nur oben
			     links, der ganze Rest der Kopfzeilen-Breite blieb komplett leer)
			     -- Uhr rechtsbündig statt darunter gestapelt, nutzt genau den
			     Platz, der sonst ungenutzt geblieben wäre. -->
			<div class="kiosk-header-row">
				<h2 class="big">
					{t('uebersicht.insgesamt')}
					{#if totalItems > 0}
						<span class="total big">{totalItems}</span>
					{/if}
				</h2>
				<div class="clock-block">
					<p class="clock-hint">{t('uebersicht.uhrzeit')}</p>
					<p class="clock">{clock}</p>
				</div>
			</div>
		{:else}
			<h2>
				{t('uebersicht.insgesamt')}
				{#if totalItems > 0}
					<span class="total">{totalItems}</span>
				{/if}
			</h2>
			<!-- Kurze, immer sichtbare Erklärung statt nur eines Hover-Titels an den
			     Buttons -- auf einem Touchscreen gibt es kein Hover, ein "title"
			     wird dort nie gesehen (hands-on gemeldet, 2026-08-04). -->
			<p class="hint">
				<strong>1×</strong> {t('uebersicht.hinweisEins')} <strong>{t('ausgabe.alle')}</strong>
				{t('uebersicht.hinweisAlle')}
			</p>
			{#if summary.length > 1}
				<div class="sort-switch" role="group" aria-label={t('uebersicht.sortierung')}>
					{#each SORT_MODES as mode (mode.id)}
						<button class:active={sortMode === mode.id} onclick={() => (sortMode = mode.id)}>{t(mode.label)}</button>
					{/each}
				</div>
			{/if}
		{/if}
	</div>

	<div class="panel-body scroll-shadows" bind:this={scrollEl} onscroll={handleScroll}>
		{#if interactive && scrolledAway}
			<button class="scroll-hint" onclick={scrollToTop} transition:fade={{ duration: 150 }}>
				<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M12 19V5M5 12l7-7 7 7" />
				</svg>
				{t('uebersicht.weitereArtikel')}
			</button>
		{/if}

		<div class="kiosk-fit" bind:this={kioskFitEl}>
		{#if allesErledigt}
			<div class="erledigt" data-testid="alles-erledigt" role="status">
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M20 6 9 17l-5-5" />
				</svg>
				<p class="erledigt-titel">{t('ausgabe.allesErledigt')}</p>
				<p class="erledigt-text">{t('ausgabe.nichtsOffen')}</p>
			</div>
		{:else if summary.length === 0}
			<p class="empty" class:big={!interactive}>{t('ausgabe.nichtsOffen')}</p>
		{:else}
			<div
				class="rows"
				class:kiosk={!interactive}
				style={!interactive
					? `--kiosk-cols: ${kioskCols}; --kiosk-content-scale: ${kioskContentScale}; ${kioskTileHeight !== null ? `--kiosk-tile-height: ${kioskTileHeight}px;` : ''}`
					: undefined}
			>
				{#each displaySummary as group (group.key)}
					{@const isHolding = !summary.some((g) => g.key === group.key)}
					{@const expanded = expandedKeys.has(group.key)}
					{@const groupWait = minutesSince(group.oldestOrderedAt)}
					{@const groupError = lineErrors && group.lines.find(({ line }) => lineErrors?.has(line.lineId))}
					{@const next = group.lines[0]}
					<!-- Erst leerer Platzhalter, dann sichtbar kollabieren (`out:slide`)
					     statt sofortigem Verschwinden+Nachrücken (hands-on gemeldet,
					     2026-08-06: "soll nicht sofort der nächste nachrücken ... um
					     Fehltippen zu vermeiden") -- `isHolding` kommt aus dem
					     `$effect`+`graceHold.ts`-Zusammenspiel oben, hält den Key noch
					     REMOVE_HOLD_MS in `displaySummary`, obwohl er in `summary`
					     (der echten Datengrundlage) schon fehlt. -->
					<!-- animate:flip NUR im Splitscreen, NICHT im Kiosk-Modus (hands-on
					     gemeldet, 2026-08-06: "die Animation der Kacheln bei Gesamt ist
					     noch komisch, das hüpft so" / "zappelt manchmal einfach so") --
					     im Kiosk-Modus ändert `$lib/gridFit.ts` laufend die berechnete
					     Spaltenzahl/Kachelhöhe (`--kiosk-cols`/`--kiosk-tile-height`), auch
					     OHNE dass sich die tatsächliche Reihenfolge ändert. `animate:flip`
					     kann Größenänderung durch das Raster selbst nicht von einer echten
					     Positionsvertauschung unterscheiden und animiert dann jede
					     Neuberechnung als Sprung mit -- genau das "Hüpfen"/"Zappeln".
					     `duration: 0` macht die Positionierung im Kiosk-Modus wieder
					     augenblicklich, ohne die `animate:flip`-Direktive selbst bedingt
					     entfernen zu müssen (in Svelte nicht direkt möglich). Im
					     Splitscreen (fester Spaltenzahl/keine Rasterneuberechnung) bleibt
					     die sanfte Animation wie gewünscht bestehen. -->
					<div
						class="row"
						class:big={!interactive}
						class:has-error={groupError}
						class:holding={isHolding}
						out:slide={{ duration: 250 }}
						animate:flip={{ duration: interactive ? 350 : 0 }}
					>
						<!-- Der Inhalt bleibt während der Halte-Frist STEHEN und wird nur
						     unsichtbar und untippbar (`.row-content.held`). Genau das ist der
						     Zweck der Pause: die Fläche behält ihre Höhe, ein Finger, der
						     schon zum nächsten Knopf unterwegs ist, trifft ins Leere statt
						     auf einen gerade nachgerückten Knopf.

						     Vorher wurde der Inhalt entfernt und per eigenem `out:slide`
						     weggeklappt. Damit schrumpfte die Kachel schon nach 200 ms auf
						     einen Rest zusammen, blieb dort ~700 ms stehen und klappte am
						     Ende ein ZWEITES Mal weg (der äußere `out:slide`) -- zwei
						     Animationen an fast unsichtbarer Fläche, und der Platzhalter hielt
						     genau die Höhe nicht, für die es ihn gibt (hands-on gemeldet,
						     2026-08-11: "die animation der nachrückpause ist noch komisch").
						     Jetzt gibt es nur noch eine Bewegung: das echte Wegklappen am
						     Ende der Frist. -->
						<div class="row-content" class:held={isHolding} inert={isHolding}>
						<div class="row-main">
							{#if interactive}
								<button class="row-summary" onclick={() => toggleExpanded(group.key)} aria-expanded={expanded}>
									<span class="qty">{group.qty}×</span>
									<span class="name">
										{#if supervision}
											<span class="station-badge">{catalog.stationLabel(group.lines[0].line.stationId)}</span>
										{/if}
										{group.name}
										{#if group.components && group.components.length > 0}<span class="zutaten">{formatComponents(group.components)}</span>{/if}{#if group.note}<span class="note">{group.note}</span>{/if}
										{#if group.direktverkaufQty > 0}
											<!-- Nach Produkt gruppiert verschwinden Direktverkäufe sonst
											     zwischen den Tischbestellungen (hands-on gemeldet,
											     2026-08-11). Sie sind der dringendere Teil: der Gast steht
											     davor und wartet, während eine Tischbestellung ausgetragen
											     wird. -->
											<span
												class="direkt-share"
												title={t('uebersicht.direktAnteilTitel', { anteil: group.direktverkaufQty, anzahl: group.qty })}
											>
												{t('uebersicht.direktAnteil', { anzahl: group.direktverkaufQty })}
											</span>
										{/if}
									</span>
									<span class="wait variant-{waitVariant(groupWait)}">{t('uebersicht.seit', { dauer: formatWaitTime(groupWait) })}</span>
									<span class="chevron-badge" class:open={expanded}>
										<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
											<path d="m6 9 6 6 6-6" />
										</svg>
									</span>
								</button>
								<div class="print-actions">
									<!-- "1×" und "alle" teilen sich eine Sperre (group.key), nicht je eine
									     eigene -- beide würden sonst potenziell dieselbe älteste Zeile
									     gleichzeitig anfassen können. -->
									<button
										class="print-one"
										class:is-pending={pending.has(group.key)}
										class:is-slow={pending.isSlow(group.key)}
										disabled={pending.has(group.key)}
										onclick={() => pending.run(group.key, () => printOldest(group))}
										aria-label={t('uebersicht.einBon')}
										title={pending.isSlow(group.key)
											? t('tischstatus.langsam')
											: t('uebersicht.einBon')}
									>
										{@render actionIcon(group.key, 16)}
										1×
									</button>
									<!-- Bei Menge 1 unsichtbar statt weggelassen (hands-on gemeldet,
									     2026-08-06: "das sollte auch alles eher in einer Linie
									     sein") -- `.row-summary` (flex:1 daneben) füllte sonst je
									     nach An-/Abwesenheit dieses Buttons unterschiedlich viel
									     Breite, wodurch Wartezeit-Spalte und Klapp-Pfeil zeilenweise
									     an unterschiedlichen Stellen landeten. `.print-actions`
									     behält so immer dieselbe Breite. -->
									<button
										class="print-all-group"
										class:invisible={group.qty <= 1}
										class:is-pending={pending.has(group.key)}
										class:is-slow={pending.isSlow(group.key)}
										disabled={group.qty <= 1 || pending.has(group.key)}
										tabindex={group.qty <= 1 ? -1 : 0}
										aria-hidden={group.qty <= 1}
										onclick={() => pending.run(group.key, () => printAll(group))}
										aria-label={t('uebersicht.alleBons')}
										title={pending.isSlow(group.key)
											? t('tischstatus.langsam')
											: t('uebersicht.alleBons')}
									>
										{@render actionIcon(group.key, 16)}
										{t('ausgabe.alle')}
									</button>
								</div>
							{:else}
								<span class="qty">{group.qty}×</span>
								<span class="name">
									{#if supervision}
										<span class="station-badge">{catalog.stationLabel(group.lines[0].line.stationId)}</span>
									{/if}
									{group.name}
									{#if group.components && group.components.length > 0}<span class="zutaten">{formatComponents(group.components)}</span>{/if}{#if group.note}<span class="note">{group.note}</span>{/if}
									<!-- Auch in der Kiosk-Ansicht: dort steht niemand mit dem Finger
									     drauf, aber wartende Gäste sind gerade da die Information,
									     die von Weitem sichtbar sein muss. -->
									{#if group.direktverkaufQty > 0}
										<span class="direkt-share">{t('uebersicht.direktAnteil', { anzahl: group.direktverkaufQty })}</span>
									{/if}
								</span>
							{/if}
						</div>

						<!-- Welche Einheit beim nächsten "1×" tatsächlich drankommt (hands-on
						     gemeldet, 2026-08-10: "wäre es nett, wenn dann auch direkt
						     angezeigt wird, welche bestellung genau beim nächsten abschicken
						     bearbeitet wird ... also sämtliche infos aus der offenen einzelnen
						     bestellung"). Bewusst klein und einzeilig: die Gruppe bleibt die
						     Arbeitseinheit, das hier ist nur die Antwort auf "welchen Bon
						     drucke ich mir damit gerade".
						     `group.lines[0]` ist dieselbe Zeile, die `printOldest()` schickt --
						     inkl. der lokal schon abgezogenen Einheiten (siehe `dispatched`),
						     die Anzeige wandert beim schnellen Abarbeiten also mit. -->
						{#if interactive && next}
							<p class="next-up">
								<span class="next-label">{t('uebersicht.alsNaechstes')}</span>
								{#if next.line.isDirektverkauf}
									<span class="next-direkt" title={t('uebersicht.direktTitel')}>{t('uebersicht.direkt')}</span>
								{/if}
								<span class="next-table">{tischName(next.order.tableLabel)}</span>
								<span class="next-id">#{shortLineId(next.line.lineId)}</span>
								{#if next.order.waiterName}<span class="next-waiter">· {next.order.waiterName}</span>{/if}
								<span class="next-wait">· {t('uebersicht.seit', { dauer: formatWaitTime(minutesSince(next.line.orderedAt)) })}</span>
								{#if next.line.note}<span class="next-note">{next.line.note}</span>{/if}
							</p>
						{/if}
						{#if !interactive}
							<!-- Absolut positioniert statt als Flex-Spalte in `.row-main`
							     (hands-on gemeldet, 2026-08-06: "auch eine Option der
							     Abarbeitung einzelner Posten ... für Tablets direkt an der
							     Station") -- aus genau demselben Grund wie schon bei `.wait`
							     NICHT inline neben dem Namen: der kann auf schmalen
							     Kiosk-Karten mehrzeilig umbrechen, eine Flex-Spalte daneben
							     würde dann wieder mitten im Text landen. Schließt/druckt genau
							     wie "1×" im Splitscreen die älteste Einheit ab. Auf einem
							     reinen Monitor ohne Touch tippt niemand darauf, macht dort also
							     nichts kaputt. -->
							<button
								class="kiosk-check"
								class:is-pending={pending.has(group.key)}
								class:is-slow={pending.isSlow(group.key)}
								disabled={pending.has(group.key)}
								onclick={() => pending.run(group.key, () => printOldest(group))}
								aria-label={t('uebersicht.eineEinheit')}
								title={pending.isSlow(group.key)
									? t('tischstatus.langsam')
									: t('uebersicht.eineEinheit')}
							>
								{@render actionIcon(group.key, 20)}
							</button>
						{/if}
						{#if !interactive}
							<!-- Eigene Zeile statt Flex-Spalte neben `.name` (hands-on
							     gemeldet, 2026-08-05, per Screenshot: die Wartezeit lag über
							     dem mehrzeilig umgebrochenen Namen) -- bei großer Schrift auf
							     schmaleren Kiosk-Karten bricht der Produktname regelmäßig auf
							     mehrere Zeilen um; eine Flex-Spalte daneben, vertikal
							     zentriert auf die ganze (dadurch gewachsene) Zeilenhöhe, landet
							     dann mitten im Text statt sauber daneben. Im normalen Fluss
							     danach kann nichts mehr überlappen, unabhängig davon, wie viele
							     Zeilen der Name braucht. -->
							<span class="wait-line variant-{waitVariant(groupWait)}">{t('uebersicht.seit', { dauer: formatWaitTime(groupWait) })}</span>
						{/if}
						<!-- Direkt an der Produktgruppe statt nur im allgemeinen Banner
						     (hands-on gemeldet, 2026-08-05, per HAR belegt) -- die konkrete
						     Zeile, die das Problem hatte, steckt in der Gruppe drin, auch
						     wenn die Gruppe selbst nach Produkt aggregiert ist. -->
						{#if groupError}
							<p class="row-error" transition:fade={{ duration: 150 }}>⚠ {lineErrors?.get(groupError.line.lineId)}</p>
						{/if}
						{#if interactive && expanded}
							<div class="table-breakdown">
								{#each group.lines as { line, order } (line.lineId)}
									{@const lineWait = minutesSince(line.orderedAt)}
									<div class="breakdown-row">
										<span class="breakdown-table">{tischName(order.tableLabel)}</span>
										<span>
											{line.qty}×
											<span class="line-id" title={t('tischstatus.kennung')}>#{shortLineId(line.lineId)}</span>
											{#if order.waiterName}<span class="muted">· {order.waiterName}</span>{/if}
										</span>
										<span class="breakdown-wait variant-{waitVariant(lineWait)}">{formatWaitTime(lineWait)}</span>
									</div>
								{/each}
							</div>
						{/if}
						</div>
					</div>
				{/each}
			</div>
		{/if}
		</div>
	</div>

	{#if finished.length > 0}
		{#if interactive}
		<!-- Fest unten statt im normalen Fluss (hands-on gemeldet, 2026-08-04) --
		     nimmt immer einen festen Teil der Höhe ein, mit eigener Scrollfläche
		     falls der Inhalt (trotz Deckelung/Ausklappern unten) mehr Platz
		     braucht, als der Bereich hergibt. Bewusst nur hier (rechte/Gesamt-
		     Seite), nicht zusätzlich in StationOpenOrders — sonst taucht
		     dieselbe Historie im Splitscreen zweimal auf. Pro Position statt
		     pro Produkt gruppiert (anders als die Liste oben), weil hier auch
		     Stornos sichtbar bleiben müssen (Ebene 1: "ein Storno verschwindet
		     an der Station nie kommentarlos") — eine Aggregation nach Produkt
		     würde das mit den fertigen Positionen vermischen.

		     Nur die ausführliche Fassung ist an den bedienbaren Splitscreen
		     gebunden -- die reine Kiosk-"Gesamt"-Ansicht bekam sie zunächst
		     ganz weggenommen (hands-on gemeldet, 2026-08-05: "braucht es bei
		     der Ansicht nicht"), auf erneute Nachfrage (2026-08-06, nachdem
		     auch dort einzelne Posten abgehakt werden können) aber als knappe
		     Fassung mit wenig Höhe zurückgeholt, siehe `{:else}` unten. -->
		<div class="panel-footer">
			<h2 class="finished-head" class:big={!interactive}>
				{t('uebersicht.zuletztFertigStorniert')}
				{#if finishedHistoryHours !== null}
					<span class="history-hint">
						{t('uebersicht.verlauf', { stunden: finishedHistoryHours, hoechstens: finishedHistoryLimit })}
					</span>
				{/if}
			</h2>
			<div class="finished-scroll" bind:this={finishedScrollEl}>
				{#each visibleFinishedGroups as group (group.key)}
					{#if group.isBatch}
						{@const batchExpanded = expandedBatchKeys.has(group.key)}
						{@const visibleEntries = !interactive || batchExpanded ? group.entries : group.entries.slice(0, COLLAPSED_BATCH_ROWS)}
						{@const batchError = lineErrors && group.entries.find(({ line }) => lineErrors?.has(line.lineId))}
						<!-- Gemeinsam per Batch gedruckt/abgeschlossen (Ebene 7) -- als
						     Klammer dargestellt, EIN "zurückholen" für die ganze Gruppe statt
						     eines pro Zeile. -->
						<div class="finished-batch" class:big={!interactive} class:has-error={batchError}>
							{#each visibleEntries as { order, line } (line.lineId)}
								<div class="finished-row" class:has-error={lineErrors?.has(line.lineId)}>
									<span>
										<span class="finished-time">{formatTimeShort(line.finishedAt ?? line.orderedAt)}</span>
										{line.qty}× {line.name}
										<span class="line-id" title={t('tischstatus.kennung')}>#{shortLineId(line.lineId)}</span>
										{#if line.printStatus}
											<span
												class="print-status {line.printStatus}"
												title={line.printStatus === 'printed' ? t('uebersicht.bonGedruckt') : t('uebersicht.bonWarteschlange')}
											>
												<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
													<path d="M6 9V2h12v7" />
													<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
													<path d="M6 14h12v8H6z" />
												</svg>
											</span>
										{/if}
										<span class="muted">· {tischName(order.tableLabel)}{order.waiterName ? ` · ${order.waiterName}` : ''}</span>
									</span>
								</div>
							{/each}
							{#if interactive && group.entries.length > COLLAPSED_BATCH_ROWS}
								<button class="batch-row-expander" onclick={() => toggleBatchExpanded(group.key)}>
									{#if batchExpanded}
										{t('uebersicht.einklappen')}
									{:else}
										{t('uebersicht.weitereInGruppe', { anzahl: group.entries.length - COLLAPSED_BATCH_ROWS })}
									{/if}
								</button>
							{/if}
							{#if interactive}
								<button
									class="undo batch-undo"
									class:is-pending={pending.has(group.key)}
									class:is-slow={pending.isSlow(group.key)}
									disabled={pending.has(group.key)}
									onclick={() => pending.run(group.key, () => undoGroup(group))}
								>
									{#if pending.has(group.key)}
										<Spinner size={14} />
										{pending.isSlow(group.key) ? t('ausgabe.dauertLaenger') : t('uebersicht.wirdZurueckgeholt')}
									{:else}
										<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
											<path d="M9 14 4 9l5-5" />
											<path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
										</svg>
										{t('uebersicht.alleZurueckholen', { anzahl: group.entries.length })}
									{/if}
								</button>
							{/if}
							{#if batchError}
								<p class="row-error" transition:fade={{ duration: 150 }}>⚠ {lineErrors?.get(batchError.line.lineId)}</p>
							{/if}
						</div>
					{:else}
						{@const { order, line } = group.entries[0]}
						{@const rowError = lineErrors?.get(line.lineId)}
						<div
							class="finished-row"
							class:cancelled={line.status === 'storniert'}
							class:big={!interactive}
							class:has-error={rowError}
						>
							<span>
								<span class="finished-time">{formatTimeShort(line.finishedAt ?? line.cancelledAt ?? line.orderedAt)}</span>
								{line.qty}× {line.name}
								<span class="line-id" title={t('tischstatus.kennung')}>#{shortLineId(line.lineId)}</span>
								{#if line.printStatus}
									<span
										class="print-status {line.printStatus}"
										title={line.printStatus === 'printed' ? t('uebersicht.bonGedruckt') : t('uebersicht.bonWarteschlange')}
									>
										<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
											<path d="M6 9V2h12v7" />
											<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
											<path d="M6 14h12v8H6z" />
										</svg>
									</span>
								{/if}
								<span class="muted">· {tischName(order.tableLabel)}{order.waiterName ? ` · ${order.waiterName}` : ''}</span>
							</span>
							{#if line.status === 'storniert'}
								<span class="storno-marker">{t('status.storniert')}</span>
							{:else if interactive}
								<button
									class="undo"
									class:is-pending={pending.has(line.lineId)}
									class:is-slow={pending.isSlow(line.lineId)}
									disabled={pending.has(line.lineId)}
									onclick={() => pending.run(line.lineId, () => onSetStatus?.(line.lineId, 'offen'))}
								>
									{#if pending.has(line.lineId)}
										<Spinner size={14} />
										{pending.isSlow(line.lineId) ? t('ausgabe.dauertLaenger') : t('uebersicht.wirdZurueckgeholt')}
									{:else}
										<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
											<path d="M9 14 4 9l5-5" />
											<path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
										</svg>
										{t('uebersicht.zurueckholen')}
									{/if}
								</button>
							{/if}
						</div>
						{#if rowError}
							<p class="row-error" transition:fade={{ duration: 150 }}>⚠ {rowError}</p>
						{/if}
					{/if}
				{/each}
				{#if interactive && finishedGroups.length > COLLAPSED_FINISHED_GROUPS}
					<button class="finished-expander" onclick={() => (finishedExpanded = !finishedExpanded)}>
						{#if finishedExpanded}
							{t('uebersicht.einklappen')}
						{:else}
							{t('uebersicht.weitereAnzeigen', { anzahl: finishedGroups.length - COLLAPSED_FINISHED_GROUPS })}
						{/if}
					</button>
				{/if}
			</div>
		</div>
		{:else}
			<!-- Kompakte Fassung fuer die Kiosk-"Gesamt"-Ansicht (hands-on
			     gemeldet, 2026-08-06: "Zuletzt/Fertig-Info dann eher mit wenig
			     Hoehe im unteren Bereich rein, mit wenigen Elementen") -- kein
			     Gruppieren nach Batch, keine Ausklapper, nur eine kurze
			     Bestaetigung "das ist gerade fertig geworden" fuer jemanden, der
			     von einem Tablet direkt an der Station aus ueber die Kacheln
			     oben abhakt. `finished` selbst reicht (bereits absteigend
			     sortiert) ohne die Gruppierungslogik der ausfuehrlichen Fassung.

			     Auf erneute Nachfrage (2026-08-06) um zwei Punkte erweitert:
			     "so viele anzeigen wie auf der Bildschirmbreite Platz haben"
			     -- statt einer festen Anzahl (KIOSK_FINISHED_COUNT) grosszuegig
			     viele rendern (`slice`-Obergrenze nur als Sicherheitsnetz gegen
			     unnoetig viel DOM) und CSS selbst entscheiden lassen, wie viele
			     in eine Zeile passen (`flex-wrap: nowrap` + `overflow: hidden`
			     am Container -- der Rest wird einfach nicht gerendert sichtbar,
			     kein Scrollen noetig); "Option zum Zurueckholen ergaenzen und
			     auch anzeigen, ob Druck iO war" -- derselbe Druckstatus-Icon
			     wie in der ausfuehrlichen Fassung, plus ein kleiner
			     Zurueckholen-Button (nur bei nicht storniert). -->
			<div class="kiosk-finished">
				<h2 class="kiosk-finished-head">{t('uebersicht.zuletztFertig')}</h2>
				<div class="kiosk-finished-strip">
					{#each finished.slice(0, KIOSK_FINISHED_COUNT) as { order, line } (line.lineId)}
						<span class="kiosk-finished-chip" class:cancelled={line.status === 'storniert'}>
							{line.qty}× {line.name} <span class="muted">· {tischName(order.tableLabel)}</span>
							{#if line.printStatus}
								<span
									class="print-status {line.printStatus}"
									title={line.printStatus === 'printed' ? t('uebersicht.bonGedruckt') : t('uebersicht.bonWarteschlange')}
								>
									<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
										<path d="M6 9V2h12v7" />
										<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
										<path d="M6 14h12v8H6z" />
									</svg>
								</span>
							{/if}
							{#if line.status === 'storniert'}
								<span class="storno-marker">{t('status.storniert')}</span>
							{:else}
								<button
									class="kiosk-finished-undo"
									class:is-pending={pending.has(line.lineId)}
									class:is-slow={pending.isSlow(line.lineId)}
									disabled={pending.has(line.lineId)}
									onclick={() => pending.run(line.lineId, () => onSetStatus?.(line.lineId, 'offen'))}
									aria-label={t('uebersicht.zurueckholenAktion')}
									title={pending.isSlow(line.lineId) ? t('uebersicht.zurueckholenLangsam') : t('uebersicht.zurueckholenAktion')}
								>
									{#if pending.has(line.lineId)}
										<Spinner size={13} />
									{:else}
										<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
											<path d="M9 14 4 9l5-5" />
											<path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
										</svg>
									{/if}
								</button>
							{/if}
						</span>
					{/each}
				</div>
			</div>
		{/if}
	{/if}
</div>

<style>
	.panel {
		display: flex;
		flex-direction: column;
		height: 100%;
	}

	.panel-header {
		flex-shrink: 0;
	}

	.panel-body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		/* Seiten-Hintergrund statt des scroll-shadows-Defaults (Sheet-Oberfläche
		   --color-surface) -- hier keine Karte auf der Seite, sondern die
		   Komponente füllt die Seite selbst. */
		--scroll-shadow-bg: var(--color-bg);
	}

	/* Ziel des dynamischen Kiosk-Zooms (siehe $effect oben) -- eigener
	   Wrapper statt direkt auf `.panel-body`, damit `container.clientHeight`
	   beim Messen die feste, vom Layout vorgegebene Fläche bleibt und nicht
	   selbst durch den `zoom` des eigenen Inhalts verändert wird. Im
	   bedienbaren Splitscreen bleibt er unangetastet (kein `zoom` gesetzt). */
	.kiosk-fit {
		height: 100%;
	}

	/* Immer sichtbarer, statisch Platz einnehmender unterer Bereich (hands-on
	   gemeldet, 2026-08-04) -- "Zuletzt fertig" soll nicht mit der eigentlichen
	   Arbeitsliste mitscrollen und aus dem Blick geraten können. Eigene
	   Scrollfläche für den Fall, dass selbst die gedeckelte/eingeklappte
	   Historie mehr Höhe braucht, als der reservierte Anteil hergibt. */
	.panel-footer {
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		max-height: 38%;
		margin-top: var(--space-2);
		padding-top: var(--space-3);
		border-top: 2px solid var(--color-border);
	}

	.finished-scroll {
		overflow-y: auto;
		min-height: 0;
	}

	/* Kompakte Kiosk-Fassung (hands-on gemeldet, 2026-08-06: "mit wenig Höhe
	   ... mit wenigen Elementen") -- bewusst deutlich flacher als
	   `.panel-footer` (kein `max-height: 38%`, keine eigene Scrollfläche),
	   eine einzelne Zeile aus kleinen Chips statt einer Liste. */
	.kiosk-finished {
		flex-shrink: 0;
		margin-top: var(--space-2);
		padding-top: var(--space-2);
		border-top: 2px solid var(--color-border);
	}

	.kiosk-finished-head {
		margin: 0 0 var(--space-2);
		font-size: 1rem;
		font-weight: 700;
		color: var(--color-text-muted);
	}

	/* `nowrap` + `overflow: hidden` statt `wrap` (hands-on gemeldet,
	   2026-08-06: "so viele anzeigen wie auf der Bildschirmbreite Platz
	   haben") -- eine Zeile bleibt "wenig Höhe", wie viele Chips tatsächlich
	   hineinpassen, entscheidet allein die verfügbare Breite; überzählige
	   werden einfach nicht sichtbar gerendert, kein Scrollen/Ausklappen nötig
	   (KIOSK_FINISHED_COUNT oben ist nur noch ein DOM-Sicherheitsnetz). */
	.kiosk-finished-strip {
		display: flex;
		flex-wrap: nowrap;
		overflow: hidden;
		gap: var(--space-2);
	}

	/* Neutraler Grauton statt Grün (hands-on gemeldet, 2026-08-06: "sonst
	   sieht man das grüne Drucker-Icon schlecht") -- ein grüner Chip-
	   Hintergrund ließ das ebenfalls grüne "gedruckt"-Icon (`.print-status.
	   printed`) kaum noch hervortreten. "Fertig" ist hier ohnehin der
	   Normalfall jeder Zeile in dieser Leiste, keine eigene Statusfarbe
	   nötig -- nur `.cancelled` (siehe unten) markiert weiterhin farblich
	   den abweichenden Fall. */
	.kiosk-finished-chip {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		gap: 0.35em;
		padding: 0.4em 0.5em 0.4em 0.8em;
		border-radius: 999px;
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		color: var(--color-text);
		font-size: 1rem;
		font-weight: 600;
		white-space: nowrap;
	}

	.kiosk-finished-chip.cancelled {
		background: var(--color-crit-bg);
		color: var(--color-crit);
	}

	.kiosk-finished-chip .muted {
		font-weight: 500;
	}

	.kiosk-finished-chip .print-status {
		margin: 0;
	}

	.kiosk-finished-undo {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.8em;
		height: 1.8em;
		border: none;
		border-radius: 999px;
		background: rgb(0 0 0 / 8%);
		color: inherit;
		cursor: pointer;
	}

	.kiosk-finished-undo:disabled {
		opacity: 0.5;
		cursor: default;
	}

	h2 {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: 1.05rem;
		margin: 0 0 var(--space-3);
	}

	/* Standalone "Gesamt"-Ansicht: reine Infoanzeige für einen entfernten Monitor,
	   entsprechend groß und bildschirmfüllend statt für Fingertipp-Bedienung
	   (hands-on gemeldet, 2026-08-05: "immer alles möglichst groß angezeigt"
	   -- nochmal deutlich vergrößert gegenüber dem ersten Entwurf). */
	h2.big {
		font-size: 2.6rem;
	}

	.finished-head {
		/* Kein extra margin-top mehr nötig -- `.panel-footer` (siehe oben) hat
		   bereits einen eigenen oberen Trennrand/Abstand, seit "Zuletzt fertig"
		   ein fest stehender Fußbereich statt Teil des normalen Flusses ist. */
		flex-shrink: 0;
	}

	/* Zeigt, wie weit die Liste tatsächlich zurückreicht (hands-on gemeldet,
	   2026-08-05) -- noch eine feste Zahl vom Server, kein Setting. */
	.history-hint {
		font-size: 0.75em;
		font-weight: 500;
		color: var(--color-text-muted);
	}

	/* Rein rund (border-radius: 999px + min-width == height) sah bei
	   dreistelligen Werten gequetscht aus (hands-on gemeldet, in der
	   geteilten Dev-DB durch reinen Testverlauf real erreicht: "393") --
	   feste Breite gegen eine Mindesthöhe getauscht, damit 3 Stellen
	   bequem Platz haben, statt einen perfekten Kreis erzwingen zu wollen. */
	.total {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-radius: var(--radius);
		min-width: 2.2em;
		height: 1.8em;
		padding: 0 0.5em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 1rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.total.big {
		min-width: 3.2em;
		height: 2.6em;
		padding: 0 0.6em;
		font-size: 2rem;
	}

	.empty {
		color: var(--color-text-muted);
	}

	.empty.big {
		font-size: 2.2rem;
	}

	/* "Alles erledigt" in der Kiosk-Gesamtansicht (Feedback Weihnachtsfeier
	   2026-12-19): ganze Fläche grün, Haken und Text so groß, dass man es
	   quer durch die Küche sieht. Die Kopfzeile (Uhr) und "Zuletzt fertig"
	   bleiben, liegen aber mit auf Grün. */
	/* Feste Farben statt --color-ok: dessen Dunkelmodus-Wert ist ein helles
	   Grün, auf dem weiße Schrift kaum lesbar wäre. */
	.panel.alles-erledigt {
		background: #1f7a3d;
		color: #fff;
	}

	/* `scroll-shadows` (global) malt dem Körper einen eigenen hellen
	   Hintergrund samt Schatten-Verlauf -- im Browser gesehen: ohne das blieb
	   die Mitte weiß mit weißer Schrift. */
	.panel.alles-erledigt .panel-body {
		background: transparent;
	}

	.panel.alles-erledigt :global(.clock),
	.panel.alles-erledigt :global(.clock-hint),
	.panel.alles-erledigt :global(.history-hint),
	.panel.alles-erledigt :global(.muted) {
		color: inherit;
		opacity: 0.85;
	}

	.erledigt {
		height: 100%;
		min-height: 50vh;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		text-align: center;
	}

	.erledigt svg {
		width: min(30vh, 40vw);
		height: min(30vh, 40vw);
	}

	.erledigt-titel {
		margin: 0;
		font-size: clamp(3rem, 9vw, 8rem);
		font-weight: 800;
		line-height: 1.05;
	}

	.erledigt-text {
		margin: 0;
		font-size: clamp(1.5rem, 3vw, 2.6rem);
		opacity: 0.9;
	}

	.rows {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	/* Kiosk-Übersicht ("Gesamt", hands-on gemeldet, 2026-08-05: "immer alles
	   möglichst groß ... für einen großen Monitor") -- die Spaltenzahl kam
	   zunächst aus einer festen `minmax(20rem, 1fr)`-Breite (`auto-fill`).
	   Auf Nachfrage ("warum werden die Kacheln nicht so umgelegt, dass diese
	   maximiert die gesamte Darstellungsfläche einnehmen?", 2026-08-06) durch
	   eine tatsächlich berechnete Spaltenzahl ersetzt (`--kiosk-cols`, siehe
	   `$lib/gridFit.ts` + der zugehörige `$effect` oben) -- die sucht die
	   Spaltenzahl, die Breite×Höhe für die tatsächliche Kachelanzahl am besten
	   ausfüllt, statt nur einer festen Mindestbreite zu folgen.
	   `align-content: start` bleibt trotzdem wichtig (hands-on gemeldet,
	   2026-08-05, per Screenshot: "der Platz wird schlichtweg schlecht
	   genutzt, wenig Text für den vielen Platz") -- ohne das verteilt Grid
	   übrig bleibende Höhe standardmäßig auf alle Zeilen (`align-content:
	   normal` verhält sich hier wie `stretch`), jede Karte würde dadurch
	   nochmal zusätzlich über die berechnete Höhe hinaus aufgebläht. */
	@media (min-width: 1100px) {
		.rows.kiosk {
			display: grid;
			grid-template-columns: repeat(var(--kiosk-cols, 4), 1fr);
			align-items: start;
			align-content: start;
			gap: var(--space-3);
		}
	}

	.row {
		position: relative;
		display: flex;
		flex-direction: column;
		/* Bezugsgröße für die Umbruch-Regeln weiter unten -- die Spalte ist auch
		   auf einem breiten Bildschirm schmal, siehe StationOpenOrders.svelte. */
		container-type: inline-size;
		padding: var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	/* Leerer Platzhalter während der Halte-Frist (hands-on gemeldet,
	   2026-08-06) -- bewusst kein "Fehler"-Look (kein Rand, kein Muster),
	   nur ein blasser Rest der Fläche, der gleich sichtbar kollabiert
	   (`out:slide` am Element selbst). */
	.row.holding {
		border-color: transparent;
		background: color-mix(in srgb, var(--color-surface) 40%, transparent);
	}

	/* Der Inhalt wird ausgeblendet, behält aber seinen Platz -- die Fläche
	   darf während der Halte-Frist NICHT schrumpfen, sonst rückt genau das
	   nach, was die Pause verhindern soll. `visibility` statt `display`/
	   Entfernen: der Platz bleibt reserviert, und nichts ist mehr anklickbar
	   (zusätzlich `inert` im Template, damit auch Tastatur und Screenreader
	   nicht hineinlaufen). */
	.row-content.held {
		visibility: hidden;
	}

	/* Kleiner Abhak-Button in der Kachel-Ansicht (hands-on gemeldet,
	   2026-08-06) -- absolut in der Ecke statt in der Flex-Zeile neben dem
	   (ggf. mehrzeiligen) Namen, siehe Kommentar im Template. */
	.kiosk-check {
		position: absolute;
		bottom: var(--space-3);
		right: var(--space-3);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 2.6rem;
		height: 2.6rem;
		border: 2px solid var(--color-accent);
		border-radius: 999px;
		background: var(--color-surface);
		color: var(--color-accent);
		cursor: pointer;
	}

	.kiosk-check:disabled {
		opacity: 0.5;
		cursor: default;
	}

	/* Mindesthöhe statt reinem Inhalts-Schrumpfen (hands-on gemeldet,
	   2026-08-05: "die Kacheln sind noch ungleichmäßig groß") -- eine Karte
	   ohne Anmerkung war spürbar kürzer als eine mit, wirkte neben ihr wie
	   zufällig unterschiedlich groß. `--kiosk-tile-height` (berechnet, siehe
	   `$lib/gridFit.ts`) füllt jetzt gezielt die verfügbare Fläche statt einer
	   festen 11rem-Zahl -- die bleibt nur noch als Fallback, bevor die erste
	   Messung überhaupt greift. Eine Karte MIT Anmerkung darf weiterhin (zu
	   Recht) etwas höher werden als die berechnete Zielgröße, sie hat ja
	   tatsächlich mehr Inhalt -- deshalb `min-height`, keine feste `height`. */
	.row.big {
		padding: var(--space-5) var(--space-4);
		min-height: var(--kiosk-tile-height, 11rem);
	}

	/* Umhüllt den gesamten Inhalt außer dem Halte-Platzhalter (siehe Template) --
	   eigener `out:slide`-Träger, damit das Verschwinden des Inhalts selbst
	   (isHolding wird wahr) genauso sichtbar schrumpft wie das spätere echte
	   Entfernen der Kachel, statt instantan auf die leere Platzhalterhöhe zu
	   springen. Reiner Spalten-Wrapper, keine eigene Optik -- entspricht genau
	   dem vorherigen direkten Kind-Layout von `.row`. */
	.row-content {
		display: flex;
		flex-direction: column;
	}

	.row-main {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}

	/*
	 * Handy-Breite (hands-on gemeldet, 2026-08-13: "sonst reicht die breite
	 * nicht"): Menge, Name, Wartezeit, Klapp-Pfeil und die beiden
	 * Druck-Knöpfe in einer Zeile ergeben rund 500 px Mindestbreite -- auf
	 * 390 px lief die Zeile rechts aus dem Bild, und ausgerechnet die
	 * Aktionen waren abgeschnitten.
	 *
	 * Gestapelt: oben Menge und Name (danach wird gesucht), darunter
	 * Wartezeit und Aktionen nebeneinander. Trefferflächen bleiben gleich
	 * groß.
	 */

	.row-summary {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		flex: 1;
		min-width: 0;
		border: none;
		background: none;
		font: inherit;
		color: inherit;
		text-align: left;
		padding: 0;
		min-height: var(--tap-min);
		cursor: pointer;
	}

	/* Deutlich sichtbarer als ein bloßes Icon -- eigener runder Rahmen macht
	   auf den ersten Blick klar, dass hier etwas antippbar/aufklappbar ist. */
	.chevron-badge {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 2em;
		height: 2em;
		border-radius: 999px;
		border: 1px solid var(--color-accent);
		color: var(--color-accent);
		transition: transform 0.15s ease;
	}

	.chevron-badge.open {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		transform: rotate(180deg);
	}

	/* Aufklappbare Aufschlüsselung, welche Tische diesen Posten noch
	   bekommen -- genau andersherum gruppiert als StationOpenOrders (dort
	   Tisch -> Produkte, hier Produkt -> Tische). */
	.table-breakdown {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin-top: var(--space-2);
		padding-top: var(--space-2);
		border-top: 1px solid var(--color-border);
	}

	.breakdown-row {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-2);
		font-size: 0.88rem;
		padding: 0 var(--space-1);
	}

	.breakdown-table {
		font-weight: 600;
	}

	/* Schwellwerte noch nicht final (siehe waitVariant in orderStatus.ts) --
	   Farblogik bewusst identisch zu statusVariant, damit sie sich wie der
	   Rest der App liest. */
	.breakdown-wait {
		flex-shrink: 0;
		font-weight: 700;
	}

	.breakdown-wait.variant-ok {
		color: var(--color-text-muted);
	}

	.breakdown-wait.variant-warn {
		color: var(--color-warn);
	}

	.breakdown-wait.variant-crit {
		color: var(--color-crit);
	}

	.print-actions {
		display: flex;
		gap: var(--space-2);
		flex-shrink: 0;
	}

	/* Nimmt weiterhin Platz ein, ist aber weder sichtbar noch antippbar --
	   siehe Kommentar im Template ("in einer Linie"-Ausrichtung). */
	.print-all-group.invisible {
		visibility: hidden;
		pointer-events: none;
	}

	.print-one,
	.print-all-group {
		display: inline-flex;
		align-items: center;
		gap: 0.3em;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-accent);
		background: var(--color-surface);
		color: var(--color-accent);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}

	/* Gesperrt, solange die eigene Anfrage läuft (hands-on gemeldet,
	   2026-08-05) -- verhindert Doppel-Tap bei langsamer Verbindung, siehe
	   pendingActions.svelte.ts. */
	.print-one:disabled,
	.print-all-group:disabled,
	.undo:disabled {
		opacity: 0.5;
		cursor: default;
	}

	/* Läuft gerade: hervorheben statt ausgrauen (hands-on gemeldet,
	   2026-08-10) -- das gerade bearbeitete Element soll auffallen, nicht
	   verschwinden. Überschreibt deshalb bewusst das :disabled-Ausgrauen. */
	.print-one.is-pending,
	.print-all-group.is-pending,
	.undo.is-pending,
	.kiosk-check.is-pending,
	.kiosk-finished-undo.is-pending {
		opacity: 1;
		border-color: var(--color-accent);
		color: var(--color-accent);
		background: var(--color-accent-soft);
	}

	/* Dauert ungewöhnlich lange -- Warnfarbe, damit "läuft" und "hängt
	   vermutlich" unterscheidbar bleiben. */
	.print-one.is-slow,
	.print-all-group.is-slow,
	.undo.is-slow,
	.kiosk-check.is-slow,
	.kiosk-finished-undo.is-slow {
		border-color: var(--color-warn);
		color: var(--color-warn);
		background: var(--color-warn-bg);
	}

	/* Kiosk-Kopfzeile als echte Zeile über die volle Breite (hands-on
	   gemeldet, 2026-08-05, per Screenshot) -- Titel links, Uhr rechtsbündig,
	   statt beides übereinander nur in der linken oberen Ecke zu stapeln und
	   den Rest der Breite leer zu lassen. */
	.kiosk-header-row {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--space-4);
	}

	.clock-block {
		text-align: right;
	}

	/* Wanduhr für die Vollbild-"Gesamt"-Ansicht -- von Weitem lesbar, ohne
	   dass jemand an die Station herantreten muss, um die Uhrzeit zu sehen. */
	.clock-hint {
		margin: 0;
		font-size: 1rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.clock {
		margin: 0;
		font-size: 4.5rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: var(--color-text-muted);
	}

	.hint {
		margin: 0 0 var(--space-4);
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.hint strong {
		color: var(--color-text);
	}

	.sort-switch {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		margin: 0 0 var(--space-4);
	}

	.sort-switch::before {
		content: 'Sortieren:';
		font-size: 0.8rem;
		color: var(--color-text-muted);
		margin-right: var(--space-1);
	}

	.sort-switch button {
		/* 44px Mindestgröße (HIG-Abgleich 2026-11-17, vorher 32px). */
		min-height: 2.75rem;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.sort-switch button.active {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	/* Ein `<button>`, kein reiner Hinweis-`<div>` (hands-on gemeldet,
	   2026-08-04): Antippen scrollt gleich mit nach ganz oben. */
	.scroll-hint {
		position: sticky;
		top: 0;
		z-index: 6;
		display: inline-flex;
		align-items: center;
		gap: 0.4em;
		margin-bottom: var(--space-3);
		padding: 0.4em var(--space-3);
		border: none;
		border-radius: 999px;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-size: 0.8rem;
		font-weight: 700;
		font-family: inherit;
		box-shadow: 0 2px 8px rgb(0 0 0 / 20%);
		cursor: pointer;
	}

	.finished-time {
		font-weight: 700;
		color: var(--color-text-muted);
		margin-right: 0.4em;
	}

	/* Anzahl und Artikelname sind die wichtigsten Infos auf den ersten Blick
	   (hands-on gemeldet, 2026-08-04: einfache Sichtbarkeit aus der Distanz
	   in der Küche) -- deutlich größer als der Rest der Zeile. */
	.qty {
		font-size: 1.7rem;
		font-weight: 700;
		min-width: 2.5ch;
		flex-shrink: 0;
	}

	/* `--kiosk-content-scale` (berechnet, siehe $lib/gridFit.ts) statt einer
	   festen 3.6rem-Zahl (hands-on gemeldet, 2026-09-01, per Screenshot: "die
	   schriftgrößenaussnutzung der gesamtansicht ist immer noch nicht
	   maximiert") -- wächst/schrumpft mit der tatsächlich berechneten
	   Kachelgröße, `1` ergibt exakt den bisherigen festen Wert. */
	.row.big .qty {
		font-size: calc(3.6rem * var(--kiosk-content-scale, 1));
		min-width: 3ch;
	}

	.name {
		flex: 1;
		font-size: 1.3rem;
		font-weight: 600;
		min-width: 0;
		/* Sonst läuft ein langer Name aus seiner Box und unter die Knöpfe --
		   gemessen 2026-08-16: 24 px Box, 92 px Inhalt. */
		overflow-wrap: anywhere;
	}

	.row.big .name {
		font-size: calc(2.4rem * var(--kiosk-content-scale, 1));
	}

	/* Chip/Badge statt reinem kursiven Fließtext (hands-on gemeldet,
	   2026-09-01: "Sonderwünsche müssen in den Ausgabeansichten deutlicher
	   dargestellt werden ... mache Vorschläge" -- unter mehreren als Vorschau
	   gezeigten Varianten gewählt). Bewusst NICHT `--color-crit` (Rot): das
	   ist in dieser Ansicht schon für "Wartezeit kritisch" reserviert (siehe
	   `.wait`/`.wait-line`), ein roter Sonderwunsch-Rahmen ließe sich damit
	   verwechseln. Gleiche Bildsprache wie die Sonderwunsch-Vorschläge im
	   Bearbeiten-Dialog (LineEditor.svelte, `.note-chip`) -- eigene Regel
	   hier, weil Svelte-Styles komponentenweise gekapselt sind, keine
	   austauschbare globale Klasse.
	   `width: fit-content` statt `inline-block`: bleibt so auf einer eigenen
	   Zeile unter dem (ggf. mehrzeilig umgebrochenen) Namen -- ein reines
	   `inline-block` säße sonst mitten im Textfluss, oft mitten im Wort. */
	.note {
		display: block;
		width: fit-content;
		margin-top: 0.3em;
		padding: 0.15em 0.7em;
		border-radius: 999px;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-size: 0.82rem;
		font-style: normal;
		font-weight: 700;
	}

	/* Zutaten eines gemischten Getränks (Migration 0037). Bewusst NICHT kursiv
	   und etwas kräftiger als der Sonderwunsch: Für den Ausschank ist das die
	   eigentliche Arbeitsanweisung, keine Randbemerkung. */
	.zutaten {
		display: block;
		font-size: 0.82rem;
		font-weight: 600;
		color: var(--color-text);
	}

	/* "als Nächstes": bewusst zurückhaltend -- die Gruppenzeile darüber bleibt
	   der Blickfang, das hier beantwortet nur die Rückfrage "welcher Bon ist
	   das konkret". Umbrechend statt abgeschnitten, damit auch ein längerer
	   Sonderwunsch vollständig lesbar bleibt. */
	.next-up {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.35em;
		margin: 0.15em 0 0;
		padding-left: 0.2em;
		font-size: 0.78rem;
		color: var(--color-text-muted);
	}

	.next-label {
		text-transform: uppercase;
		letter-spacing: 0.04em;
		font-size: 0.9em;
		opacity: 0.75;
	}

	.next-table {
		font-weight: 700;
		color: var(--color-text);
	}

	.next-id {
		font-family: var(--font-mono, ui-monospace, monospace);
	}

	.next-direkt {
		font-weight: 700;
		color: var(--color-warn);
	}

	/* Am Produktnamen, nicht in einer eigenen Zeile: die Zeilenhöhe der Liste
	   bleibt gleich, und der Hinweis steht dort, wo beim Überfliegen ohnehin
	   hingeschaut wird. Warnfarbe wie beim Streifen in "Offene Bestellungen",
	   damit dieselbe Sache links und rechts gleich aussieht. */
	.direkt-share {
		display: inline-block;
		margin-left: var(--space-2);
		padding: 0.1em 0.5em;
		border-radius: var(--radius-sm);
		background: var(--color-warn-bg);
		color: var(--color-warn);
		font-size: 0.75em;
		font-weight: 700;
		/* Kein `nowrap` mehr: bei einer hohen Direktverkauf-Menge ("⚡ 27×
		   Direktverkauf") lief die Kachel bei schmalen Stationsdisplays um ein
		   paar Pixel aus ihrer Box -- derselbe Fehlertyp wie beim Artikelnamen
		   selbst (2026-08-16), nur an einem eigenen `white-space: nowrap`
		   hängend, das `overflow-wrap` auf `.name` nicht überschreiben konnte.
		   `inline-block` + `overflow-wrap` lässt das Badge notfalls selbst
		   umbrechen, statt über den Rand zu laufen. */
		overflow-wrap: anywhere;
		max-width: 100%;
	}

	.row.big .direkt-share {
		font-size: 0.55em;
	}

	.next-note {
		font-style: italic;
	}

	.row.big .note {
		font-size: calc(1.4rem * var(--kiosk-content-scale, 1));
		padding: 0.2em 0.9em;
	}

	/* Nur in der Supervisions-Ansicht sichtbar (mehrere Stationen kombiniert) -- unaufdringlich, kein Farbcode wie ein Warn-Badge. */
	.station-badge {
		display: inline-block;
		margin-right: 0.4em;
		padding: 0.1em 0.5em;
		border-radius: 999px;
		background: var(--color-accent-soft);
		color: var(--color-accent);
		font-size: 0.72rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.02em;
	}

	.wait {
		/* `min-width` allein half nicht -- der Inhalt ("seit 118:12 h" u. Ä.)
		   ist meist ohnehin breiter als jeder sinnvolle Mindestwert, dann hat
		   text-align:right keine sichtbare Wirkung mehr. Feste Breite statt
		   Mindestbreite macht daraus eine echte Spalte, die bei jeder Zeile
		   gleich breit ist, unabhängig vom Namenstext davor. */
		flex: 0 0 auto;
		width: 5.5em;
		white-space: nowrap;
		text-align: right;
		font-size: 0.82rem;
		font-variant-numeric: tabular-nums;
	}

	/* Farblich nach Wartedauer (hands-on gemeldet, 2026-08-05) -- dieselben
	   Schwellwerte/Farben wie schon in der aufgeklappten Tisch-Aufschlüsselung
	   (`.breakdown-wait`), jetzt auch auf der eigentlich sichtbaren
	   Zeitangabe pro Produktgruppe. Gilt für beide Varianten (`.wait` als
	   Flex-Spalte im Splitscreen, `.wait-line` als eigene Zeile im Kiosk). */
	.wait.variant-ok,
	.wait-line.variant-ok {
		color: var(--color-text-muted);
	}

	.wait.variant-warn,
	.wait-line.variant-warn {
		color: var(--color-warn);
	}

	.wait.variant-crit,
	.wait-line.variant-crit {
		color: var(--color-crit);
	}

	/* Eigene Zeile statt Flex-Spalte im Kiosk-Modus (hands-on gemeldet,
	   2026-08-05, per Screenshot: überlappte sonst mit einem mehrzeilig
	   umgebrochenen Produktnamen, siehe Kommentar im Template). */
	.wait-line {
		display: block;
		margin-top: 0.2em;
		/* Erscheint nur im Kiosk-Modus (siehe Template) -- `--kiosk-content-
		   scale` ist dort immer gesetzt, kein `.row.big`-Präfix nötig wie bei
		   .qty/.name, die es auch im Splitscreen ohne diese Variable gibt. */
		font-size: calc(1.4rem * var(--kiosk-content-scale, 1));
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.finished-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
		border-bottom: 1px solid var(--color-border);
		font-size: 0.92rem;
		opacity: 0.75;
	}

	.finished-row.big {
		font-size: 1.5rem;
		padding: var(--space-3);
	}

	.finished-row.cancelled {
		opacity: 1;
		background: var(--color-crit-bg);
	}

	/* Gleiche Behandlung wie bei den offenen Positionen (StationOpenOrders) --
	   roter Rand plus Fließtext-Meldung direkt an der betroffenen Zeile, nicht
	   nur im allgemeinen Banner (hands-on gemeldet, 2026-08-05, per HAR belegt). */
	.row.has-error,
	.finished-row.has-error,
	.finished-batch.has-error {
		border-color: var(--color-crit);
	}

	.row.has-error {
		border-width: 2px;
	}

	.row-error {
		margin: var(--space-1) 0 0;
		font-size: 0.82rem;
		font-weight: 700;
		color: var(--color-crit);
	}

	.finished-batch .row-error {
		padding: 0 var(--space-3);
	}

	.muted {
		color: var(--color-text-muted);
	}

	/* Kurzkennung (hands-on gemeldet, 2026-08-04): gleiche Positionen an
	   einem Tisch sehen sonst identisch aus, ohne sichtbare Unterscheidung
	   lässt sich ein gedruckter Bon keiner bestimmten Position zuordnen. */
	/* Etwas größer als der ursprüngliche Erstwurf (hands-on gemeldet,
	   2026-08-04) -- stand hier ohnehin schon direkt neben dem Besteller. */
	.line-id {
		font-size: 0.85em;
		font-family: monospace;
		color: var(--color-text-muted);
		opacity: 0.85;
	}

	/* Drucker-Icon bei "Zuletzt fertig" (hands-on gemeldet, 2026-08-05) -- nur
	   sichtbar, wenn für diese Position überhaupt ein Druck-Job existiert
	   (line.printStatus ist sonst null, siehe orderStatus.ts), also nur im
	   tatsächlichen Bon-Arbeitsablauf, nicht bei jeder x-beliebigen Position. */
	.print-status {
		display: inline-flex;
		vertical-align: -0.15em;
		margin-left: 0.3em;
		color: var(--color-text-muted);
		opacity: 0.55;
	}

	.print-status.printed {
		color: var(--color-ok);
		opacity: 1;
	}

	.storno-marker {
		flex-shrink: 0;
		font-size: 0.8rem;
		font-weight: 700;
		color: var(--color-crit);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.undo {
		display: inline-flex;
		align-items: center;
		gap: 0.3em;
		flex-shrink: 0;
		border: none;
		background: none;
		color: var(--color-accent);
		font-weight: 600;
		cursor: pointer;
		min-height: 2.2em;
	}

	/* "Zuletzt fertig" zeigt standardmäßig nur die neuesten paar Ereignisse
	   (hands-on gemeldet, 2026-08-04) -- der Rest bleibt einen Tap entfernt
	   statt die Liste bei vielen Ereignissen unübersichtlich lang zu machen. */
	.finished-expander {
		display: block;
		width: 100%;
		margin-top: var(--space-2);
		padding: 0.5em;
		border: 1px dashed var(--color-border);
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-muted);
		font-size: 0.82rem;
		font-weight: 600;
		text-align: center;
		cursor: pointer;
	}

	/* Dieselbe Idee wie .finished-expander, aber innerhalb einer einzelnen
	   Batch-Klammer -- schlanker/linksbündig statt eines vollen Balkens,
	   damit klar bleibt, dass es zu DIESER Gruppe gehört, nicht zur ganzen Liste. */
	.batch-row-expander {
		align-self: flex-start;
		margin: 0.2em 0 0.4em;
		padding: 0.2em 0;
		border: none;
		background: none;
		color: var(--color-accent);
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
	}

	/* Klammer für gemeinsam per Batch abgeschlossene Zeilen -- linker Rahmen
	   statt einzelner Trennlinien macht auf einen Blick klar, dass diese
	   Zeilen zusammengehören, auch ohne den geteilten Zeitstempel zu lesen. */
	.finished-batch {
		display: flex;
		flex-direction: column;
		margin: var(--space-1) 0;
		padding-left: var(--space-3);
		padding-bottom: var(--space-2);
		border-left: 3px solid var(--color-accent);
		/* Fehlte bisher (hands-on gemeldet, 2026-08-04): einzelne Zeilen haben
		   eine untere Trennlinie zum nächsten Eintrag, eine ganze Batch-Klammer
		   endete dagegen übergangslos -- jetzt derselbe Abschluss wie bei
		   .finished-row. */
		border-bottom: 1px solid var(--color-border);
		opacity: 0.75;
	}

	.finished-batch .finished-row {
		border-bottom: none;
		padding: var(--space-1) var(--space-3);
	}

	.finished-batch.big .finished-row {
		font-size: 1.5rem;
		padding: var(--space-2) var(--space-3);
	}

	.batch-undo {
		align-self: flex-start;
		padding: var(--space-1) var(--space-3);
		font-size: 0.85rem;
	}

	/*
	 * Am ENDE des Blocks, nicht bei der jeweiligen Grundregel: gleiche
	 * Spezifität, und bei Gleichstand gewinnt die später stehende Regel.
	 * Weiter oben eingefügt blieb die Handy-Anpassung wirkungslos (in der
	 * Schwesterkomponente StationOpenOrders genau daran hängengeblieben,
	 * 2026-08-13).
	 */
	/*
	 * Nach der Breite der ZEILE statt des Fensters (hands-on gemeldet mit
	 * Screenshot, 2026-08-16: "die buttons überdecken teilweise den text").
	 * Am Stationsdisplay ist das Fenster breit und diese Spalte trotzdem
	 * schmal -- die Fensterabfrage griff dort nie, und der Name wurde auf
	 * 24 px zusammengedrückt, während er 92 px brauchte.
	 *
	 * 460 px: etwas mehr als links, weil hier neben dem Namen noch Menge,
	 * Wartezeit, Klapp-Pfeil und ZWEI Knöpfe stehen.
	 */
	@container (max-width: 460px) {
		.row-main {
			flex-wrap: wrap;
			row-gap: var(--space-2);
		}

		.row-summary {
			flex: 1 1 100%;
			flex-wrap: wrap;
			row-gap: var(--space-1);
			column-gap: var(--space-2);
		}

		/* Menge und Name teilen sich die erste Zeile -- die Menge ist kurz,
		   und getrennt kostete sie eine ganze Zeile für zwei Zeichen. Der
		   Name darf dabei umbrechen. */
		.row-summary .name {
			flex: 1 1 8rem;
			white-space: normal;
		}

		/* Der Klapp-Pfeil nach vorn: hinten angestellt landete er als
		   einziges Element in einer eigenen, sonst leeren Zeile. Vorne ist er
		   zugleich das übliche Aufklapp-Zeichen. */
		.row-summary .chevron-badge {
			order: -1;
		}

		.print-actions {
			margin-left: auto;
		}
	}
</style>
