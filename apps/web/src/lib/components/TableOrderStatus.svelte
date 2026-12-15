<script lang="ts">
	import { betrag, t, tischName, uhrzeit } from '$lib/i18n/index.svelte';
	import type { TextSchluessel } from '$lib/i18n/de';
	import ServerLineEditor from '$lib/components/ServerLineEditor.svelte';
	import Spinner from '$lib/components/Spinner.svelte';
	import StatusChip from '$lib/components/StatusChip.svelte';
	import { createPendingTracker } from '$lib/pendingActions.svelte';
	import { catalog, formatPrepMinutes, preferredWaitSeconds } from '$lib/catalog.svelte';
	import { clockSync } from '$lib/clockSync.svelte';
	import { connectionStatus } from '$lib/connectionStatus.svelte';
	import {
		compareByUrgency,
		compareOrdersByNewest,
		isBeforeRelease,
		shortLineId,
		lineStatusLabel,
		statusVariant,
		formatWaitTime,
		formatComponents,
		mixKey,
		waitMinutes,
		type ServerLine,
		type ServerOrder
	} from '$lib/orderstate/orderStatus';
	import GroupCancelSheet from '$lib/components/GroupCancelSheet.svelte';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';
	import { session } from '$lib/session.svelte';
	import { waiterHistory } from '$lib/waiterHistory.svelte';

	let {
		orders,
		onCancel,
		onEdit,
		showFilter = true,
		showTable = false,
		emptyMessage,
		mayChangePrice = false
	}: {
		orders: ServerOrder[];
		/**
		 * Darf ein Promise zurückgeben -- die Wartezustands-Anzeige läuft
		 * genau so lange, wie es offen ist (inklusive des Neuladens danach,
		 * denn erst dann sieht man das Ergebnis).
		 */
		onCancel: (lineId: string) => void | Promise<void>;
		onEdit: (lineId: string, edit: { note: string | null; priceOverride: number | null }) => void | Promise<void>;
		/** Aus/an je nach Kontext: in "Meine Bestellungen" sind ohnehin schon alle Bestellungen die eigenen — der Filter wäre dort ein wirkungsloses Bedienelement. */
		showFilter?: boolean;
		/** Tischname statt Kellnername in der Kopfzeile — in einer tischübergreifenden Ansicht ist der Tisch die relevante Zusatzinfo, nicht "ich selbst". */
		showTable?: boolean;
		emptyMessage?: string;
		/**
		 * Event-weiter Schalter (Verwaltung → Event, Migration 0043), von
		 * beiden Aufrufern explizit aus `catalog.eventSettings.priceOverrideEnabled`
		 * durchgereicht. Default hier bewusst `false` (fail-closed) für einen
		 * künftigen Aufrufer, der das vergisst.
		 * TODO: könnte zusätzlich aus der Rolle/Berechtigung ableiten
		 * (OrderSprinter-Äquivalent `rightchangeprice`), siehe cart.ts.
		 */
		mayChangePrice?: boolean;
	} = $props();

	// Sekündlich neu rendern, damit die Wartezeit-Anzeige und der
	// Änderungsfenster-Hinweis mitlaufen. clockSync.now() statt Date.now():
	// eine nachgehende Geräteuhr zeigte den "bearbeiten"-Button sonst länger
	// an, als das Fenster serverseitig tatsächlich noch offen war (echter
	// hands-on gemeldeter Fall, siehe clockSync.ts).
	let now = $state(clockSync.now());
	$effect(() => {
		const timer = setInterval(() => (now = clockSync.now()), 1000);
		return () => clearInterval(timer);
	});

	/** Ohne Sekunden — die Zeitleiste ist jetzt immer sichtbar und soll auf einen Blick lesbar bleiben, nicht wie eine Log-Zeile aussehen. */
	function formatTimeShort(ts: number) {
		return uhrzeit(ts);
	}

	function orderTime(order: ServerOrder) {
		return uhrzeit(order.createdAt);
	}

	let filter = $state<'alle' | 'meine'>('alle');
	// Bestellungen: neueste zuerst, dann chronologisch absteigend (siehe
	// compareOrdersByNewest). Positionen innerhalb einer Bestellung bleiben
	// dringlichkeitssortiert (sortedLines) — das betrifft eine andere Frage
	// ("was zuerst tun") als "wo steht die Bestellung in der Liste".
	let visibleOrders = $derived(
		[...(filter === 'alle' || !showFilter ? orders : orders.filter((o) => o.waiterName === session.currentUser))].sort(
			compareOrdersByNewest
		)
	);

	function isFinishedLine(line: ServerLine): boolean {
		return line.status === 'fertig' || line.status === 'serviert' || line.status === 'storniert';
	}

	/** Vollständig bezahlt -- eine Teilzahlung ist weiterhin eine offene Aufgabe. */
	function isFullyPaidLine(line: ServerLine): boolean {
		return (line.paidQty ?? 0) >= line.qty;
	}

	/**
	 * Gruppieren statt filtern (hands-on entschieden, 2026-11-19, ersetzt die
	 * beiden Schalter "Fertige/Bezahlte ausgeblendet" von 2026-08-17/18): Die
	 * Schalter verwirrten, weil trotz "Fertige ausgeblendet" fertige Positionen
	 * sichtbar blieben, solange sie unbezahlt waren (die UND-Regel von
	 * 2026-08-18). Die Regel selbst bleibt -- erledigt ist eine Bestellung erst,
	 * wenn alles fertig UND bezahlt (oder storniert) ist --, sie entscheidet
	 * jetzt aber über ganze Bestellungen: oben was läuft, darunter eingeklappt
	 * "N erledigt anzeigen".
	 */
	function isDoneOrder(order: ServerOrder): boolean {
		return order.lines.every((l) => isFinishedLine(l) && (l.status === 'storniert' || isFullyPaidLine(l)));
	}
	let showDone = $state(false);

	/**
	 * Bon suchen (hands-on gewünscht, 2026-11-19: "kann eine bedienung dann die
	 * bon uuid noch irgendwie zuordnen, wenn man zb einen bon nachforschen
	 * muss?"). Auf dem Bon steht je nach Bon-Art die Kurzkennung der
	 * Bestellung ODER der Position (beides die letzten vier Zeichen der ID,
	 * siehe shortLineId) -- die Suche findet beide, man muss also nicht wissen,
	 * welche gedruckt war. Treffer werden aufgeklappt, auch erledigte.
	 */
	let suche = $state('');
	let sucheNorm = $derived(suche.replace(/[#\s]/g, '').toUpperCase());
	function passtZurSuche(order: ServerOrder): boolean {
		if (!sucheNorm) return true;
		return (
			shortLineId(order.id).startsWith(sucheNorm) || order.lines.some((l) => shortLineId(l.lineId).startsWith(sucheNorm))
		);
	}

	/** Eine Zeile pro Bestellung; die Einzelheiten erst auf Antippen. */
	let expandedOrders = $state(new Set<string>());
	function toggleOrder(id: string) {
		const next = new Set(expandedOrders);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		expandedOrders = next;
	}
	function isOrderExpanded(id: string): boolean {
		return expandedOrders.has(id) || sucheNorm.length > 0;
	}

	/** Kurzinhalt für die eingeklappte Zeile: "2× Radler 0,5l, 1× Wasser". */
	function inhaltKurz(order: ServerOrder): string {
		const aktiv = order.lines.filter((l) => l.status !== 'storniert');
		const basis = aktiv.length > 0 ? aktiv : order.lines;
		const mengen = new Map<string, number>();
		for (const l of basis) mengen.set(l.name, (mengen.get(l.name) ?? 0) + l.qty);
		return [...mengen].map(([name, qty]) => `${qty}× ${name}`).join(', ');
	}

	/**
	 * Wo die Bestellung gerade ist, je Ausgabestelle (hands-on entschieden,
	 * 2026-11-19): "Theke · fertig", "Küche · in Arbeit". Der Name kommt aus
	 * der Verwaltung, deshalb kein "bei der …" davor -- das Format passt zu
	 * jedem Namen. Ganz storniert: ein einziges "storniert".
	 */
	function stationsStand(order: ServerOrder): { label: string; variant: 'ok' | 'warn' | 'crit' }[] {
		const aktiv = order.lines.filter((l) => l.status !== 'storniert');
		if (aktiv.length === 0) return [{ label: t('status.storniert'), variant: 'crit' }];
		const jeStation = new Map<string, boolean>();
		for (const l of aktiv) {
			const fertig = l.status === 'fertig' || l.status === 'serviert';
			jeStation.set(l.stationId, (jeStation.get(l.stationId) ?? true) && fertig);
		}
		const fertigText = (stationId: string) =>
			catalog.bonGiltAlsErledigt(stationId) ? t('status.bonGedruckt') : t('status.fertig');
		return [...jeStation].map(([stationId, fertig]) => ({
			label: `${catalog.stationLabel(stationId)} · ${fertig ? fertigText(stationId) : t('status.inArbeit')}`,
			variant: fertig ? 'ok' : 'warn'
		}));
	}

	/** Noch offener Betrag der Bestellung (stornierte Positionen zählen nicht). */
	function offenerBetrag(order: ServerOrder): number {
		return order.lines
			.filter((l) => l.status !== 'storniert')
			.reduce((summe, l) => summe + Math.max(0, l.price * l.qty - (l.paidAmount ?? 0)), 0);
	}

	function sortedLines(order: ServerOrder) {
		return [...order.lines].sort(compareByUrgency);
	}

	/**
	 * Gleiche Artikel innerhalb einer Bestellung zusammengefasst (hands-on
	 * gemeldet, 2026-08-07: "wäre es besser lesbar, wenn identische Artikel
	 * zusammengruppiert werden. Es sollen aber dennoch einzelne IDs bestehen
	 * bleiben") -- `bookOrder.ts` legt seit 2026-08-04 pro bestellter Einheit
	 * eine eigene Zeile mit qty=1 an (siehe dortige Notiz, gleicher Grund wie
	 * schon bei StationSummary/StationOpenOrders), "3× Bier" landet also
	 * bisher als drei fast identische Zeilen hintereinander. Gruppenschlüssel
	 * enthält bewusst auch den Status: Zeilen einer Gruppe werden gemeinsam
	 * abgehakt (ein "Bon drucken" schließt an der Station immer die älteste
	 * Einheit zuerst ab), laufen dadurch aber nicht zwangsläufig
	 * gleichzeitig durch -- eine Gruppe soll nie unterschiedliche Stati unter
	 * einem einzigen Chip verstecken. Einzelne IDs bleiben erhalten (siehe
	 * Template): bei genau einer Zeile unverändert wie bisher, bei mehreren
	 * als Kennungsliste in der Kopfzeile plus einklappbare Einzelzeilen mit
	 * ihren jeweils eigenen Aktionen (bearbeiten/stornieren bleiben pro
	 * Position, ein Sammel-Stornieren für mehrere Einheiten auf einmal gibt
	 * es serverseitig hier nicht).
	 */
	interface LineGroup {
		key: string;
		lines: ServerLine[];
		qty: number;
	}
	function groupLines(lines: ServerLine[]): LineGroup[] {
		const groups: LineGroup[] = [];
		const byKey = new Map<string, LineGroup>();
		for (const line of lines) {
			// Zusammenstellung MUSS in den Schlüssel (Migration 0037) -- sonst
			// fallen zwei verschieden gemischte Cocktails zu einer Zeile
			// zusammen und eine der Zusammenstellungen ist nicht mehr zu sehen.
			const key = `${line.productId}|${line.note ?? ''}|${line.status}|${mixKey(line.components)}`;
			let group = byKey.get(key);
			if (!group) {
				group = { key, lines: [], qty: 0 };
				byKey.set(key, group);
				groups.push(group);
			}
			group.lines.push(line);
			group.qty += line.qty;
		}
		return groups;
	}

	/** Ältestbestellte Einheit der Gruppe ist die dringlichste -- dieselbe "worst case zählt" Logik wie schon `waitMinutes` pro Einzelzeile. */
	function groupWaitMinutes(group: LineGroup) {
		return Math.max(...group.lines.map((l) => waitMinutes(l, now)));
	}

	/**
	 * Bestellzeitpunkt der Gruppe -- die FRÜHESTE Einheit zählt (umgekehrtes
	 * Prinzip zu `groupWaitMinutes` oben: hier geht es nicht um Dringlichkeit,
	 * sondern darum, seit wann diese Gruppe überhaupt existiert). Hands-on
	 * gemeldet, 2026-09-03, per Screenshot: "bei der gruppe steht nicht dabei,
	 * wann bestellt wurde" -- die Gruppen-Kopfzeile rendert bisher keine
	 * Zeitleiste (die steckt nur in {@render lineRow}, siehe dort).
	 */
	function groupOrderedAt(group: LineGroup) {
		return Math.min(...group.lines.map((l) => l.orderedAt));
	}

	/**
	 * Auf-/zuklappen der Einzelzeilen einer mehrteiligen Gruppe --
	 * standardmäßig EINGEKLAPPT (hands-on gemeldet, 2026-08-07: erst nur für
	 * "Meine Bestellungen" gewünscht, auf Nachfrage direkt im Anschluss auch
	 * für die Tisch-Statusansicht: "auch in der Statusansicht default
	 * einklappen") -- überall, wo `TableOrderStatus` eingebunden ist,
	 * gleiches Verhalten. Der beschriftete Ausklapp-Knopf (`.chevron-toggle`
	 * weiter unten) ist der Ausgleich dafür, dass die Einzelpositionen jetzt
	 * nicht mehr sofort sichtbar sind. */
	/**
	 * Gruppe, für die gerade die Storno-Auswahl offen ist (hands-on gewünscht,
	 * 2026-08-27) -- `null`, solange das Sheet zu ist. Bisher ging Stornieren
	 * nur je Einzelposition, also erst aufklappen und dann jede Einheit
	 * einzeln bestätigen.
	 */
	let cancelGroup = $state<{ name: string; lines: ServerLine[] } | null>(null);

	/**
	 * Aus einer Gruppe heraus stornierbare Einheiten. Gleiche Bedingung wie
	 * der Storno-Knopf an der Einzelzeile -- was dort nicht geht, darf hier
	 * nicht über einen anderen Weg doch gehen.
	 */
	function stornierbare(lines: ServerLine[]): ServerLine[] {
		return lines.filter((l) => l.status !== 'serviert' && l.status !== 'storniert');
	}

	async function gruppeStornieren(lineIds: string[]) {
		cancelGroup = null;
		// Nacheinander statt parallel: Jeder Aufruf zieht serverseitig Bestand
		// zurück und schreibt ins Transaktionsprotokoll; parallel abgesetzt
		// liefen sie auf demselben Tisch gegeneinander. Bei den hier üblichen
		// zwei bis vier Einheiten ist der Unterschied ohnehin nicht spürbar.
		for (const lineId of lineIds) {
			await onCancel(lineId);
		}
	}

	let expandedGroups = $state(new Set<string>());
	function toggleGroup(key: string) {
		const next = new Set(expandedGroups);
		if (next.has(key)) next.delete(key);
		else next.add(key);
		expandedGroups = next;
	}
	function isGroupExpanded(key: string): boolean {
		return expandedGroups.has(key);
	}

	let gesuchteOrders = $derived(visibleOrders.filter(passtZurSuche));
	let laufendeOrders = $derived(gesuchteOrders.filter((o) => sucheNorm.length > 0 || !isDoneOrder(o)));
	let erledigteOrders = $derived(sucheNorm.length > 0 ? [] : gesuchteOrders.filter(isDoneOrder));

	// "Leer" und "gerade nicht ladbar" sehen für die Bedienung sonst gleich
	// aus (Backlog: Gast fragt nach Bestellstatus, Antwort könnte auf
	// veralteten Daten beruhen, ohne dass das sichtbar wäre). Betrifft nur
	// den Fall "gar keine Bestellungen bekannt" -- ein leeres Ergebnis vom
	// "Nur meine"-Filter bei vorhandenen Daten ist nicht ambig.
	let connectionUnstable = $derived(!connectionStatus.online || !connectionStatus.sseConnected);

	/**
	 * Geschätzte Wartezeit, jetzt vorausschauend (Ebene 7, verfeinert
	 * 2026-08-18, hands-on angestoßen: "die schätzung der wartezeit sollte
	 * vorausblickend sein -- wenn artikel immer länger in der abarbeitung
	 * dauern, dann wird der folgeartikel auch länger dauern"). `line.
	 * estimatedWaitSeconds` (Server: menu/waitEstimate.ts) kennt die
	 * TATSÄCHLICHE Warteschlangen-Position dieser Zeile an ihrer Station ×
	 * deren aktuelles Tempo -- reagiert sofort auf einen wachsenden
	 * Rückstand. Fällt auf den reinen Produkt-Mittelwert zurück, solange die
	 * Station noch keine verlässliche Tempo-Angabe hat (`preferredWaitSeconds`).
	 * Nur für noch nicht fertige Positionen sinnvoll.
	 */
	function estimatedPrepText(line: ServerLine): string | null {
		if (line.status === 'fertig' || line.status === 'serviert' || line.status === 'storniert') return null;
		const avgPrepSeconds = catalog.productById(line.productId)?.avgPrepSeconds ?? null;
		const sekunden = preferredWaitSeconds(line.estimatedWaitSeconds, avgPrepSeconds);
		// Eine "übliche Dauer" über zwei Stunden ist keine Schätzung mehr, sondern
		// ein Ausreißer (liegengebliebene Positionen ziehen den Mittelwert hoch) --
		// real gesehen: "dauert normalerweise ~13796734 Min" (2026-11-19).
		if (sekunden != null && sekunden > 2 * 3600) return null;
		return formatPrepMinutes(sekunden);
	}

	/**
	 * Sicherheitsabfrage vor jedem Stornieren (hands-on gemeldet, 2026-08-06:
	 * "das Stornieren soll immer eine Sicherheitsabfrage beinhalten") -- ein
	 * Storno gibt ggf. bereits reservierten Bestand zurück und ist an der
	 * Station sichtbar (Ebene 1: "ein Storno verschwindet nie kommentarlos"),
	 * ein Fehltipp soll das nicht ungefragt auslösen können.
	 */
	/**
	 * Rückmeldung für Stornieren und Bearbeiten (hands-on gemeldet,
	 * 2026-08-10: Wartezustände waren nur an den Ausgabestellen sichtbar).
	 *
	 * Vorher passierte nach dem Bestätigen sichtbar NICHTS, bis Server-Antwort
	 * und Neuladen durch waren -- auf einer wackligen Verbindung bis zu acht
	 * Sekunden. Der Knopf blieb dabei tippbar, ein ungeduldiger zweiter Tap
	 * lief also in "Position ist bereits abgeschlossen".
	 *
	 * Derselbe Tracker wie an den Ausgabestellen, damit sich die App überall
	 * gleich anfühlt: Spinner ab dem ersten Moment, deutlichere Kennzeichnung
	 * ab drei Sekunden.
	 */
	const pending = createPendingTracker();

	/**
	 * Bezahlter Anteil dieser Position -- 0, wenn nichts bezahlt ist oder das
	 * Feld aus einer älteren gecachten Antwort fehlt.
	 */
	function bezahlterBetrag(line: ServerLine): number {
		return line.paidAmount ?? 0;
	}

	/**
	 * Rückgabe-Rückfrage vor Storno einer BEREITS BEZAHLTEN Position (hands-on
	 * gewünscht, 2026-09-05: "beim stornieren wünsche ich mir den dialog zur
	 * rückzahlung direkt") -- ersetzt den bisherigen reinen `confirm()`-Text
	 * ("... muss dem Gast zurückgegeben werden") durch einen eigenen
	 * In-App-Dialog mit echter Handlungsmöglichkeit statt einer bloßen
	 * Warnung: Storniert die Bedienung direkt am Tisch (der häufigste Fall),
	 * lässt sich die Rückgabe hier sofort abhaken -- die separate Übersicht
	 * offener Rückgaben in "Meine Bestellungen" (`offeneRueckgaben`,
	 * refundAck.ts) bleibt dadurch in den meisten Fällen leer.
	 *
	 * Sie bleibt trotzdem bestehen (hands-on bestätigt, nicht ersatzlos
	 * gestrichen): Storno fern vom Tisch (z. B. aus "Meine Bestellungen"
	 * heraus, ohne das Geld gerade in der Hand) oder schlicht "jetzt noch
	 * nicht" brauchen weiterhin ein Auffangnetz -- sonst würde eine offene
	 * Rückgabe beim Wegtippen dieses Dialogs kommentarlos verschwinden
	 * (Ebene 1: "ein Storno verschwindet nie kommentarlos").
	 */
	let refundPrompt = $state<ServerLine | null>(null);

	function confirmCancel(line: ServerLine) {
		if (pending.has(line.lineId)) return;
		// Wurde die Position schon bezahlt, hängt am Storno echtes Geld
		// (hands-on gewünscht, 2026-08-13: "anzeigen, wie viel rückerstattet
		// werden muss"). Das gehört VOR die Entscheidung, nicht danach.
		if (bezahlterBetrag(line) > 0) {
			refundPrompt = line;
			return;
		}
		if (!confirm(t('tischstatus.wirklichStornieren', { anzahl: line.qty, name: line.name }))) return;
		pending.run(line.lineId, () => onCancel(line.lineId));
	}

	/** Die beiden Ausgänge des Rückgabe-Dialogs oben -- storniert wird in jedem Fall, nur das Abhaken der Rückgabe ist optional. */
	function stornoMitRueckgabeEntscheidung(line: ServerLine, rueckgegeben: boolean) {
		refundPrompt = null;
		pending.run(line.lineId, async () => {
			await onCancel(line.lineId);
			if (rueckgegeben) waiterHistory.markiereRueckerstattungErledigt(line.lineId);
		});
	}

	function applyEdit(lineId: string, edit: { note: string | null; priceOverride: number | null }) {
		pending.run(lineId, () => onEdit(lineId, edit));
	}

	/**
	 * Wie viele Sekunden bleiben noch, um spurlos zu ändern oder zu stornieren
	 * (hands-on gewünscht, 2026-08-04: "der Bedienung soll sichtbar sein, wie
	 * viel Zeit zum Ändern/Stornieren-ohne-Spuren noch bleibt").
	 *
	 * `now` läuft sekündlich mit und ist serverzeit-korrigiert (siehe oben) --
	 * ohne das zählte die Anzeige gegen die Geräteuhr herunter, während der
	 * Server nach seiner eigenen entscheidet.
	 *
	 * Aufgerundet: bei 0,4 verbleibenden Sekunden ist das Fenster gefühlt noch
	 * offen, "0" zu zeigen wäre irreführend. Die Anzeige verschwindet, sobald
	 * es wirklich zu ist -- dann greift der andere Zweig von `editHint`.
	 */
	function secondsLeftToEdit(line: ServerLine): number {
		return Math.max(0, Math.ceil((line.releasedAt - now) / 1000));
	}

	function editHint(line: ServerLine): string | null {
		// 'fertig' zählt hier schon als abgeschlossen: die Auslieferung läuft bei
		// uns über einen Zuträger ohne Gerät, die Bedienung quittiert sie nicht
		// im System (kein "serviert"-Schritt) — "noch änderbar"/"nur stornierbar"
		// wäre für eine bereits fertige Position irreführend.
		if (line.status === 'fertig' || line.status === 'serviert' || line.status === 'storniert') return null;
		if (!isBeforeRelease(line, now)) return t('tischstatus.nurStornierbar');
		const left = secondsLeftToEdit(line);
		// Die Aussage bleibt vorne stehen, die Frist kommt dahinter: "noch
		// änderbar" ist das, was man wissen will, die Sekunden sind die
		// Zusatzinformation. (Nebenbei bleibt der Text damit für alles
		// suchbar, was auf "noch änderbar" prüft -- Menschen wie Tests.)
		//
		// Ohne die Zahl war es eine Aussage ohne Frist -- man erfuhr erst am
		// fehlgeschlagenen Versuch, dass sie abgelaufen war.
		return left > 0 ? t('tischstatus.nochAenderbarSekunden', { sekunden: left }) : t('tischstatus.nochAenderbar');
	}

	// Bearbeiten-Sheet: über alle (nicht nur gefilterte) Bestellungen suchen,
	// damit ein Filterwechsel bei offenem Editor ihn nicht unerwartet schließt.
	let editingLineId = $state<string | null>(null);
	let editingLine = $derived(orders.flatMap((o) => o.lines).find((l) => l.lineId === editingLineId));

	// "bestellt" ist NICHT mehr dabei -- das steht jetzt für jede Zeile UND
	// jede Gruppe fest in der neuen `.line-meta-row` (hands-on gemeldet,
	// 2026-09-03: "bei der gruppe steht nicht dabei, wann bestellt wurde" --
	// vereinheitlicht statt nur für die Gruppe nachgerüstet, siehe
	// groupOrderedAt oben). Die übrigen Schritte bleiben hier, nur für die
	// (aufgeklappte) Einzelposition sichtbar.
	const timelineSteps: { key: keyof ServerLine; label: TextSchluessel }[] = [
		{ key: 'startedAt', label: 'tischstatus.gestartet' },
		{ key: 'finishedAt', label: 'tischstatus.fertig' },
		{ key: 'servedAt', label: 'status.serviert' },
		{ key: 'cancelledAt', label: 'status.storniert' }
	];
</script>

{#if showFilter}
	<div class="filter-switch">
		<button class:active={filter === 'alle'} onclick={() => (filter = 'alle')}>{t('tischstatus.alle')}</button>
		<button class:active={filter === 'meine'} onclick={() => (filter = 'meine')}>{t('tischstatus.nurMeine')}</button>
	</div>
{/if}

<!-- Bon suchen (2026-11-19): ersetzt die beiden Ein/Aus-Schalter
     "Fertige/Bezahlte ausgeblendet", siehe isDoneOrder/suche im Script. -->
<label class="bon-suche">
	<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true">
		<circle cx="11" cy="11" r="7" />
		<path d="M20 20l-4-4" />
	</svg>
	<span class="visually-hidden">{t('tischstatus.sucheLabel')}</span>
	<input type="search" bind:value={suche} placeholder={t('tischstatus.suchePlatzhalter')} autocomplete="off" autocapitalize="characters" spellcheck="false" />
</label>

{#if orders.length === 0 || visibleOrders.length === 0 || gesuchteOrders.length === 0}
	<p class="empty">
		{#if orders.length === 0}
			{emptyMessage ?? t('tischstatus.nichtsBestellt')}
			{#if connectionUnstable}
				<br /><span class="stale-hint">
					{t('tischstatus.verbindungInstabil')}
				</span>
			{/if}
		{:else if visibleOrders.length === 0}
			{t('tischstatus.keineEigenen')}
		{:else}
			{t('tischstatus.keinTreffer', { kennung: sucheNorm })}
		{/if}
	</p>
{:else}
	<!-- Eine Zeile, wie bisher -- als Snippet ausgelagert, weil sie jetzt an
	     zwei Stellen gebraucht wird: direkt (Gruppe mit genau einer Position)
	     und eingeklappt unter einer mehrteiligen Gruppe (siehe unten).

	     Struktur neu geordnet (hands-on gemeldet, 2026-09-03, per Screenshot:
	     "die anordnug der texte gefällt mir noch nicht ... der status wartet
	     auf bearbeitung auch wild irgendwo drin") -- vorher standen Chip und
	     Aktionen in einer eigenen, an der Oberkante ausgerichteten Spalte
	     neben unterschiedlich hohem Inhalt, dadurch wirkte der Chip von Zeile
	     zu Zeile unterschiedlich "angebunden". Jetzt eine klare vertikale
	     Abfolge, dieselbe wie bei der Gruppen-Kopfzeile unten: Titel-Zeile
	     (Name+Chip) → ggf. Geld-Hinweis → Kennung+Bestellzeit → Zeitleiste →
	     Meta → Aktionszeile (unten, eigene Zeile). -->
	{#snippet lineRow(line: ServerLine, hoisted: boolean)}
		{@const cancellable = line.status !== 'serviert' && line.status !== 'storniert'}
		{@const editable = line.status === 'offen' && isBeforeRelease(line, now)}
		<div
			class="line"
			class:done={line.status === 'fertig' || line.status === 'serviert'}
			class:cancelled={line.status === 'storniert'}
		>
			<div class="line-title">
				<span class="qty-name">{line.qty}× {line.name}</span>
				<!-- `hoisted`: bei einer Bestellung mit nur EINER Gruppe/Position
				     stehen Status UND Stornieren jetzt oben in der Bestell-Kopfzeile
				     (hands-on gewünscht, 2026-09-03) -- hier dann nicht noch einmal
				     wiederholen. Bei einer mehrteiligen Gruppe bzw. einer
				     aufgeklappten Einzelposition bleiben Status UND Stornieren
				     stattdessen hier im Artikel-Header rechts (hands-on gewünscht,
				     2026-09-04: "anstelle des stornieren buttons einen kleinen
				     roten runden mülltonnen button ... im header des artikels
				     rechts") -- vorher stand "stornieren" als eigene Text-Pille
				     unten in der Aktionszeile, jetzt derselbe kompakte Tonnen-Knopf
				     wie beim hochgezogenen Fall. -->
				{#if !hoisted}
					<span class="line-title-actions">
						<StatusChip variant={statusVariant[line.status]} label={lineStatusLabel(line.status, catalog.bonGiltAlsErledigt(line.stationId))} />
						{#if cancellable}
							<button
								class="storno-icon-btn"
								class:is-slow={pending.isSlow(line.lineId)}
								onclick={() => confirmCancel(line)}
								disabled={pending.has(line.lineId)}
								aria-label={t('tischstatus.stornieren')}
								title={pending.isSlow(line.lineId) ? t('tischstatus.langsam') : t('tischstatus.stornieren')}
							>
								{#if pending.has(line.lineId)}
									<Spinner size={13} />
								{:else}
									<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
										<path d="M3 6h18" />
										<path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
										<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
										<line x1="10" y1="11" x2="10" y2="17" />
										<line x1="14" y1="11" x2="14" y2="17" />
									</svg>
								{/if}
							</button>
						{/if}
					</span>
				{/if}
			</div>
			{#if (line.status === 'storniert' && bezahlterBetrag(line) > 0) || (line.status !== 'storniert' && (line.paidQty ?? 0) > 0)}
				<div class="line-badges">
					<!-- Storniert UND bezahlt: hier liegt Geld beim Verein, das dem
					     Gast gehört. Bleibt sichtbar, bis die Position aus der Liste
					     verschwindet -- ein einmaliger Hinweis im Dialog wäre nach
					     dem Wegtippen vergessen. -->
					{#if line.status === 'storniert' && bezahlterBetrag(line) > 0}
						<span class="refund" title={t('tischstatus.rueckgabeTitel')}>
							{t('tischstatus.zurueck', { betrag: betrag(bezahlterBetrag(line)) })}
						</span>
					{:else if line.status !== 'storniert' && (line.paidQty ?? 0) > 0}
						<!--
							Sichtbar machen, was schon kassiert ist (hands-on gewünscht,
							2026-08-16: "es soll auch einsehbar sein, welche artikel schon
							bezahlt sind, in der kellner status ansicht"). Unterscheidet
							"ganz" von "teilweise" -- bei einer Sofortabrechnung mit mehreren
							Einheiten ist "2 von 4 bezahlt" eine andere Aussage als "bezahlt".
						-->
						<span class="paid" title={t('tischstatus.bereitsBezahltTitel', { betrag: betrag(bezahlterBetrag(line)) })}>
							{#if (line.paidQty ?? 0) >= line.qty}
								{t('tischstatus.bezahlt')}
							{:else}
								{t('tischstatus.teilBezahlt', { bezahlt: line.paidQty ?? 0, anzahl: line.qty })}
							{/if}
						</span>
					{/if}
				</div>
			{/if}
			<!-- Kennung + Bestellzeit zusammen, EINE Zeile -- dieselbe Stelle wie
			     bei der Gruppen-Kopfzeile unten (groupOrderedAt), damit beide
			     Fälle optisch gleich aussehen. -->
			<div class="line-meta-row">
				<span class="line-id" title={t('tischstatus.kennung')}>#{shortLineId(line.lineId)}</span>
				{#if line.components && line.components.length > 0}
					<span class="zutaten">{formatComponents(line.components)}</span>
				{/if}
				{#if line.note}
					<span class="note">{line.note}</span>
				{/if}
				<span class="ordered-at">{t('tischstatus.bestellt', { zeit: formatTimeShort(line.orderedAt) })}</span>
			</div>
			<span class="timeline">
				{#each timelineSteps as step (step.key)}
					{@const ts = line[step.key]}
					{#if typeof ts === 'number'}
						<span class="timeline-step">{t(step.label)} {formatTimeShort(ts)}</span>
					{/if}
				{/each}
			</span>
			<span class="meta">
				{catalog.stationLabel(line.stationId)}
				<!--
					Bei einer stornierten Position keine Wartezeit (hands-on gemeldet,
					2026-08-16: "bei einem stornierten artikel sehe ich die wartezeit
					in der küche bei 'meine Bestellungen' wie bei normalen artikeln
					auch").

					`waitMinutes` rechnet bis `finishedAt ?? jetzt` -- ein Storno setzt
					`finishedAt` aber nicht, die Uhr lief also ewig weiter. Angezeigt
					wurde damit "wartet 47 Min" für etwas, das niemand zubereitet.
					Wann storniert wurde, steht ohnehin in der Zeitleiste darüber.
				-->
				{#if line.status !== 'storniert'}
					{t('tischstatus.wartet', { dauer: formatWaitTime(waitMinutes(line, now)) })}
					{#if estimatedPrepText(line)}
						· {estimatedPrepText(line)}
					{/if}
				{/if}
				{#if editHint(line)}
					· {editHint(line)}
				{/if}
			</span>
			{#if editable}
				<!-- Aktionszeile, eigene Zeile am Kartenende -- nur noch
				     "bearbeiten" (Stornieren sitzt seit 2026-09-04 als Tonnen-Knopf
				     im Artikel-Header rechts, s. o. bei `.line-title`, bzw. beim
				     hochgezogenen Fall in der Bestell-Kopfzeile). -->
				<div class="line-actions">
					<button class="edit" onclick={() => (editingLineId = line.lineId)} disabled={pending.has(line.lineId)}>
						<svg
							viewBox="0 0 24 24"
							width="14"
							height="14"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M12 20h9" />
							<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
						</svg>
						{t('tischstatus.bearbeiten')}
					</button>
				</div>
			{/if}
		</div>
	{/snippet}

	<!-- Eine Zeile pro Bestellung (hands-on entschieden, 2026-11-19: "die
	     bedienung will einfach schnell wissen, was los ist. details sollen
	     aber dennoch immer abgerufen werden können"): Uhrzeit, Tisch, Inhalt
	     kurz, Stand je Ausgabestelle, Geld. Alles Weitere -- Kennungen,
	     Wartezeit, Bearbeiten, Stornieren -- erst nach dem Aufklappen. -->
	{#snippet orderCard(order: ServerOrder)}
		{@const groups = groupLines(sortedLines(order))}
		{@const offen = offenerBetrag(order)}
		{@const hatAktive = order.lines.some((l) => l.status !== 'storniert')}
		{@const auf = isOrderExpanded(order.id)}
		<section class="order" class:auf>
			<button class="order-summary" onclick={() => toggleOrder(order.id)} aria-expanded={auf}>
				<span class="summary-top">
					<span class="time">
						{orderTime(order)}
						{#if showTable}
							· {tischName(order.tableLabel)}
						{:else if order.waiterName}
							· {order.waiterName}
						{/if}
					</span>
					{#if hatAktive}
						<span class="summary-money" class:open={offen > 0}>
							{offen > 0 ? t('tischstatus.offenBetrag', { betrag: betrag(offen) }) : t('tischstatus.bezahltKurz')}
						</span>
					{/if}
				</span>
				<span class="summary-items" class:storniert={!hatAktive}>{inhaltKurz(order)}</span>
				<span class="summary-stations">
					{#each stationsStand(order) as stand (stand.label)}
						<StatusChip variant={stand.variant} label={stand.label} />
					{/each}
					<svg class="chevron" class:auf viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M6 9l6 6 6-6" />
					</svg>
				</span>
			</button>
			{#if auf}
				<div class="order-details">
					<p class="order-kennung">{t('tischstatus.bestellungKennung', { kennung: shortLineId(order.id) })}</p>

				{#each groups as group (group.key)}
					{#if group.lines.length === 1}
						{@render lineRow(group.lines[0], false)}
					{:else}
						{@const first = group.lines[0]}
						{@const expanded = isGroupExpanded(group.key)}
						<!-- Die GANZE Titel-Zeile ist der Tap-Ziel zum Ausklappen, nicht
						     nur der neue "N Positionen anzeigen"-Knopf darunter (hands-on
						     gemeldet, 2026-08-08: "das Ausklappen ... klappt beim
						     Pfeil-Button gar nicht. Der Bereich ist nicht tippbar") --
						     `group-row` bleibt deshalb selbst ein `<button>`, StatusChip
						     (reines `<span>`, keine eigene Interaktion) darf darin
						     verschachtelt sein.

						     Aktionszeile (Ausklapp-Knopf + Stornieren) zieht jetzt AUS
						     `group-row` heraus in eine eigene Zeile DANACH (hands-on
						     gemeldet, 2026-09-03, per Screenshot: "stornieren einer
						     gruppe hängt ganz rechts", "das ausklapp menü hängt
						     irgendwo") -- vorher lagen beide nebeneinander in derselben,
						     über die ganze Kartenhöhe gestreckten Zeile, der
						     Storno-Knopf dadurch vertikal mittig statt an fester Stelle.
						     Bleibt trotzdem außerhalb von `group-row` (zwei GESCHWISTER
						     statt verschachtelter Buttons -- ungültiges HTML, auf dem
						     Handy nicht sauber treffbar), nur jetzt untereinander statt
						     nebeneinander. -->
						{@const hoisted = false}
						<div class="group-wrap">
							<button
								class="line group-row"
								class:done={first.status === 'fertig' || first.status === 'serviert'}
								class:cancelled={first.status === 'storniert'}
								onclick={() => toggleGroup(group.key)}
								aria-expanded={expanded}
							>
								<span class="line-title">
									<span class="qty-name">{group.qty}× {first.name}</span>
									<!-- `hoisted`: Status steht dann schon in der Kopfzeile
									     (order-head, s. o.), hier nicht wiederholt. -->
									{#if !hoisted}
										<StatusChip variant={statusVariant[first.status]} label={lineStatusLabel(first.status, catalog.bonGiltAlsErledigt(first.stationId))} />
									{/if}
								</span>
								<span class="line-meta-row">
									<span class="line-ids" title={t('tischstatus.kennungen')}>
										{#each group.lines as l (l.lineId)}<span class="line-id">#{shortLineId(l.lineId)}</span>{/each}
									</span>
									{#if first.note}
										<span class="note">{first.note}</span>
									{/if}
									<span class="ordered-at">{t('tischstatus.bestellt', { zeit: formatTimeShort(groupOrderedAt(group)) })}</span>
								</span>
								<span class="meta">
									{catalog.stationLabel(first.stationId)}
									<!-- Wie bei der Einzelzeile: keine Wartezeit für Storniertes. -->
									{#if first.status !== 'storniert'}
										{t('tischstatus.wartet', { dauer: formatWaitTime(groupWaitMinutes(group)) })}
										{#if estimatedPrepText(first)}
											· {estimatedPrepText(first)}
										{/if}
									{/if}
								</span>
							</button>
							<div class="line-actions group-actions">
								<button class="chevron-toggle" onclick={() => toggleGroup(group.key)} aria-expanded={expanded}>
									<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class:open={expanded}>
										<path d="m6 9 6 6 6-6" />
									</svg>
									{expanded
										? t('tischstatus.positionenVerbergen', { anzahl: group.lines.length })
										: t('tischstatus.positionenAnzeigen', { anzahl: group.lines.length })}
								</button>
								<!-- `hoisted`: Stornieren steckt dann schon oben in der
								     Kopfzeile (order-head, s. o.), hier nicht wiederholt. -->
								{#if !hoisted && stornierbare(group.lines).length > 0}
									<button
										class="storno-btn"
										onclick={() => (cancelGroup = { name: first.name, lines: stornierbare(group.lines) })}
									>
										{t('tischstatus.stornieren')}
									</button>
								{/if}
							</div>
						</div>
						{#if expanded}
							<div class="group-details">
								{#each group.lines as line (line.lineId)}
									{@render lineRow(line, false)}
								{/each}
							</div>
						{/if}
					{/if}
				{/each}
				</div>
			{/if}
		</section>
	{/snippet}

	<div class="orders">
		{#each laufendeOrders as order (order.id)}
			{@render orderCard(order)}
		{/each}
	</div>
	{#if laufendeOrders.length === 0}
		<p class="empty">{t('tischstatus.allesFertigBezahlt')}</p>
	{/if}
	{#if erledigteOrders.length > 0}
		<button class="done-toggle" onclick={() => (showDone = !showDone)} aria-expanded={showDone}>
			{showDone
				? t('tischstatus.erledigteVerbergen', { anzahl: erledigteOrders.length })
				: t('tischstatus.erledigteAnzeigen', { anzahl: erledigteOrders.length })}
		</button>
		{#if showDone}
			<div class="orders erledigt">
				{#each erledigteOrders as order (order.id)}
					{@render orderCard(order)}
				{/each}
			</div>
		{/if}
	{/if}
{/if}

{#if cancelGroup}
	<GroupCancelSheet
		name={cancelGroup.name}
		lines={cancelGroup.lines}
		onConfirm={gruppeStornieren}
		onClose={() => (cancelGroup = null)}
	/>
{/if}

{#if editingLine}
	<ServerLineEditor
		line={editingLine}
		{mayChangePrice}
		onApply={(edit) => applyEdit(editingLine.lineId, edit)}
		onClose={() => (editingLineId = null)}
	/>
{/if}

{#if refundPrompt}
	<!-- Rückgabe-Dialog vor Storno einer bezahlten Position, siehe
	     Script-Kommentar bei `refundPrompt`. Zentriertes Popup statt Sheet --
	     eine Drei-Wege-Rückfrage braucht keine Bildschirmfläche auszunutzen,
	     gleiche Bauart wie PaymentDialogs `.confirm-popup` (dort ausführlicher
	     begründet). Eigener z-index 60/61 -- höher als GroupCancelSheet/
	     ServerLineEditor (46/47) direkt darüber, falls doch mal beide
	     offen wären. -->
	{@const prompt = refundPrompt}
	<div class="modal-root" use:modal={{ onClose: () => (refundPrompt = null) }}>
	<div class="refund-backdrop" use:scrollLock onclick={() => (refundPrompt = null)} role="presentation"></div>
	<div class="refund-popup" role="alertdialog" aria-modal="true" aria-labelledby="refund-prompt-text">
		<p id="refund-prompt-text">{t('tischstatus.wirklichStornieren', { anzahl: prompt.qty, name: prompt.name })}</p>
		<p class="refund-amount">
			{t('tischstatus.bereitsBezahltRueckgabe', { betrag: betrag(bezahlterBetrag(prompt)) })}
		</p>
		<div class="refund-popup-actions">
			<button class="refund-given" onclick={() => stornoMitRueckgabeEntscheidung(prompt, true)}>
				{t('tischstatus.stornoZurueckgegeben')}
			</button>
			<button class="refund-open" onclick={() => stornoMitRueckgabeEntscheidung(prompt, false)}>
				{t('tischstatus.stornoNichtZurueckgegeben')}
			</button>
			<button class="refund-cancel" onclick={() => (refundPrompt = null)}>{t('allgemein.abbrechen')}</button>
		</div>
	</div>
	</div>
{/if}

<style>
	.filter-switch {
		display: flex;
		gap: var(--space-2);
		margin-bottom: var(--space-3);
	}

	.filter-switch button {
		flex: 1;
		min-height: 2.4em;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		font-size: 0.85rem;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.filter-switch button.active {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	/* Bon suchen (2026-11-19) -- ersetzt die beiden Schalter "Fertige/Bezahlte
	   ausgeblendet". 44px hoch, Kurzkennungen in Großbuchstaben wie auf dem Bon. */
	.bon-suche {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 2.75rem;
		padding: 0 var(--space-3);
		margin-bottom: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-text-muted);
	}

	.bon-suche input {
		flex: 1;
		min-width: 0;
		border: none;
		background: transparent;
		padding: var(--space-2) 0;
		text-transform: uppercase;
		color: var(--color-text);
	}

	.bon-suche input::placeholder {
		text-transform: none;
		color: var(--color-text-muted);
	}

	.bon-suche input:focus-visible {
		outline: none;
	}

	.bon-suche:focus-within {
		outline: 2px solid var(--color-accent);
		outline-offset: 1px;
	}

	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}

	/* Eingeklappte Zeile je Bestellung (2026-11-19): oben Zeit/Tisch und Geld,
	   darunter der Inhalt kurz, darunter der Stand je Ausgabestelle. Die ganze
	   Fläche ist EIN Knopf -- Antippen klappt die Einzelheiten auf. */
	.order-summary {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		width: 100%;
		min-height: 2.75rem;
		padding: var(--space-3);
		border: none;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.summary-top {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.summary-money {
		flex-shrink: 0;
		font-size: 0.9rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.summary-money.open {
		color: var(--color-text);
		font-weight: 700;
	}

	.summary-items {
		font-size: 1.05rem;
		font-weight: 700;
		line-height: 1.3;
	}

	.summary-items.storniert {
		text-decoration: line-through;
		color: var(--color-text-muted);
	}

	.summary-stations {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-2);
	}

	.chevron {
		margin-left: auto;
		color: var(--color-text-muted);
		transition: transform 0.15s ease;
	}

	.chevron.auf {
		transform: rotate(180deg);
	}

	.order.auf .order-summary {
		border-bottom: 1px solid var(--color-border);
		background: var(--color-bg);
	}

	.order-kennung {
		margin: 0;
		padding: var(--space-2) var(--space-3) 0;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
		font-variant-numeric: tabular-nums;
	}

	.done-toggle {
		display: block;
		width: 100%;
		min-height: 2.75rem;
		margin-top: var(--space-3);
		border: 1px dashed var(--color-border);
		border-radius: var(--radius);
		background: none;
		color: var(--color-text-muted);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.orders.erledigt {
		margin-top: var(--space-3);
	}

	.empty {
		color: var(--color-text-muted);
		margin: 0;
	}

	.stale-hint {
		display: inline-block;
		margin-top: var(--space-1);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-warn);
	}

	.orders {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.order {
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		overflow: hidden;
	}

	.time {
		font-size: 0.85rem;
		color: var(--color-text-muted);
		font-weight: 600;
	}

	/* Kompakter Tonnen-Knopf statt der vollen "stornieren"-Pille -- nur für
	   den hochgezogenen Storno in der Kopfzeile (hands-on gewünscht,
	   2026-09-03: "Storno auch mit einem kleinen Tonnen Button, rot
	   eingerahmt daneben auch in die Leiste?"), neben dem knappen Chip dort
	   passt ein Icon besser als Text. Die normale `.storno-btn`-Pille bleibt
	   überall sonst (mehrere Gruppen, aufgeklappte Einzelpositionen)
	   unverändert -- dort gibt es den Platz dafür, und "welche Position"
	   muss dort eindeutig benannt bleiben. */
	.storno-icon-btn {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 2rem;
		height: 2rem;
		border-radius: 999px;
		border: 1px solid var(--color-crit);
		background: transparent;
		color: var(--color-crit);
		cursor: pointer;
		position: relative;
	}

	/* Sichtbar bleibt der kleine 32px-Kreis (so gewünscht, siehe oben),
	   antippbar ist aber eine 44px-Fläche -- Apples Mindestgröße für
	   Trefferflächen (HIG-Abgleich 2026-11-17). Gerade beim Stornieren soll
	   ein knapp danebengehender Finger nicht ins Leere tippen. */
	.storno-icon-btn::after {
		content: '';
		position: absolute;
		inset: -6px;
		border-radius: 999px;
	}

	.storno-icon-btn:disabled {
		cursor: default;
		opacity: 0.7;
	}

	.storno-icon-btn.is-slow {
		border-color: var(--color-warn);
		color: var(--color-warn);
	}

	.line {
		display: flex;
		flex-direction: column;
		gap: 0.3em;
		padding: var(--space-3);
		border-bottom: 1px solid var(--color-border);
	}

	.line:last-child {
		border-bottom: none;
	}

	.line.done {
		opacity: 0.55;
	}

	.line.cancelled {
		opacity: 0.7;
		background: var(--color-crit-bg);
	}

	/* Titel-Zeile: Name links, Status-Chip IMMER oben rechts -- unabhängig
	   davon, wie hoch der restliche Karteninhalt darunter wird (behebt den
	   gemeldeten "Chip wirkt wild irgendwo drin platziert"-Eindruck, der aus
	   der vorherigen rechten Spalte neben unterschiedlich hohem Inhalt kam). */
	.line-title {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-2);
	}

	/* Status-Chip + Tonnen-Knopf als gemeinsame rechte Gruppe im
	   Artikel-Header -- sonst würde `.line-title`s `justify-content:
	   space-between` beide als eigene Elemente auseinanderziehen, statt sie
	   zusammen rechts zu halten (gleicher Kniff wie `.order-head-actions`). */
	.line-title-actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-shrink: 0;
	}

	.qty-name {
		font-weight: 600;
	}

	.line-badges {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	/* Kennung(en) + Bestellzeit -- für Einzelposition UND Gruppe dieselbe
	   Zeile/Optik, damit beide Fälle nicht mehr auseinanderlaufen (hands-on
	   gemeldet: "bei der gruppe steht nicht dabei, wann bestellt wurde"). */
	.line-meta-row {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		column-gap: 0.5em;
		row-gap: 0.1em;
	}

	/* Kurzkennung (hands-on gemeldet, 2026-08-04): gleiche Positionen an
	   einem Tisch sehen sonst identisch aus, ohne sichtbare Unterscheidung
	   lässt sich ein gedruckter Bon keiner bestimmten Position zuordnen. */
	.line-id {
		font-size: 0.78em;
		font-family: monospace;
		color: var(--color-text-muted);
		opacity: 0.7;
	}

	.ordered-at {
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.note {
		font-size: 0.82rem;
		font-style: italic;
		color: var(--color-text-muted);
	}

	/* Zutaten eines gemischten Getränks (Migration 0037) -- bewusst NICHT
	   kursiv wie der Sonderwunsch daneben: Das ist keine Randnotiz, sondern
	   das, woraus das Getränk besteht. */
	.zutaten {
		font-size: 0.82rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.meta {
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.timeline {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.timeline-step {
		font-size: 0.78rem;
		color: var(--color-text-muted);
		background: var(--color-bg);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		padding: 0.1em 0.5em;
	}

	/* Ein offener Geldbetrag ist keine Statusinfo, sondern eine Aufgabe --
	   entsprechend auffällig, mit tabellarischen Ziffern zum Ablesen. */
	.refund {
		padding: 0.1rem var(--space-2);
		border-radius: var(--radius-sm);
		background: var(--color-crit-bg);
		color: var(--color-crit);
		font-size: 0.78rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.paid {
		padding: 0.1rem var(--space-2);
		border-radius: var(--radius-sm);
		background: var(--color-ok-bg);
		color: var(--color-ok);
		font-size: 0.78rem;
		font-weight: 700;
		white-space: nowrap;
	}

	/* Aktionszeile am Kartenende -- eigene, unten abschließende Zeile statt
	   einer rechten Spalte über die ganze Kartenhöhe (hands-on gemeldet,
	   2026-09-03, siehe Kommentar am Markup). Bei der Einzelposition steht
	   hier seit 2026-09-04 nur noch "bearbeiten" -- Stornieren sitzt jetzt
	   als Tonnen-Knopf im Artikel-Header (`.line-title-actions`). Bei der
	   Gruppe (`.group-actions`) bleiben weiterhin zwei Elemente
	   nebeneinander (Ausklappen links, Stornieren rechts), deshalb bleibt
	   `justify-content:space-between` bestehen. */
	.line-actions {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		margin-top: var(--space-1);
		padding-top: var(--space-2);
		border-top: 1px solid var(--color-border);
	}

	.edit {
		display: inline-flex;
		align-items: center;
		gap: 0.3em;
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}

	.edit:disabled {
		cursor: default;
		opacity: 0.7;
	}

	/* Storno-Knopf der Gruppe (mehrere Einheiten auf einmal, öffnet
	   GroupCancelSheet) -- die Einzelposition nutzt seit 2026-09-04 den
	   kompakten `.storno-icon-btn` im Artikel-Header statt dieser Pille (s.
	   o.); bei der Gruppe bleibt Text nötig, weil dort vorher noch die
	   Einzelmengen-Auswahl im Sheet folgt, kein reiner Ein-Tap-Storno wie bei
	   der Einzelposition. */
	.storno-btn {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-height: 2.2em;
		padding: 0.3em 0.8em;
		border: 1px solid var(--color-crit);
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-crit);
		font: inherit;
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}

	.storno-btn:disabled {
		cursor: default;
		opacity: 0.7;
	}

	/* Zusammengefasste Zeile für mehrere gleiche Positionen (hands-on
	   gemeldet, 2026-08-07: "identische Artikel zusammengruppiert ...
	   dennoch einzelne IDs bestehen bleiben") -- die GANZE Titel-Zeile ist ein
	   <button> (hands-on gemeldet, 2026-08-08: ein zunächst nur innen
	   liegender Button ließ den Pfeil-Bereich daneben untippbar wirken).
	   `display:flex`/`padding` etc. kommen weiterhin von `.line` (gemeinsame
	   Klasse) -- hier nur die button-eigenen Browser-Vorgaben zurückgesetzt,
	   NICHT per `all: unset` (das würde auch `.line`s Padding mit
	   wegräumen). KEIN eigener `border-bottom` mehr (anders als vorher) --
	   die Aktionszeile darunter ist jetzt Teil derselben Karte, die
	   Unterkante gehört ihr (`.group-wrap`), nicht mehr `group-row` selbst. */
	.group-row {
		width: 100%;
		box-sizing: border-box;
		border: none;
		background: none;
		font: inherit;
		color: inherit;
		text-align: left;
		margin: 0;
		cursor: pointer;
	}

	.line-ids {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4em;
	}

	/* `group-row` (Titel/Meta, ausklappbar) und die Aktionszeile darunter
	   bilden zusammen EINE Karte -- Rahmen/Trennlinie zur nächsten Position
	   liegt deshalb hier, nicht mehr auf `group-row` selbst (hands-on
	   gemeldet, 2026-09-03: "stornieren einer gruppe hängt ganz rechts",
	   "das ausklapp menü hängt irgendwo" -- beide kamen aus der vorherigen
	   Seite-an-Seite-Anordnung, siehe Markup-Kommentar). */
	.group-wrap {
		display: flex;
		flex-direction: column;
		border-bottom: 1px solid var(--color-border);
	}

	.group-wrap:last-child {
		border-bottom: none;
	}

	.group-actions {
		padding: 0 var(--space-3) var(--space-3);
		/* `.line-actions` bringt schon `border-top`/`padding-top` mit -- hier
		   zusätzlich links/rechts/unten, weil diese Zeile (anders als bei der
		   Einzelposition) NICHT mehr in `.line`s eigenem Innenabstand steckt. */
	}

	/* Beschrifteter Ausklapp-Knopf statt eines nackten Kreis-Icons (hands-on
	   gemeldet, 2026-09-03: "das ausklapp menü hängt irgendwo" -- ein reines
	   Icon ohne Text war der vorherigen, engen Nachbarschaft zum
	   Storno-Knopf nicht klar genug zuzuordnen). Gleiche Bezugsgröße wie
	   `.edit` (Rahmen/Höhe), damit beide Aktionszeilen-Typen (Einzelposition/
	   Gruppe) gleich aussehen. */
	.chevron-toggle {
		display: inline-flex;
		align-items: center;
		gap: 0.4em;
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		font: inherit;
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}

	.chevron-toggle svg {
		flex-shrink: 0;
		transition: transform 150ms ease;
	}

	.chevron-toggle svg.open {
		transform: rotate(180deg);
	}

	/* Eingeklappte Einzelpositionen einer Gruppe -- eingerückt und farblich
	   abgesetzt, damit klar bleibt, dass sie zur Gruppe darüber gehören,
	   statt wie eine unabhängige nächste Position auszusehen. */
	.group-details {
		background: var(--color-bg);
	}

	.group-details .line {
		padding-left: calc(var(--space-3) + var(--space-4));
	}

	/* Rückgabe-Dialog vor Storno einer bezahlten Position (s. Script-
	   Kommentar bei `refundPrompt`) -- zentriertes Popup statt Sheet, gleiche
	   Bauart wie PaymentDialogs `.confirm-popup` (dort ausführlicher
	   begründet): eine Ja/Ja-aber-später/Nein-Rückfrage muss keine
	   Bildschirmfläche ausnutzen. z-index 60/61, höher als GroupCancelSheet/
	   ServerLineEditor (46/47), falls die zufällig gleichzeitig offen wären. */
	.refund-backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 40%);
		z-index: 60;
	}

	.refund-popup {
		position: fixed;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		z-index: 61;
		width: min(90vw, 24rem);
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-4);
		border-radius: var(--radius);
		background: var(--color-surface);
		box-shadow: 0 4px 24px rgb(0 0 0 / 25%);
	}

	.refund-popup p {
		margin: 0;
	}

	#refund-prompt-text {
		font-weight: 600;
		font-size: 1.05rem;
	}

	.refund-amount {
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-crit);
	}

	.refund-popup-actions {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.refund-popup-actions button {
		min-height: var(--tap-min);
		border-radius: var(--radius);
		font: inherit;
		font-weight: 600;
		font-size: 0.95rem;
		cursor: pointer;
	}

	/* Der häufige Fall (direkt am Tisch storniert, Geld gleich zurückgegeben)
	   optisch als "erledigt" hervorgehoben -- oben und deutlich positiv,
	   damit er als Standardweg erkennbar ist. */
	.refund-given {
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	/* Bleibt in der offenen-Rückgaben-Übersicht stehen (s. Script-Kommentar)
	   -- deshalb bewusst NICHT in derselben "erledigt"-Farbe wie oben, aber
	   auch keine Warnfarbe: das Stornieren selbst ist ja gewollt, nur die
	   Rückgabe steht noch aus. */
	.refund-open {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
	}

	.refund-cancel {
		border: none;
		background: transparent;
		color: var(--color-text-muted);
	}
</style>
