<script lang="ts">
	import { fade, slide } from 'svelte/transition';
	import type { PrintScope, StationLine } from '$lib/orderstate/api';
	import { formatWaitTime, shortLineId, waitMinutes, waitVariant, type ServerLine } from '$lib/orderstate/orderStatus';
	import { createPendingTracker } from '$lib/pendingActions.svelte';
	import Spinner from '$lib/components/Spinner.svelte';
	import { computeGraceDisplay } from '$lib/graceHold';
	import { catalog } from '$lib/catalog.svelte';

	let {
		open,
		pendingPrint = [],
		now,
		lineErrors,
		supervision = false,
		onPrint,
		onPrintBatch,
		onReprint
	}: {
		open: StationLine[];
		/**
		 * Bereits "fertig" abgeschlossene, aber noch unbedruckte Positionen
		 * (hands-on gemeldet, 2026-08-07: "Elemente, die nicht gedruckt
		 * wurden, sollen präsent bleiben", per `catalog.eventSettings.
		 * keepUnprintedVisible` einschaltbar) -- separat gereicht statt in
		 * `open` gemischt, weil sie serverseitig bereits abgeschlossen sind:
		 * kein "Bon drucken"-Button mehr, ein erneuter `onPrint`-Aufruf würde
		 * dort nur einen 409 ("bereits abgeschlossen") auslösen -- dafür gibt
		 * es `onReprint`, das nur einen Druckauftrag anlegt.
		 */
		pendingPrint?: StationLine[];
		now: number;
		/** Fehler direkt an der betroffenen Zeile statt nur im allgemeinen Banner, siehe +page.svelte. */
		lineErrors?: Map<string, string>;
		/**
		 * Supervisions-Ansicht (Ebene 11, hands-on gemeldet, 2026-08-08): true,
		 * wenn `open`/`pendingPrint` über ALLE Stationen kombiniert sind statt
		 * nur einer -- zeigt dann pro Zeile zusätzlich ein Stations-Badge
		 * (welche Ausgabestelle das betrifft), weil die Tisch-Gruppierung
		 * allein das nicht mehr eindeutig macht (ein Tisch kann Positionen für
		 * mehrere Stationen gleichzeitig haben).
		 */
		supervision?: boolean;
		/** "Bon drucken" schließt die Position direkt ab (Festzelt-Modus/Ebene 7) — kein separater "gestartet"-Zwischenschritt mehr. */
		onPrint: (lineId: string, scope: PrintScope) => void | Promise<void | boolean>;
		/** Für "alle" am Tisch (mehrere Zeilen auf einmal) -- eine Transaktion, damit sie sich für das gruppierte Zurückholen als zusammengehörig erkennen lassen. */
		onPrintBatch: (lineIds: string[], scope: PrintScope) => void | Promise<void | boolean>;
		/**
		 * Bon einer schon abgeschlossenen Position neu einreihen, ohne ihren
		 * Status anzufassen -- der Ausweg für "kein Bon erzeugt" und "Bon zu
		 * alt" (hands-on gemeldet, 2026-08-11). Fehlt die Angabe, bleibt es
		 * beim reinen Hinweis ohne Knopf.
		 */
		onReprint?: (lineId: string) => void | Promise<void | boolean>;
	} = $props();

	/** Sperrt den jeweiligen Button, solange seine eigene Anfrage läuft -- siehe pendingActions.svelte.ts. */
	const pending = createPendingTracker();

	/**
	 * "Offene Bestellungen" bleibt als Kopfzeile fest oben stehen (hands-on
	 * gemeldet, 2026-08-04, wie schon der frühere reine Scroll-Hinweis) --
	 * nur der eigentliche Positions-Bereich darunter scrollt. Die Komponente
	 * besitzt dafür ihre eigene Scrollfläche (`.panel-body`) statt sich auf
	 * die der Elternseite zu verlassen (Details siehe deren Style-Block) --
	 * eigener `bind:this`-Ref statt `.closest()`, seit die Fläche jetzt hier
	 * lebt statt beim Elternteil.
	 */
	let scrollEl: HTMLDivElement | null = $state(null);
	let scrolledAway = $state(false);

	function handleScroll() {
		scrolledAway = (scrollEl?.scrollTop ?? 0) > 40;
	}

	/** Der Hinweis ist selbst der schnellste Weg zurück nach oben -- ein Tap erledigt beides. */
	function scrollToTop() {
		scrollEl?.scrollTo({ top: 0, behavior: 'smooth' });
	}

	interface GroupedLine {
		line: ServerLine;
		waiterName: string | null;
		tableId: string;
		tableLabel: string;
		/** true für eine unbedruckte, aber schon "fertig" abgeschlossene Position aus `pendingPrint` -- siehe Props-Kommentar. */
		pendingPrintOnly?: boolean;
		/**
		 * Was mit dem Bon dieser Position ist -- getrennt von `line.printStatus`
		 * gehalten, weil eine gerade eben abgeschlossene Position ihren
		 * Druckauftrag serverseitig schon hat, die Antwort mit dieser Auskunft
		 * aber erst eine Rundreise später eintrifft.
		 */
		printState?: 'queued' | 'expired' | 'none';
	}

	/**
	 * Positionen, deren Abschluss der Server bestätigt hat, deren aktualisierte
	 * Liste aber noch unterwegs ist.
	 *
	 * Ohne das sprang die Zeile nach dem Ende des Spinners für eine Rundreise
	 * lang zurück in ihren antippbaren Ausgangszustand (per HAR gemessen:
	 * 0,26 s auf gedrosselter Leitung, vor der Commit-Korrektur mehrere
	 * Sekunden) -- man konnte dieselbe Position ein zweites Mal antippen, und
	 * es sah aus, als sei nichts passiert.
	 *
	 * Bewusst NICHT die Zeile ausblenden: dann wartete jemand womöglich auf
	 * einen Bon, der nie kommt, ohne dass die Position noch vor ihm steht
	 * (hands-on eingewandt, 2026-08-12). Stattdessen wechselt sie sichtbar in
	 * "Bon unterwegs" und verschwindet erst, wenn der Druck bestätigt ist
	 * (sofern "Unbedruckte Positionen bleiben sichtbar" eingeschaltet ist).
	 */
	let justPrinted = $state(new Set<string>());

	function markJustPrinted(lineId: string) {
		const next = new Set(justPrinted);
		next.add(lineId);
		justPrinted = next;
	}

	/**
	 * Ein Balken pro echter Zeile, kein Zusammenfassen gleicher Artikel über
	 * mehrere Bestellungen hinweg (probeweise gebaut, wieder verworfen: pro
	 * Bestellung einzeln aufgelistet ist für die Küche klarer). Seit
	 * `bookOrder.ts` jede bestellte Einheit als eigene Zeile mit qty=1
	 * anlegt (2026-08-04), zeigt jeder Balken damit ohnehin schon genau
	 * einen Artikel -- keine client-seitige Aufspaltung nach Menge mehr
	 * nötig. Der Haken ruft immer `scope: 'all'` auf: bei den jetzt
	 * üblichen qty=1-Zeilen identisch zu `'one'`, bei einer alten,
	 * vor-migrierten qty>1-Zeile (Abwärtskompatibilität) schließt er sie
	 * komplett ab, statt nur eine Einheit abzuspalten -- für diesen seltenen
	 * Altfall bewusst einfach gehalten, keine 1×/alle-Auswahl mehr hier.
	 *
	 * Nach Tisch gruppiert, die Tisch-Reihenfolge richtet sich nach der am
	 * längsten wartenden Position darin — der dringendste Tisch steht oben.
	 * Die Kellner-Zuordnung hängt an jeder Zeile, nicht am Tisch: Haben zwei
	 * Bedienungen gleichzeitig offene Bestellungen an demselben Tisch,
	 * gehören die Zeilen zu unterschiedlichen `order`-Objekten mit
	 * unterschiedlichem `waiterName`.
	 */
	function printStateOf(line: ServerLine): 'queued' | 'expired' | 'none' {
		if (line.printStatus === 'queued') return 'queued';
		if (line.printStatus === 'expired') return 'expired';
		return 'none';
	}

	let realLines = $derived.by(() => {
		const result: (GroupedLine & { key: string })[] = [];
		for (const { order, line } of open) {
			// Gerade bestätigt abgeschlossen: sofort als "Bon unterwegs" zeigen,
			// statt bis zur nächsten Liste wieder antippbar dazustehen. Der
			// Druckauftrag existiert serverseitig bereits, nur die Auskunft
			// darüber ist noch unterwegs -- deshalb 'queued'.
			const eben = justPrinted.has(line.lineId);
			result.push({
				line,
				waiterName: order.waiterName,
				tableId: order.tableId,
				tableLabel: order.tableLabel,
				key: line.lineId,
				pendingPrintOnly: eben,
				printState: eben ? 'queued' : undefined
			});
		}
		for (const { order, line } of pendingPrint) {
			result.push({
				line,
				waiterName: order.waiterName,
				tableId: order.tableId,
				tableLabel: order.tableLabel,
				key: line.lineId,
				pendingPrintOnly: true,
				printState: printStateOf(line)
			});
		}
		return result;
	});

	/**
	 * Die Vormerkung wieder aufräumen, sobald die Position nicht mehr unter
	 * den offenen steht -- ab da erzählt die Server-Antwort selbst, was mit
	 * dem Bon ist, und die Annahme "queued" darf sie nicht überschreiben.
	 */
	$effect(() => {
		const offeneIds = new Set(open.map(({ line }) => line.lineId));
		const uebrig = [...justPrinted].filter((id) => offeneIds.has(id));
		if (uebrig.length !== justPrinted.size) justPrinted = new Set(uebrig);
	});

	/**
	 * Testweise übernommen aus `StationSummary.svelte` (hands-on gemeldet,
	 * 2026-08-06: "die Haltelogik gerne noch testweise in die offenen
	 * Bestellungen rein") -- verschwindet eine Zeile (abgeschlossen/
	 * zurückgeholt, egal von wo aus), bleibt sie hier ebenso `REMOVE_HOLD_MS`
	 * als leerer Platzhalter stehen, bevor sie sichtbar kollabiert (`out:slide`),
	 * statt dass Nachbarzeilen/der ganze Tisch sofort nachrücken. Gleiche
	 * Positions-Logik (`$lib/graceHold.ts`, unit-getestet), hier auf einzelne
	 * Zeilen statt Produktgruppen angewendet -- ein Tisch verschwindet dadurch
	 * implizit erst, wenn seine letzte (ggf. haltende) Zeile wirklich weg ist.
	 * Bewusst (noch) OHNE das trägere Neusortieren aus StationSummary -- reiner
	 * Test dieses einen Bausteins zunächst.
	 *
	 * Per Einstellungen ausschaltbar, standardmäßig AUS (hands-on gemeldet,
	 * 2026-08-06, direkt im Anschluss: "optional wieder die Haltelogik
	 * konfigurierbar für die offenen Bestellungen ausschalten, default aus")
	 * -- `catalog.eventSettings.graceHoldEnabled` (Event-Einstellung, Ebene 11
	 * jetzt in der Verwaltung statt geräte-lokal). Bei
	 * `false` liefert `displayLines` unten einfach `realLines` unverändert
	 * durch, exakt das Verhalten von vor diesem Test. Das Nachführen von
	 * `renderOrder` unten läuft trotzdem immer mit (billig, hält nur die
	 * Key-Liste synchron) -- so ist beim späteren Einschalten sofort ein
	 * konsistenter Ausgangszustand da, ohne Sonderfall dafür.
	 */
	const REMOVE_HOLD_MS = 900;
	let renderOrder = $state<string[]>([]);
	let holdingLines = $state(new Map<string, GroupedLine & { key: string }>());
	let lineHoldTimers = new Map<string, ReturnType<typeof setTimeout>>();
	let previousReal: (GroupedLine & { key: string })[] = [];

	$effect.pre(() => {
		const real = realLines;
		const realKeys = real.map((g) => g.key);
		const realKeySet = new Set(realKeys);
		const previousByKey = new Map(previousReal.map((g) => [g.key, g]));

		if (catalog.eventSettings.graceHoldEnabled) {
			for (const key of renderOrder) {
				if (realKeySet.has(key) || lineHoldTimers.has(key)) continue;
				const lastKnown = previousByKey.get(key);
				if (!lastKnown) continue;
				holdingLines.set(key, lastKnown);
				const timer = setTimeout(() => {
					lineHoldTimers.delete(key);
					holdingLines.delete(key);
					renderOrder = renderOrder.filter((k) => k !== key);
				}, REMOVE_HOLD_MS);
				lineHoldTimers.set(key, timer);
			}
			for (const key of [...holdingLines.keys()]) {
				if (realKeySet.has(key)) {
					clearTimeout(lineHoldTimers.get(key));
					lineHoldTimers.delete(key);
					holdingLines.delete(key);
				}
			}
		}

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

		previousReal = real;
	});

	let displayLines = $derived.by(() =>
		catalog.eventSettings.graceHoldEnabled ? computeGraceDisplay(realLines, renderOrder, holdingLines) : realLines
	);

	let groups = $derived.by(() => {
		const byTable = new Map<string, { tableLabel: string; lines: (GroupedLine & { key: string })[] }>();
		for (const entry of displayLines) {
			const existing = byTable.get(entry.tableId);
			if (existing) {
				existing.lines.push(entry);
			} else {
				byTable.set(entry.tableId, { tableLabel: entry.tableLabel, lines: [entry] });
			}
		}
		return [...byTable.entries()]
			.map(([tableId, { tableLabel, lines }]) => ({ tableId, tableLabel, lines }))
			.sort((a, b) => {
				// Direktverkauf/Bon-Verkauf (Ebene 11, hands-on gemeldet,
				// 2026-08-08: "Bonverkauf soll... priorisiert behandelt werden")
				// -- der Gast wartet live davor, anders als bei einer
				// Tischbestellung, die die Bedienung später serviert. Ein
				// Direktverkauf-"Tisch" enthält immer nur Direktverkauf-Zeilen
				// (eigene Bon-Nummer pro Verkauf), `.some()` reicht deshalb.
				const aPriority = a.lines.some(({ line }) => line.isDirektverkauf) ? 0 : 1;
				const bPriority = b.lines.some(({ line }) => line.isDirektverkauf) ? 0 : 1;
				if (aPriority !== bPriority) return aPriority - bPriority;
				const oldestA = Math.min(...a.lines.map(({ line }) => line.orderedAt));
				const oldestB = Math.min(...b.lines.map(({ line }) => line.orderedAt));
				return oldestA - oldestB;
			});
	});

	/**
	 * "alle" am Tisch: druckt/schließt jede Zeile des
	 * Tisches in einer Aktion ab. `group.lines` kann inzwischen auch noch
	 * haltende Platzhalter enthalten (siehe oben) -- die sind serverseitig
	 * schon erledigt, nur hier noch sichtbar, deshalb explizit gegen die
	 * echten Zeilen (`realLines`) gefiltert statt versehentlich nochmal
	 * mitgeschickt zu werden. `pendingPrintOnly`-Zeilen ebenso ausgeschlossen
	 * -- die sind serverseitig bereits "fertig", ein erneuter Print-Aufruf
	 * dafür würde am Server nur mit "bereits abgeschlossen" scheitern.
	 */
	/**
	 * Abschluss einer einzelnen Position. Erst wenn der Server bestätigt hat
	 * (`onPrint` liefert nicht `false`), wechselt die Zeile in "Bon unterwegs"
	 * -- vorher wäre es eine Behauptung, und bei einem Fehlschlag stünde da
	 * ein Zustand, den es nie gab.
	 */
	async function printOne(lineId: string) {
		if ((await onPrint(lineId, 'all')) !== false) markJustPrinted(lineId);
	}

	async function printAllInTable(lines: (GroupedLine & { key: string })[]) {
		const realKeys = new Set(realLines.map((g) => g.key));
		const ids = lines.filter((g) => realKeys.has(g.key) && !g.pendingPrintOnly).map(({ line }) => line.lineId);
		if ((await onPrintBatch(ids, 'all')) === false) return;
		for (const id of ids) markJustPrinted(id);
	}
</script>

<div class="panel">
	<div class="panel-header">
		<h2>Offene Bestellungen</h2>
	</div>

	<div class="panel-body scroll-shadows" bind:this={scrollEl} onscroll={handleScroll}>
		{#if scrolledAway}
			<button class="scroll-hint" onclick={scrollToTop} transition:fade={{ duration: 150 }}>
				<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M12 19V5M5 12l7-7 7 7" />
				</svg>
				weitere Tische oberhalb
			</button>
		{/if}

		{#if groups.length === 0}
			<p class="empty">Nichts offen.</p>
		{:else}
			{#each groups as group (group.tableId)}
				{@const hasPrintable = group.lines.some((g) => !g.pendingPrintOnly && realLines.some((r) => r.key === g.key))}
				{@const isDirektverkauf = group.lines.some((g) => g.line.isDirektverkauf)}
				<div class="table-group" class:direktverkauf={isDirektverkauf}>
					{#if isDirektverkauf}
						<!-- Deutlich mehr als das frühere kleine ⚡ (hands-on gemeldet,
						     2026-08-10: "beim direktverkauf in der ausgabeansicht klar
						     markieren, dass es sich um einen direktverkauf handelt. der
						     blitz ist nicht ausreichend genug") -- durchgehender farbiger
						     Streifen über die volle Breite der Gruppe plus Klartext. Ein
						     Direktverkauf heißt: der Gast steht davor und wartet, das muss
						     auch aus einigen Metern Entfernung sofort erkennbar sein und
						     nicht erst beim genauen Hinsehen auf ein kleines Symbol. -->
						<div class="direktverkauf-banner">
							<span class="direktverkauf-bolt" aria-hidden="true">⚡</span>
							Direktverkauf — Gast wartet vor Ort
						</div>
					{/if}
					<div class="lines">
						{#each group.lines as entry (entry.key)}
							{@const { line, waiterName, key, pendingPrintOnly, printState } = entry}
							{@const isHolding = !realLines.some((g) => g.key === key)}
							{@const lineWait = waitMinutes(line, now)}
							{@const lineError = lineErrors?.get(line.lineId)}
							<!-- Erst leerer Platzhalter, dann sichtbar kollabieren (`out:slide`)
							     statt sofortigem Nachrücken (testweise aus StationSummary.svelte
							     übernommen, hands-on gemeldet, 2026-08-06) -- `isHolding` kommt aus
							     dem `$effect.pre`+`graceHold.ts`-Zusammenspiel oben. -->
							<div class="line" class:has-error={lineError} class:holding={isHolding} out:slide={{ duration: 250 }}>
									<!-- Der Inhalt bleibt während der Halte-Frist STEHEN und wird nur
									     unsichtbar und untippbar. Genau dafür gibt es die Pause: die
									     Zeile behält ihre Höhe, ein Finger auf dem Weg zum nächsten
									     Knopf trifft ins Leere statt auf einen nachgerückten Knopf.

									     Vorher wurde der Inhalt entfernt und per eigenem `out:slide`
									     weggeklappt -- die Zeile schrumpfte damit schon nach 200 ms,
									     stand ~700 ms als Rest da und klappte am Ende ein ZWEITES Mal
									     weg. Zwei Bewegungen, und der Platzhalter hielt genau die Höhe
									     nicht, für die es ihn gibt (hands-on gemeldet, 2026-08-11).
									     Siehe StationSummary.svelte, dieselbe Änderung. -->
									<div class="line-content" class:held={isHolding} inert={isHolding}>
										<div class="line-info">
											<span class="wait variant-{waitVariant(lineWait)}">{formatWaitTime(lineWait)}</span>
											<!-- ID direkt neben dem Besteller statt getrennt oben (hands-on
											     gemeldet, 2026-08-04) -- beides zusammen beantwortet "welche
											     Position, von wem" auf einen Blick, auch etwas größer als
											     vorher für bessere Lesbarkeit. -->
											<span class="identity" title="Kennung dieser Position">
												<span class="line-id">#{shortLineId(line.lineId)}</span>
												{#if waiterName}<span class="waiter">· {waiterName}</span>{/if}
											</span>
											<span class="name">
												{#if supervision}
													<span class="station-badge">{catalog.stationLabel(line.stationId)}</span>
												{/if}
												{#if line.qty > 1}{line.qty}× {/if}{line.name}
												{#if line.note}
													<span class="note">{line.note}</span>
												{/if}
											</span>
											<!-- Direkt an der Zeile statt nur im allgemeinen Banner (hands-on
											     gemeldet, 2026-08-05, per HAR belegt) -- sonst bei vielen offenen
											     Positionen nicht erkennbar, welche gemeint war. -->
											{#if lineError}
												<span class="line-error" transition:fade={{ duration: 150 }}>⚠ {lineError}</span>
											{/if}
										</div>
										{#if pendingPrintOnly}
											<!-- Serverseitig bereits "fertig", der Bon fehlt noch. Zwei
											     GRUNDVERSCHIEDENE Lagen, die vorher beide nur "nicht
											     gedruckt" sagten (hands-on gemeldet, 2026-08-11: "Was soll
											     ich mit dem nicht gedruckt icon anfangen? ein retry wird
											     mir nicht möglich sein?"):

											     - 'queued': der Auftrag liegt bereit und kommt von selbst,
											       sobald der Drucker wieder da ist. Nichts zu tun -- ein
											       Knopf hier würde nur zu einem zweiten Bon führen.
											     - sonst (kein Auftrag angelegt oder verfallen, weil zu
											       alt): kommt NIE von selbst. Genau hier braucht es den
											       Nachdruck, sonst wartet man vergeblich. -->
											{#if printState === 'queued'}
												<span class="pending-print" title="Der Druckauftrag liegt bereit und wird gedruckt, sobald der Drucker wieder erreichbar ist.">
													<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
														<circle cx="12" cy="12" r="9" />
														<path d="M12 7v5l3 2" />
													</svg>
													wartet auf Drucker
												</span>
											{:else if onReprint}
												<button
													class="reprint"
													class:is-pending={pending.has(line.lineId)}
													disabled={pending.has(line.lineId)}
													onclick={() => pending.run(line.lineId, () => onReprint!(line.lineId))}
													title={printState === 'expired'
														? 'Der Bon war zu alt zum Drucken und kommt nicht mehr von selbst — hier neu einreihen.'
														: 'Für diese Position wurde nie ein Bon erzeugt — hier nachträglich drucken.'}
												>
													{#if pending.has(line.lineId)}
														<Spinner size={14} />
														wird gesendet…
													{:else}
														<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
															<path d="M3 12a9 9 0 1 0 3-6.7" />
															<path d="M3 4v5h5" />
														</svg>
														{printState === 'expired' ? 'Bon zu alt — neu drucken' : 'kein Bon — jetzt drucken'}
													{/if}
												</button>
											{:else}
												<span class="pending-print">nicht gedruckt</span>
											{/if}
										{:else}
											<button
												class="print-one"
												class:is-pending={pending.has(line.lineId)}
												class:is-slow={pending.isSlow(line.lineId)}
												disabled={pending.has(line.lineId)}
												onclick={() => pending.run(line.lineId, () => printOne(line.lineId))}
												aria-label={pending.has(line.lineId)
													? pending.isSlow(line.lineId)
														? 'Wird gesendet – dauert länger als gewöhnlich'
														: 'Wird gesendet …'
													: 'Bon drucken und abschließen'}
												title={pending.has(line.lineId)
													? pending.isSlow(line.lineId)
														? 'Wird gesendet – dauert länger als gewöhnlich'
														: 'Wird gesendet …'
													: 'Bon drucken und abschließen'}
											>
												<!-- Das Häkchen weicht dem Spinner, statt danebenzustehen: die
												     Aktion ist noch nicht passiert, ein weiterhin sichtbares
												     Häkchen würde genau das Gegenteil signalisieren. -->
												{#if pending.has(line.lineId)}
													<Spinner size={18} />
												{:else}
													<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
														<path d="M20 6 9 17l-5-5" />
													</svg>
												{/if}
											</button>
										{/if}
									</div>
							</div>
						{/each}
					</div>
					<!-- Eigene rechte Spalte statt Kopfzeile über den Positionen — bei vielen
					     Bestellungen für einen Tisch wird die Positionsliste lang, ein "Tisch
					     fertig" oben würde beim Scrollen aus dem Blick geraten. `sticky` hält
					     ihn zusätzlich sichtbar. -->
					<div class="table-side">
						<!-- Kein eigenes ⚡ mehr neben dem Tischnamen: der Streifen oben
						     sagt dasselbe deutlicher, zweimal wäre nur Rauschen. -->
						<span class="table-name">{group.tableLabel}</span>
						<!--
							Beschriftung "alle" wie in der gruppierten Liste (hands-on
							gewünscht, 2026-08-15). Der Bezug steckt in der Zeile, nicht im
							Knopf: hier ist die Zeile ein Tisch, drüben ein Produkt --
							"alle" heißt beide Male "alles, was in dieser Zeile steht".
							Zwei verschiedene Wörter für denselben Gedanken haben mehr
							verwirrt als geholfen.

							Der volle Satz steht im `aria-label`: Für Screenreader (und für
							die e2e-Tests) wären zwei Knöpfe namens "alle" auf einer Seite
							sonst nicht auseinanderzuhalten.
						-->
						<button
							class="print-all"
							aria-label="Alle Bons für {group.tableLabel} drucken"
							class:is-pending={pending.has(`table:${group.tableId}`)}
							class:is-slow={pending.isSlow(`table:${group.tableId}`)}
							disabled={!hasPrintable || pending.has(`table:${group.tableId}`)}
							onclick={() => pending.run(`table:${group.tableId}`, () => printAllInTable(group.lines))}
						>
							{#if pending.has(`table:${group.tableId}`)}
								<Spinner size={16} />
								{pending.isSlow(`table:${group.tableId}`) ? 'Dauert länger …' : 'Wird gesendet …'}
							{:else}
								<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
									<path d="M20 6 9 17l-5-5" />
								</svg>
								alle
							{/if}
						</button>
					</div>
				</div>
			{/each}
		{/if}
	</div>
</div>

<style>
	/* Kopfzeile fest oben, nur der Positions-Bereich darunter scrollt (hands-on
	   gemeldet, 2026-08-04) -- die Komponente füllt die volle Höhe ihres
	   Platzes in der Elternseite (siehe deren `.columns section`). */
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

	h2 {
		font-size: 1.05rem;
		margin: 0 0 var(--space-3);
	}

	.empty {
		color: var(--color-text-muted);
	}

	/* Deutlicherer Scroll-Hinweis, zusätzlich zum subtilen Verlaufsschatten
	   (`.scroll-shadows`) -- `sticky` hält ihn oben am Rand der Scrollfläche
	   fest, solange man nicht ganz oben ist, statt nur einmal kurz
	   einzublenden und wieder zu verschwinden. */
	/* Ein `<button>`, kein reiner Hinweis-`<div>` (hands-on gemeldet,
	   2026-08-04): Antippen scrollt gleich mit nach ganz oben, statt nur zu
	   informieren, dass dort noch etwas wartet. */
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

	/* Deutlicher eigener Rahmen pro Tisch statt nur eines Abstands — in der
	   Küche auf einen Blick über den Raum hinweg sonst schwer zu erkennen, wo
	   ein Tisch endet und der nächste anfängt. */
	.table-group {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: start;
		gap: var(--space-3);
		margin-bottom: var(--space-5);
		padding: var(--space-3);
		border: 2px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-bg);
	}

	.lines {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
	}

	/*
	 * Auf Handy-Breite steht die Tisch-Spalte (Nummer, "alle")
	 * nicht mehr neben den Positionen, sondern darüber: nebeneinander nahm sie
	 * die halbe Breite, und die Positionen -- das eigentliche Arbeitsmaterial
	 * -- quetschten sich in den Rest (hands-on gemeldet, 2026-08-13).
	 */

	.table-side {
		position: sticky;
		top: var(--space-2);
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		flex-shrink: 0;
		min-width: 8rem;
	}

	.table-name {
		font-size: 0.9rem;
		font-weight: 700;
		color: var(--color-text-muted);
		text-align: right;
	}

	/* Ein Direktverkauf hebt sich als GANZE Gruppe ab, nicht nur durch ein
	   Symbol irgendwo darin -- Rahmen und Hintergrund tragen die Information
	   schon auf Entfernung (Stationsdisplays hängen selten direkt vor der
	   Nase). */
	.table-group.direktverkauf {
		border-color: var(--color-warn);
		background: var(--color-warn-bg);
	}

	.direktverkauf-banner {
		/* Über beide Spalten (Positionen + rechte Tischspalte), sonst säße der
		   Streifen nur über der linken Hälfte. */
		grid-column: 1 / -1;
		display: flex;
		align-items: center;
		gap: 0.4em;
		margin: calc(var(--space-3) * -1) calc(var(--space-3) * -1) 0;
		padding: 0.35em var(--space-3);
		border-radius: calc(var(--radius) - 2px) calc(var(--radius) - 2px) 0 0;
		background: var(--color-warn);
		color: var(--color-bg);
		font-size: 0.85rem;
		font-weight: 700;
		letter-spacing: 0.02em;
		text-transform: uppercase;
	}

	.direktverkauf-bolt {
		font-size: 1.1em;
	}

	.print-all {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.4em;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		/* Drucken ist der primäre "damit ist die Position fertig"-Weg -- optisch
		   hervorgehoben (Akzentfarbe) statt neutral wie ein reiner Status-Button. */
		border: 1px solid var(--color-accent);
		background: var(--color-surface);
		color: var(--color-accent);
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
	}

	.line {
		display: flex;
		align-items: center;
		min-height: var(--tap-min);
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		/*
		 * Bezugsgröße für die Umbruch-Regel weiter unten. Der Platz, den eine
		 * Zeile hat, hängt an der SPALTE, nicht am Fenster: Auf einem 1026 px
		 * breiten Bildschirm ist die linke Liste trotzdem nur ~340 px breit,
		 * weil rechts "Insgesamt herzustellen" und daneben die Tisch-Spalte
		 * stehen. Eine Fensterabfrage greift dort nicht (hands-on gemeldet mit
		 * Screenshot, 2026-08-16: "die buttons überdecken teilweise den text").
		 */
		container-type: inline-size;
	}

	/* Umhüllt den gesamten Inhalt außer dem Halte-Platzhalter (siehe Template) --
	   eigener `out:slide`-Träger, damit das Verschwinden des Inhalts selbst
	   (isHolding wird wahr) genauso sichtbar schrumpft wie das spätere echte
	   Entfernen der Zeile, statt instantan auf die leere Platzhalterhöhe zu
	   springen. Übernimmt Layout/Abstand, die vorher direkt auf `.line` lagen. */
	.line-content {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		flex: 1;
		min-width: 0;
	}

	/* Leerer Platzhalter während der Halte-Frist (testweise aus
	   StationSummary.svelte übernommen, hands-on gemeldet, 2026-08-06) --
	   bewusst kein "Fehler"-Look, nur ein blasser Rest der Fläche, der gleich
	   sichtbar kollabiert (`out:slide` am Element selbst). */
	.line.holding {
		border-color: transparent;
		background: color-mix(in srgb, var(--color-surface) 40%, transparent);
	}

	/* Platz bleibt reserviert, Inhalt unsichtbar und untippbar -- siehe
	   Kommentar im Template und dieselbe Regel in StationSummary.svelte. */
	.line-content.held {
		visibility: hidden;
	}

	.line-info {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
		flex: 1;
		min-width: 0;
	}

	/*
	 * Handy-Breite (hands-on gemeldet, 2026-08-13: "sonst reicht die breite
	 * nicht"): Angaben und Aktion teilen sich sonst eine Zeile, und der
	 * Artikelname -- die wichtigste Information beim Abarbeiten -- wird als
	 * Letztes umbrochen und landet zwischen Kennung und Knopf.
	 *
	 * Deshalb hier gestapelt: erst die Angaben über die volle Breite, darunter
	 * die Aktion rechtsbündig. Die Trefferflächen bleiben unverändert groß,
	 * es geht nur um die Anordnung.
	 */
	/*
	 * Nach der Breite der ZEILE, nicht des Fensters (siehe `container-type`
	 * oben). Vorher stand hier `@media (max-width: 599px)`: am Handy griff das,
	 * am Stationsdisplay nie -- dort ist das Fenster breit und die Spalte
	 * trotzdem schmal. Gemessen in genau dieser Lage: Der Name bekam 21 px
	 * Breite bei 78 px Inhalt, quoll also aus seiner Box und lief unter dem
	 * Abhak-Knopf durch. Für das Layout war alles in Ordnung -- die Boxen
	 * überlappten sich nicht, nur der gezeichnete Text tat es.
	 *
	 * 420 px: darunter bleiben neben Wartezeit und Kennung keine brauchbaren
	 * ~140 px mehr für den Namen übrig.
	 */
	@container (max-width: 420px) {
		/* Der Name bekommt innerhalb der Angaben eine eigene Zeile -- er ist
		   der Grund, warum jemand auf die Liste schaut. Die Aktion bleibt
		   aber DANEBEN stehen: eine eigene Zeile nur für den Knopf ließ die
		   Kacheln doppelt so hoch werden und halb leer aussehen (am Handy
		   gesehen, 2026-08-13). */
		.line-info .name {
			flex: 1 1 100%;
		}
	}

	/* Roter Rand statt nur des Textes -- fällt auch auf, ohne die Meldung
	   selbst erst lesen zu müssen (hands-on gemeldet, 2026-08-05). */
	.line.has-error {
		border-color: var(--color-crit);
		border-width: 2px;
	}

	.line-error {
		flex-basis: 100%;
		font-size: 0.82rem;
		font-weight: 700;
		color: var(--color-crit);
	}

	.print-one {
		flex-shrink: 0;
		width: var(--tap-min);
		min-height: var(--tap-min);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-accent);
		background: var(--color-surface);
		color: var(--color-accent);
		cursor: pointer;
	}

	/* Reiner Statushinweis statt eines Buttons (siehe Template-Kommentar) --
	   dieselbe Warnfarbe wie sonst bei "wartet"/"noch offen" im Rest der App. */
	.pending-print {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		gap: 0.3em;
		padding: 0 var(--space-2);
		min-height: var(--tap-min);
		border-radius: var(--radius-sm);
		border: 1px dashed var(--color-warn);
		color: var(--color-warn);
		font-size: 0.8rem;
		font-weight: 600;
		white-space: nowrap;
	}

	/* Durchgezogener Rahmen statt gestrichelt: hier ist etwas ZU TUN, im
	   Gegensatz zum reinen "wartet auf Drucker" daneben. */
	.reprint {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		gap: 0.3em;
		padding: 0 var(--space-2);
		min-height: var(--tap-min);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-warn);
		background: var(--color-warn-bg);
		color: var(--color-warn);
		font-size: 0.8rem;
		font-weight: 600;
		white-space: nowrap;
		cursor: pointer;
	}

	.reprint:disabled {
		cursor: default;
		opacity: 0.7;
	}

	/* Gesperrt, solange die eigene Anfrage läuft (hands-on gemeldet,
	   2026-08-05) -- verhindert Doppel-Tap bei langsamer Verbindung, siehe
	   pendingActions.svelte.ts. */
	.print-one:disabled,
	.print-all:disabled {
		opacity: 0.5;
		cursor: default;
	}

	/* Läuft gerade: NICHT ausgrauen, sondern hervorheben (hands-on gemeldet,
	   2026-08-10) -- "das item das gerade bearbeitet wird" soll auffallen, nicht
	   verschwinden. Überschreibt deshalb bewusst das :disabled-Ausgrauen oben. */
	.print-one.is-pending,
	.print-all.is-pending {
		opacity: 1;
		border-color: var(--color-accent);
		color: var(--color-accent);
		background: var(--color-accent-soft);
	}

	/* Dauert ungewöhnlich lange -- Warnfarbe statt Akzent, damit man den
	   Unterschied zwischen "läuft" und "hängt vermutlich" sieht. */
	.print-one.is-slow,
	.print-all.is-slow {
		border-color: var(--color-warn);
		color: var(--color-warn);
		background: var(--color-warn-bg);
	}

	.wait {
		/* Feste statt Mindestbreite -- bei "seit 118:12 h" u. Ä. ist der Inhalt
		   ohnehin breiter als jeder sinnvolle Mindestwert, dann hat
		   text-align:right ohne echte Spaltenbreite keine Wirkung mehr (siehe
		   StationSummary.svelte, gleicher Fix). */
		flex: 0 0 auto;
		width: 5em;
		white-space: nowrap;
		text-align: right;
		font-size: 0.85rem;
		font-weight: 700;
	}

	/* Farblich nach Wartedauer (hands-on gemeldet, 2026-08-05) -- dieselbe
	   Farblogik/Schwellwerte wie schon in StationSummary.svelte, jetzt auch
	   hier auf der eigentlich sichtbaren Zeitangabe, nicht nur in einer
	   aufgeklappten Aufschlüsselung. */
	.wait.variant-ok {
		color: var(--color-text-muted);
	}

	.wait.variant-warn {
		color: var(--color-warn);
	}

	.wait.variant-crit {
		color: var(--color-crit);
	}

	/* Kurzkennung (hands-on gemeldet, 2026-08-04): gleiche Positionen an
	   einem Tisch sehen sonst identisch aus, ohne sichtbare Unterscheidung
	   lässt sich ein gedruckter Bon keiner bestimmten Position zuordnen. Steht
	   jetzt direkt neben dem Besteller statt separat (siehe Template) und
	   etwas größer als der ursprüngliche Erstwurf, für bessere Lesbarkeit. */
	.identity {
		flex-shrink: 0;
		font-size: 0.85rem;
		white-space: nowrap;
	}

	.identity .line-id {
		font-family: monospace;
		color: var(--color-text-muted);
	}

	.identity .waiter {
		font-weight: 700;
		color: var(--color-accent);
		margin-left: 0.3em;
	}

	/* Menge + Artikelname sind die wichtigsten Infos auf den ersten Blick
	   (hands-on gemeldet, 2026-08-04: einfache Sichtbarkeit aus der Distanz
	   in der Küche) -- beide stecken hier in einem Textfluss (Menge als
	   Präfix), deshalb zusammen größer statt einer eigenen .qty-Klasse. */
	.name {
		flex: 1;
		font-size: 1.25rem;
		font-weight: 600;
		min-width: 0;
		/* Zweite Sicherung neben der Container-Abfrage: Ein einzelnes langes
		   Wort ("Currywurst-Teller") hat keine Umbruchstelle und würde sonst
		   auch in einer eigenen Zeile seitlich herauslaufen -- wieder unter den
		   Knopf. Lieber mitten im Wort trennen als über einer Trefferfläche
		   liegen. */
		overflow-wrap: anywhere;
	}

	/* Chip/Badge statt reinem kursiven Fließtext (hands-on gemeldet,
	   2026-09-01: "Sonderwünsche müssen in den Ausgabeansichten deutlicher
	   dargestellt werden") -- dieselbe Behandlung wie in StationSummary.svelte
	   (siehe dort für die ausführliche Begründung: bewusst NICHT Rot, das
	   ist hier schon für "Wartezeit kritisch" reserviert). Eigene Regel statt
	   einer geteilten Klasse, weil Svelte-Styles komponentenweise gekapselt
	   sind. `width: fit-content` statt `inline-block`, damit die Pille auf
	   einer eigenen Zeile unter dem Namen bleibt statt mitten im Textfluss. */
	.note {
		display: block;
		width: fit-content;
		margin-top: 0.3em;
		padding: 0.15em 0.7em;
		border-radius: 999px;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-size: 0.8rem;
		font-style: normal;
		font-weight: 700;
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

	/*
	 * Handy-Anpassungen bewusst am ENDE des Style-Blocks: sie haben dieselbe
	 * Spezifität wie die Grundregeln oben, und bei Gleichstand gewinnt die
	 * später stehende. Weiter oben eingefügt blieben sie wirkungslos -- die
	 * Gruppe sah auf dem Handy unverändert aus, obwohl die Regeln da waren
	 * (2026-08-13 hineingelaufen).
	 */
	@media (max-width: 599px) {
		.table-group {
			grid-template-columns: 1fr;
		}

		.table-side {
			/* Über die Positionen, nicht darunter: die Tischnummer sagt, wofür
			   die ganze Gruppe gilt -- unter zehn Zeilen wäre sie sinnlos.
			   Eine Zeile, kein Umbruch: Nummer links, Aktion rechts. Mit
			   Umbruch standen beide zentriert untereinander und die Gruppe
			   begann mit zwei fast leeren Zeilen (am Handy gesehen,
			   2026-08-13). */
			order: -1;
			position: static;
			flex-direction: row;
			align-items: center;
			justify-content: space-between;
			flex-wrap: nowrap;
			gap: var(--space-2);
			min-width: 0;
		}

		/* Der Streifen bleibt ganz oben -- er sagt, worum es sich handelt,
		   bevor die Nummer sagt, um welches. */
		.direktverkauf-banner {
			order: -2;
		}

		.table-name {
			flex: 1 1 auto;
			min-width: 0;
			text-align: left;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		.print-all {
			flex-shrink: 0;
		}
	}
</style>
