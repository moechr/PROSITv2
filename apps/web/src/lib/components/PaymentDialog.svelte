<script lang="ts">
	import { betrag, eingabeBetrag, t, tischName, uhrzeit } from '$lib/i18n/index.svelte';
	import BanknoteSuggestions from '$lib/components/BanknoteSuggestions.svelte';
	import ConnectionNotch from '$lib/components/ConnectionNotch.svelte';
	import NumericKeypad from '$lib/components/NumericKeypad.svelte';
	import Spinner from '$lib/components/Spinner.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { newId } from '$lib/id';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import { fetchTableBill, payTable, type TableBill } from '$lib/orderstate/api';
	import { createSlowFlag } from '$lib/pendingActions.svelte';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';
	import { session } from '$lib/session.svelte';
	import { subscribeToEvents } from '$lib/sse';

	/**
	 * Zahldialog (Ebene 1), auf Tempo überarbeitet: Positionen antippen wählt
	 * Mengen aus. Standard ist
	 * bewusst **nichts** vorausgewählt (0,00 € pro Zeile) — ein vorausgefüllter
	 * Betrag, der auch längst liegengebliebene fremde Positionen mitzählt,
	 * wäre ein unerklärter Eurobetrag über dem Bestätigen-Button. Für den
	 * häufigsten Fall (ganze Rechnung auf einmal) reicht trotzdem ein Tap: auf
	 * die Summenzeile ("Alles auswählen") statt auf jede Position einzeln.
	 * Wer nur einen Teilbetrag kassiert (getrennt zahlende Gäste am selben
	 * Tisch), tippt stattdessen einzelne Positionen hoch; der Dialog bleibt
	 * danach offen für die nächste Runde, bis nichts mehr offen ist.
	 * Trinkgeld optional über "erhalten" (Differenz zum ausgewählten Betrag).
	 * Weiterhin kein Kassenbuch, keine Zahlungsarten-Matrix (siehe
	 * docs/architecture.md).
	 * Zwei Aufrufstellen teilen sich diese eine Komponente: manuell aus der
	 * Bestellstatus-Ansicht heraus (Standard-Tab-Modus) und automatisch direkt
	 * nach dem Senden bei Tischen mit `billingMode = 'sofort'`
	 * (`tables/[id]/+page.svelte`).
	 */
	let { tableId, onClose, onPaid }: { tableId: string; onClose: () => void; onPaid: () => void } = $props();

	/** Für die Kopfzeile (hands-on gewünscht, 2026-08-25: "Bei der rechnung auch oben anzeigen um welchen tisch es sich handelt"). */
	let tableInfo = $derived(catalog.tableById(tableId));

	let bill = $state<TableBill | null>(null);
	/** Ausgewählte Menge je Zeile, die jetzt kassiert werden soll. */
	let selected = $state<Record<string, number>>({});
	let givenText = $state('');
	let loading = $state(true);
	let paying = $state(false);
	/**
	 * Ab 3s ohne Antwort eskaliert der Statustext (Spinner + Hinweis statt nur
	 * "Wird gebucht …") -- payTable() bricht spätestens nach 8s selbst mit
	 * einer klaren Fehlermeldung ab (siehe fetchWithTimeout.ts), aber bis
	 * dahin soll die Bedienung nicht auf einen unveränderten Text starren und
	 * rätseln, ob die App noch reagiert (hands-on gemeldet, 2026-08-09: "kann
	 * der user mit einer progress/status bar etc. bei hängenden
	 * verbindungen bespaßt werden?").
	 */
	const slow = createSlowFlag();
	let error = $state('');

	// `loading` blendet nur den allerersten Ladevorgang ein — ein SSE-getriebenes
	// Nachladen (siehe unten) soll die schon sichtbare Rechnung nicht jedes Mal
	// kurz durch "Lade Rechnung …" ersetzen, das würde bei Sofortabrechnung
	// (häufige Refreshes direkt nach dem Öffnen) nur flackern.
	//
	// `loadSeq` sequenziert überlappende Aufrufe (Ebene 11, hands-on gemeldet,
	// 2026-08-08: reale Race gefunden -- direkt nach dem Öffnen laufen der
	// eigene Anfangs-load() UND ein durch das echte 'orders'-SSE-Event
	// ausgelöster Nachlade-load() oft fast gleichzeitig, v. a. bei
	// Sofortabrechnung direkt nach dem Senden. Ohne Sequenzierung gewinnt
	// einfach, wer zuerst ZURÜCKKOMMT, nicht wer zuletzt GESTARTET wurde --
	// kam die ältere Antwort später zurück, überschrieb sie kommentarlos eine
	// schon getroffene Nutzerauswahl bzw. eine schon vollständigere Rechnung
	// mit einem veralteten Stand. Jeder load()-Aufruf bekommt jetzt eine
	// eigene laufende Nummer und wendet sein Ergebnis nur an, wenn
	// zwischenzeitlich kein neuerer load() gestartet wurde.
	let loadSeq = 0;
	async function load() {
		const seq = ++loadSeq;
		if (!bill) loading = true;
		error = '';
		try {
			const fresh = await fetchTableBill(tableId);
			if (seq !== loadSeq) return; // inzwischen überholt
			bill = fresh;
			// Bestehende Auswahl je Zeile übernehmen statt sie bei jedem
			// Nachladen zu nullen (echter Bug, gefunden 2026-08-25 beim
			// hands-on-Test von Sofortabrechnung: ein SSE-getriebenes
			// Nachladen -- s. Kommentar oben, "v. a. bei Sofortabrechnung
			// direkt nach dem Senden" -- konnte eine gerade erst getroffene
			// Auswahl kommentarlos wieder auf 0 zurücksetzen, mitten im
			// Antippen). `Math.min` kappt nur, falls die offene Menge
			// zwischenzeitlich geschrumpft ist (z. B. woanders schon
			// teilbezahlt). Für den allerersten Aufruf ist `selected` noch
			// leer, jede Zeile fällt also weiterhin auf 0 zurück --
			// "nichts vorausgewählt" bleibt damit für den Erstaufruf
			// unverändert. `givenText`/`keepAsTip` bleiben aus demselben
			// Grund unangetastet; ihr bewusster Reset für die "nächste
			// Runde" nach einer Teilzahlung sitzt jetzt in bookPayment().
			selected = Object.fromEntries(
				fresh.lines.map((l) => [l.lineId, Math.min(selected[l.lineId] ?? 0, l.openQty)])
			);
		} catch (err) {
			if (seq !== loadSeq) return;
			error = friendlyError(err, t('bezahlen.ladenFehler'));
		} finally {
			if (seq === loadSeq) loading = false;
		}
	}
	load();

	// Bei Sofortabrechnung poppt dieser Dialog direkt nach dem Senden auf, oft
	// bevor die outbox-first gebuchte Position überhaupt serverseitig gelandet
	// ist (Ebene 1: nicht-blockierend). Statt darauf zu warten, aktualisiert
	// sich die Rechnung einfach automatisch, sobald das zugehörige
	// "orders"-Event eintrifft — normalerweise nur der Bruchteil einer
	// Sekunde, den die Bedienung ohnehin bräuchte, um überhaupt hinzusehen.
	$effect(() =>
		subscribeToEvents((event) => {
			if (event.type === 'orders' && !paying) load();
		})
	);

	/**
	 * Wird das Gerät ausgerechnet beim Abschicken offline (oder ist es das
	 * schon), landet die gerade erst gesendete Bestellung erstmal nur in der
	 * Outbox -- der Server weiß noch nichts davon, `fetchTableBill()` oben
	 * kennt die Positionen also nicht. Bei Sofortabrechnung poppt der Dialog
	 * dann auf eine leere/unvollständige Rechnung, ohne dass ersichtlich ist,
	 * warum (hands-on gemeldet, 2026-08-26: "sieht man keine positionen zum
	 * abrechnen weil die noch nicht gebucht sind").
	 *
	 * Zwei Ansätze zusammen (bewusst gewählt, siehe Session-Notiz): (1) den
	 * Zustand erklären statt ihn stumm/verwirrend zu lassen, (2) die lokal
	 * schon bekannten Positionen trotzdem anzeigen -- nur eben nicht
	 * auswählbar, bis der Server sie wirklich gebucht hat. Nur `wartend`/
	 * `uebertragen` zählen als "noch unterwegs": eine `abgelehnt`e
	 * Bestellung hat ihre gebuchten Zeilen schon in der echten Rechnung (nur
	 * die ausverkauften Reste brauchen den Ersatz-Weg über SoldOutAlert/
	 * Meine-Bestellungen, nicht diesen hier), eine `fehlgeschlagen`e wird
	 * NIE von selbst ankommen (braucht den bewussten "erneut versuchen"
	 * dort) -- beide hier als "kommt gleich" anzuzeigen wäre falsch.
	 *
	 * Reagiert von selbst auf `outbox.orders` (eigener reaktiver Zustand,
	 * unabhängig von `load()`/dem SSE-Effekt oben) -- sobald die Bestellung
	 * tatsächlich sendet, verschwindet sie hier automatisch UND taucht (über
	 * das reale "orders"-Event) in der echten Rechnung auf.
	 */
	let pendingOutboxOrders = $derived(
		outbox.orders.filter((o) => o.tableId === tableId && (o.state === 'wartend' || o.state === 'uebertragen'))
	);

	interface PendingLine {
		key: string;
		name: string;
		qty: number;
		unitPrice: number;
	}
	interface PendingOrder {
		id: string;
		uhrzeit: string;
		summe: number;
		lines: PendingLine[];
	}

	/**
	 * Je wartender Bestellung ein eigener Block -- NICHT alles zu einer Liste
	 * verschmolzen (hands-on gemeldet, 2026-08-27: "wenn eine bestellung nicht
	 * rausgeht und der spinner bei der abrechnung kommt, dann liste die
	 * bestellungen auch einzeln auf. sonst ist das verwirrend").
	 *
	 * Vorher wurden alle wartenden Bestellungen dieses Tisches über
	 * `name + preis` zusammengezählt. Bei zwei hängenden Bestellungen mit je
	 * einem Bier stand da "2x Bier 0,5l" -- eine Menge, die es so nie gab, und
	 * die man auch nirgends wiederfindet. Genau das war verwirrend: Beim
	 * Nachfassen ("was hängt denn jetzt?") will die Bedienung die Bestellungen
	 * sehen, die sie aufgegeben hat, nicht eine Summe daraus.
	 *
	 * Innerhalb EINER Bestellung wird weiterhin zusammengefasst -- da ist
	 * "3x Bier" tatsächlich das, was bestellt wurde, und entspricht der
	 * Gruppierung der echten Rechnung unten.
	 */
	let pendingOrders = $derived.by((): PendingOrder[] =>
		pendingOutboxOrders.map((order) => {
			const byKey = new Map<string, PendingLine>();
			for (const line of order.lines) {
				const key = `${line.name}__${line.price}`;
				const existing = byKey.get(key);
				if (existing) existing.qty += line.qty;
				else byKey.set(key, { key, name: line.name, qty: line.qty, unitPrice: line.price });
			}
			const lines = [...byKey.values()];
			return {
				id: order.id,
				uhrzeit: uhrzeit(order.createdAt),
				summe: lines.reduce((s, l) => s + l.qty * l.unitPrice, 0),
				lines
			};
		})
	);

	/**
	 * Gleiche Artikel (Name + Preis) zu einer Zeile zusammengefasst -- welche
	 * konkrete `order_lines`-Zeile das ist, ist für die Abrechnung irrelevant
	 * (Nutzerfeedback: "hat ja nichts mit der Bestellung zu tun"). Die
	 * Auswahl selbst bleibt weiterhin pro `lineId` gespeichert (das braucht
	 * die API so), Antippen einer Gruppe befüllt/leert einfach die
	 * zugehörigen Zeilen der Reihe nach (FIFO beim Erhöhen, in umgekehrter
	 * Reihenfolge beim Verringern, damit ein Antippen-Fehler sich einfach
	 * rückgängig machen lässt).
	 */
	interface BillGroup {
		key: string;
		name: string;
		unitPrice: number;
		lineIds: string[];
		totalOpenQty: number;
	}
	let groups = $derived.by((): BillGroup[] => {
		if (!bill) return [];
		const byKey = new Map<string, BillGroup>();
		for (const line of bill.lines) {
			const key = `${line.name}__${line.unitPrice}`;
			let group = byKey.get(key);
			if (!group) {
				group = { key, name: line.name, unitPrice: line.unitPrice, lineIds: [], totalOpenQty: 0 };
				byKey.set(key, group);
			}
			group.lineIds.push(line.lineId);
			group.totalOpenQty += line.openQty;
		}
		return [...byKey.values()];
	});
	let openQtyByLine = $derived.by(() => new Map(bill?.lines.map((l) => [l.lineId, l.openQty]) ?? []));

	function groupSelectedCount(group: BillGroup): number {
		return group.lineIds.reduce((sum, id) => sum + (selected[id] ?? 0), 0);
	}

	function incrementGroup(group: BillGroup) {
		for (const lineId of group.lineIds) {
			const openQty = openQtyByLine.get(lineId) ?? 0;
			const current = selected[lineId] ?? 0;
			if (current < openQty) {
				selected = { ...selected, [lineId]: current + 1 };
				return;
			}
		}
	}

	function decrementGroup(group: BillGroup) {
		for (let i = group.lineIds.length - 1; i >= 0; i--) {
			const lineId = group.lineIds[i];
			const current = selected[lineId] ?? 0;
			if (current > 0) {
				selected = { ...selected, [lineId]: current - 1 };
				return;
			}
		}
	}

	let selectedTotal = $derived(
		bill ? bill.lines.reduce((sum, l) => sum + (selected[l.lineId] ?? 0) * l.unitPrice, 0) : 0
	);

	/** Für die Rückfrage vor dem Kassieren (hands-on gewünscht, 2026-08-25: "hier nochmals unterhalb klein auflisten, welche artikel nun abgerechnet werden") -- dieselben Gruppen wie die Positionsliste oben, nur auf das gerade Ausgewählte reduziert. */
	let selectedGroups = $derived(groups.filter((g) => groupSelectedCount(g) > 0));
	let isFullSelection = $derived(bill ? bill.lines.every((l) => (selected[l.lineId] ?? 0) === l.openQty) : false);
	let hasSelection = $derived(selectedTotal > 0);

	/**
	 * Ein Tap auf die Summenzeile wählt alles aus, ein weiterer Tap wählt
	 * wieder alles ab (hands-on gewünscht, 2026-08-25: "es ermöglichen, alle
	 * artikel wieder auf einmal abwählbar zu machen") -- revidiert die
	 * ursprüngliche Einschränkung vom 2026-08-08 ("nach der Maximalauswahl
	 * nicht auf abgewählt gesprungen werden"), die sich in der Praxis als zu
	 * starr erwies: eine versehentliche Komplettauswahl ließ sich bisher nur
	 * Position für Position wieder rückgängig machen.
	 */
	function toggleAll() {
		if (!bill) return;
		selected = Object.fromEntries(bill.lines.map((l) => [l.lineId, isFullSelection ? 0 : l.openQty]));
	}

	let givenAmount = $derived.by(() => {
		const parsed = parseFloat(givenText.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : null;
	});

	/**
	 * Eigener Zifferblock statt der Systemtastatur (hands-on gemeldet,
	 * 2026-08-07: "soll automatisch ein Nummernfeld aufpoppen ... es soll
	 * nicht die Systemtastatur ausklappen") -- das "Erhalten"-Feld war bisher
	 * ein echtes `<input inputmode="decimal">`, das je nach Gerät trotzdem
	 * die volle System-Tastatur einblendet (nimmt am Festzelt-Tresen viel
	 * Bildschirmfläche weg, oft mit unpassendem Layout). Tippt jetzt digit-
	 * weise wie am Taschenrechner: die letzten beiden Ziffern sind Cent
	 * (z. B. "1250" -> 12,50 €), `NumericKeypad` selbst bleibt unverändert
	 * ziffernbasiert (dasselbe Bauteil wie die Tischnummer-Schnellsuche),
	 * nur die Anzeige-Formatierung ist hier speziell (`formatDisplay`).
	 */
	let keypadOpen = $state(false);

	function centsToAmountText(digits: string): string {
		const cents = parseInt(digits, 10) || 0;
		return (cents / 100).toFixed(2);
	}

	/** Live-Anzeige im Zifferblock selbst -- mit Komma/€ statt der rohen Ziffernfolge, damit beim Tippen sofort erkennbar ist, welcher Betrag dabei herauskommt. */
	function formatGivenDigits(digits: string): string {
		return eingabeBetrag(centsToAmountText(digits));
	}

	function confirmGivenAmount(digits: string) {
		givenText = centsToAmountText(digits);
		keypadOpen = false;
	}
	/**
	 * Die Differenz "erhalten minus Rechnung" ist in erster Linie Rückgeld,
	 * das an den Gast zurückgeht -- nicht automatisch Trinkgeld (Nutzerkorrektur:
	 * die ursprüngliche Version hat das immer als Trinkgeld gebucht). Nur wenn
	 * die Bedienung explizit ankreuzt, dass der Gast das Rückgeld dagelassen
	 * hat, wird daraus tatsächlich gebuchtes Trinkgeld.
	 */
	let keepAsTip = $state(false);
	let difference = $derived(
		givenAmount !== null ? Math.max(0, Math.round((givenAmount - selectedTotal) * 100) / 100) : 0
	);
	let givenTooLow = $derived(givenAmount !== null && givenAmount < selectedTotal);

	/**
	 * Eigenes In-App-Popup statt eines nativen `window.confirm()` (hands-on
	 * gemeldet, 2026-08-17: "kann das popup ... auch in die app integriert
	 * werden?") -- ein Browser-Dialog fällt optisch aus dem sonst
	 * durchgängig eigenen App-Design, lässt sich nicht stylen und blockiert
	 * synchron. `confirmingPayment` ersetzt den früheren synchronen
	 * `window.confirm()`-Rückgabewert: `confirm()` bricht bei aktivierter
	 * Rückfrage jetzt einfach ab und öffnet stattdessen dieses Popup,
	 * `payAfterConfirm()`/`dismissConfirm()` unten sind seine beiden Antworten.
	 */
	let confirmingPayment = $state(false);

	/**
	 * Die Zahlungs-ID des zuletzt gescheiterten Versuchs, zusammen mit dem,
	 * was damals kassiert werden sollte. Tippt die Bedienung nach einer
	 * Fehlermeldung mit UNVERÄNDERTER Auswahl erneut, geht dieselbe ID raus --
	 * war die erste Anfrage doch angekommen (nur die Antwort nicht), bucht der
	 * Server sie nicht ein zweites Mal. Ändert sich die Auswahl, ist es ein
	 * neuer Vorgang mit neuer ID.
	 */
	let offenerVersuch: { schluessel: string; id: string } | null = null;

	/** Der eigentliche Buchungsvorgang -- ausgelagert, weil er jetzt von zwei Stellen aus startet: direkt (Rückfrage aus) oder erst nach Bestätigung im Popup (Rückfrage an). */
	async function bookPayment() {
		if (!bill) return;
		const lines = bill.lines
			.filter((l) => (selected[l.lineId] ?? 0) > 0)
			.map((l) => ({ lineId: l.lineId, qty: selected[l.lineId] }));
		const tip = keepAsTip ? difference : 0;
		const schluessel = JSON.stringify({ tableId, lines, tip });
		const paymentId = offenerVersuch?.schluessel === schluessel ? offenerVersuch.id : newId();
		offenerVersuch = { schluessel, id: paymentId };
		paying = true;
		error = '';
		slow.start();
		try {
			await payTable(paymentId, tableId, lines, tip);
			offenerVersuch = null;
			onPaid();
			// Bewusster Reset für die "nächste Runde" (siehe load()-Kommentar --
			// dort wird die Auswahl seit 2026-08-25 sonst über jeden Nachladevorgang
			// hinweg erhalten). Nach einer erfolgreichen (Teil-)Zahlung soll
			// dagegen wirklich bei 0 begonnen werden, nicht die gerade abgebuchte
			// Menge/den eingegebenen Betrag der vorigen Runde weiterschleppen.
			selected = {};
			givenText = '';
			keepAsTip = false;
			await load();
			// Alles bezahlt -> wie im Vorbild automatisch zurück zum Sitzplan
			// (hier: Dialog schließen). Zahlt nur ein Gast seinen Teil, bleibt der
			// Dialog für die nächste Runde offen (Rest ist noch da).
			if (!bill || bill.lines.length === 0) onClose();
		} catch (err) {
			error = friendlyError(err, t('bezahlen.fehlgeschlagen'));
		} finally {
			paying = false;
			slow.stop();
		}
	}

	/**
	 * Optionale Rückfrage vor dem eigentlichen Buchen (Ebene 11,
	 * hands-on gemeldet 2026-08-08: "was ist mit
	 * dem bestätigen vor Barzahlung gemeint? baue es einfach mal ein.") --
	 * global über die Verwaltung ein-/ausschaltbar (`catalog.eventSettings.
	 * confirmBeforePayment`), gegen Fehltipps beim schnellen Kassieren.
	 * PROSIT unterscheidet bewusst nicht zwischen bar/Karte (siehe
	 * docs/architecture.md, "keine Zahlungsarten-Matrix"), die Rückfrage gilt
	 * deshalb für jede Zahlung.
	 *
	 * Persönliche Übersteuerung (Ebene 11, hands-on gewünscht 2026-09-01,
	 * `session.confirmBeforePayment` -- siehe PreferencesSheet.svelte) geht
	 * vor: `null` heißt "keine gesetzt", dann gilt weiter die event-weite
	 * Vorgabe.
	 */
	function confirm() {
		if (!bill || !hasSelection || givenTooLow || error) return;
		const rueckfrageNoetig = session.confirmBeforePayment ?? catalog.eventSettings.confirmBeforePayment;
		if (rueckfrageNoetig) {
			confirmingPayment = true;
			return;
		}
		bookPayment();
	}

	function payAfterConfirm() {
		confirmingPayment = false;
		bookPayment();
	}

	function dismissConfirm() {
		confirmingPayment = false;
	}
</script>

<div class="modal-root" use:modal={{ onClose }}>
<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<div class="sheet">
	<!-- Eigene, feste Kopfzeile statt eines mit hochscrollenden <h2> (hands-on
	     gemeldet, 2026-08-07: "wichtige Elemente immer an derselben Position",
	     im Zuge der Umstellung auf ein bildschirmfüllendes Fenster, siehe
	     .sheet weiter unten) -- bleibt zusammen mit Titel und Schließen-Kreuz
	     immer sichtbar, unabhängig davon, wie lang die Positionsliste
	     darunter ist. -->
	<header class="dialog-header">
		<div class="header-title">
			<h2>{t('bezahlen.titel')}</h2>
			{#if tableInfo}
				<p class="table-label">{tableInfo.roomLabel} · {tischName(tableInfo.table.displayName)}</p>
			{/if}
		</div>
		<div class="header-actions">
			<!-- Verbindungssignal auch hier nötig (hands-on gewünscht,
			     2026-08-25): dieses Sheet ist blickdicht und deckt den
			     globalen Verbindungs-Hinweisstreifen (ConnectionBanner.svelte,
			     Root-Layout) komplett ab -- ohne eigenes Signal hier sah die
			     Bedienung im Fehlerfall nur eine unerklärte "Failed to
			     fetch"-Meldung, ohne zu wissen, DASS das Gerät gerade offline
			     ist. -->
			<!-- compact: teilt sich die Kopfzeile mit Titel/Tischlabel und dem
			     Schließen-Kreuz -- bleibt beim knappen Punkt (Rot weiterhin
			     mit "Offline"-Wort). -->
			<ConnectionNotch compact />
			<!-- `data-rundgang`: Ziel des Rundgang-Schritts "Der Zahldialog" (Migration
			     0051). Dieses Sheet füllt den ganzen Bildschirm und begräbt den Kopf
			     der Tischseite -- das Kreuz ist der einzige Weg zurück. -->
			<button class="close-x" data-rundgang="zahldialog-schliessen" onclick={onClose} aria-label={t('allgemein.schliessen')}>
				<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M6 6l12 12M18 6L6 18" />
				</svg>
			</button>
		</div>
	</header>

	<div class="scroll-area scroll-shadows">
		{#if loading}
			<p class="hint"><Spinner size={15} /> {t('bezahlen.laedt')}</p>
		{:else if error}
			<!-- Kein "vertrau der letzten bekannten Rechnung" -- die Buchung
			     unten bleibt gesperrt, solange dieser Fehler steht (siehe
			     `disabled` am Bestätigen-Button): abgerechnet werden darf nur,
			     was der Server gerade wirklich bestätigt hat (hands-on
			     gewünscht, 2026-08-25: "es sollte ja nur abgerechnet werden,
			     wenn man online ist und dies auch vom server bestätigt werden
			     kann"). -->
			<p class="error">{t('bezahlen.pausiert', { fehler: error })}</p>
		{/if}

		{#if pendingOrders.length > 0}
			<!-- Ansatz 1 (erklären) + Ansatz 2 (trotzdem anzeigen) zusammen,
			     siehe Kommentar bei `pendingOutboxOrders` oben. Bewusst
			     AUSSERHALB von `{#if bill}`: gerade der Fall, in dem der allererste
			     `fetchTableBill()` mangels Netz fehlschlägt (`bill` bleibt `null`),
			     ist der eigentlich gemeldete -- diese lokal schon bekannten
			     Positionen kommen unabhängig von jedem Netzwerk-Ergebnis direkt
			     aus der Outbox. Kein `.line-tap`-Button wie unten -- diese Zeilen
			     sind nicht antippbar, es gibt (noch) nichts zum Auswählen.

			     Je Bestellung ein eigener Kasten mit Uhrzeit und Summe, statt
			     einer verschmolzenen Liste (siehe `pendingOrders` oben). -->
			<div class="pending-block">
				<p class="pending-hint">
					<Spinner size={13} />
					{pendingOrders.length === 1
						? t('bezahlen.eineUnterwegs')
						: t('bezahlen.mehrereUnterwegs', { anzahl: pendingOrders.length })}
				</p>
				{#each pendingOrders as order (order.id)}
					<div class="pending-order">
						<div class="pending-order-head">
							<span class="pending-order-time">{t('zeit.uhr', { zeit: order.uhrzeit })}</span>
							<span class="pending-tag">{t('bezahlen.wirdGesendet')}</span>
						</div>
						<ul class="pending-lines">
							{#each order.lines as line (line.key)}
								<li>
									<span>{line.qty}× {line.name}</span>
									<span class="pending-line-sum">{betrag(line.qty * line.unitPrice)}</span>
								</li>
							{/each}
						</ul>
						<div class="pending-order-sum">{t('bezahlen.summe', { betrag: betrag(order.summe) })}</div>
					</div>
				{/each}
			</div>
		{/if}

		{#if bill}
			{#if bill.lines.length === 0}
				{#if pendingOrders.length === 0}
					<p class="hint">{t('bezahlen.nichtsOffen')}</p>
				{/if}
			{:else}
				<p class="tap-hint">{t('bezahlen.antippen')}</p>
				<ul class="lines">
					{#each groups as group (group.key)}
						{@const count = groupSelectedCount(group)}
						<li class="line" class:selected={count > 0}>
							<button class="line-tap" onclick={() => incrementGroup(group)}>
								<span class="check" aria-hidden="true">
									{#if count > 0}
										<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
											<path d="M4 12l5 5L20 6" />
										</svg>
									{/if}
								</span>
								<span class="qty-name">
									<span class="qty-name-line">
										{#if count > 0 && count < group.totalOpenQty}
											{count}/{group.totalOpenQty}×
										{:else}
											{group.totalOpenQty}×
										{/if}
										{group.name}
									</span>
									<!-- Einzelpreis zusätzlich zur Summe (hands-on gewünscht,
									     2026-08-25: "bei der rechnungansicht muss unbedingt auch
									     der einzelpreis noch beim artikel angezeigt werden") --
									     bei größeren Mengen war bisher nur die Summe zu sehen,
									     der Preis pro Stück nirgends nachprüfbar. -->
									<span class="unit-price">{t('bezahlen.einzelpreis', { preis: betrag(group.unitPrice) })}</span>
								</span>
								<span class="amount">
									{betrag(count > 0 ? count * group.unitPrice : group.totalOpenQty * group.unitPrice)}
								</span>
							</button>
							{#if count > 0}
								<button
									class="line-minus"
									onclick={() => decrementGroup(group)}
									aria-label={t('bezahlen.einheitEntfernen', { name: group.name })}
								>
									&minus;
								</button>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
	</div>

	<!-- Bewusst außerhalb von .scroll-area: Summe, Erhalten-Eingabe und der
	     Bestätigen-Button sollen beim Scrollen durch eine lange Positionsliste
	     immer sichtbar bleiben (Nutzerfeedback), damit der ausgewählte Betrag
	     nie aus dem Blick gerät. -->
	{#if bill && bill.lines.length > 0}
		<div class="footer">
			<button class="total" onclick={toggleAll}>
				<span
					>{isFullSelection
						? t('bezahlen.allesAbwaehlen')
						: hasSelection
							? t('bezahlen.teilbetragAlles')
							: t('bezahlen.allesAuswaehlen')}</span
				>
				<span>{betrag(selectedTotal)}</span>
			</button>

			<!-- Eingabe und Scheinauswahl in einer Zeile statt zwei (Nutzerfeedback:
			     Platz sparen) -- das Feld nimmt den Rest der Breite, die Scheine
			     bleiben klein und fest daneben. -->
			<div class="erhalten-row">
				<button class="erhalten-display" onclick={() => (keypadOpen = true)} aria-label={t('bezahlen.erhaltenEingeben')}>
					{#if givenText}
						{eingabeBetrag(givenText)}
					{:else}
						<span class="erhalten-placeholder">{eingabeBetrag(selectedTotal)}</span>
					{/if}
				</button>
				<BanknoteSuggestions total={selectedTotal} onSelect={(amount) => (givenText = amount.toFixed(2))} />
			</div>
			<!-- Fester Platzhalter, immer gerendert (auch leer): ohne das hier
			     reservierte Mindesthöhe sprang der Bestätigen-Button beim Tippen im
			     "Erhalten"-Feld ständig auf/ab, sobald der Rückgeldbereich erschien
			     oder verschwand -- störend im produktiven Einsatz (Nutzerfeedback).
			     Höhe richtet sich danach, ob überhaupt eine zweite Zeile (Trinkgeld-
			     Checkbox) möglich ist (hands-on gemeldet, 2026-08-08: "warum ist ...
			     so viel Platz" -- die feste Reserve war für zwei Zeilen bemessen,
			     obwohl die Trinkgeld-Checkbox standardmäßig aus ist und dann nie
			     erscheint). -->
			<div class="change-area" class:tall={catalog.eventSettings.tipAsChangeEnabled}>
				{#if givenTooLow}
					<p class="error">{isFullSelection ? t('bezahlen.zuNiedrigGesamt') : t('bezahlen.zuNiedrigTeil')}</p>
				{:else if difference > 0}
					<p class="change" class:tip={keepAsTip}>
						{keepAsTip
							? t('bezahlen.trinkgeld', { betrag: betrag(difference) })
							: t('bezahlen.rueckgeld', { betrag: betrag(difference) })}
					</p>
					{#if catalog.eventSettings.tipAsChangeEnabled}
						<label class="tip-toggle">
							<input type="checkbox" bind:checked={keepAsTip} />
							{t('bezahlen.trinkgeldDa')}
						</label>
					{/if}
				{/if}
			</div>
		</div>
	{/if}

	<!-- Nur noch der Bestätigen-Button hier -- "Schließen" lebt jetzt im
	     Kopfbereich (Kreuz), keine doppelte Aktion mehr für dieselbe Sache. -->
	{#if bill && bill.lines.length > 0}
		<div class="actions">
			<button class="confirm" onclick={confirm} disabled={paying || !hasSelection || givenTooLow || !!error}>
				{#if paying}
					<Spinner size={15} />
					{slow.value ? t('bezahlen.wirdGebuchtLangsam') : t('bezahlen.wirdGebucht')}
				{:else}
					{t('bezahlen.alsBezahltMarkieren')}
				{/if}
			</button>
		</div>
	{/if}
</div>
</div>

{#if keypadOpen}
	<!-- Eigener Zifferblock statt Systemtastatur (siehe Script-Kommentar bei
	     `keypadOpen`) -- eigene, höhere Ebene über dem Zahldialog-Sheet
	     selbst, sonst würde der Dialog beim Tippen mit hinter der System-
	     tastatur wegrutschen. -->
	<div class="modal-root" use:modal={{ onClose: () => (keypadOpen = false) }}>
	<div class="backdrop keypad-backdrop" use:scrollLock onclick={() => (keypadOpen = false)} role="presentation"></div>
	<div class="keypad-sheet">
		<!-- Zu zahlender Betrag bleibt beim Eintippen sichtbar (hands-on
		     gemeldet, 2026-08-07: "bei der ausgeklappten Tastatur sollte der zu
		     zahlende Betrag auch sichtbar sein") -- sonst müsste zum Vergleichen
		     zwischendurch immer wieder der Zifferblock weggetippt werden. -->
		<p class="keypad-total">{t('bezahlen.zuZahlen', { betrag: eingabeBetrag(selectedTotal) })}</p>
		<NumericKeypad
			label={t('bezahlen.erhalten')}
			maxLength={6}
			allowDecimal
			formatDisplay={formatGivenDigits}
			onConfirm={confirmGivenAmount}
		/>
		<button class="keypad-close" onclick={() => (keypadOpen = false)}>{t('allgemein.schliessen')}</button>
	</div>
	</div>
{/if}

{#if confirmingPayment}
	<!-- Eigene, höchste Ebene (siehe Script-Kommentar bei `confirmingPayment`)
	     -- über dem Zifferblock, falls der ausnahmsweise doch noch offen war. -->
	<div class="modal-root" use:modal={{ onClose: dismissConfirm }}>
	<div class="backdrop confirm-backdrop" use:scrollLock onclick={dismissConfirm} role="presentation"></div>
	<div class="confirm-popup" role="alertdialog" aria-modal="true" aria-labelledby="confirm-payment-text">
		<p id="confirm-payment-text">
			{isFullSelection
				? t('bezahlen.bestaetigenGesamt', { betrag: eingabeBetrag(selectedTotal) })
				: t('bezahlen.bestaetigenTeil', { betrag: eingabeBetrag(selectedTotal) })}
		</p>
		<ul class="confirm-popup-lines">
			{#each selectedGroups as group (group.key)}
				<li>{groupSelectedCount(group)}× {group.name}</li>
			{/each}
		</ul>
		<div class="confirm-popup-actions">
			<button class="confirm-popup-cancel" onclick={dismissConfirm}>{t('allgemein.abbrechen')}</button>
			<button class="confirm-popup-accept" onclick={payAfterConfirm}>{t('bezahlen.bezahltMarkieren')}</button>
		</div>
	</div>
	</div>
{/if}

<style>
	/* z-index 46/47 statt der bisherigen 40/41 -- sonst läge dieses
	   bildschirmfüllende Sheet unsichtbar hinter `.sticky-head` in
	   tables/[id]/+page.svelte (z-index 45 seit dem 2026-09-02er
	   Warenkorb-Fix). Gleicher Fund/gleiche Lösung wie in MixSheet.svelte,
	   dort ausführlicher begründet. */
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 40%);
		z-index: 46;
	}

	/* Bildschirmfüllend statt eines unten hängenden Sheets (hands-on gemeldet,
	   2026-08-07: "darf ruhig auf den gesamten Bildschirm verteilt sein --
	   ähnlich wie beim Statusfenster. Das muss nicht nur unten rumlungern,
	   sondern soll den Platz ausnutzen und wichtige Elemente immer an
	   derselben Position beinhalten") -- feste Kopfzeile (`.dialog-header`)
	   und Fußbereich (`.footer`/`.actions`) bleiben unverändert an ihrer
	   Stelle, nur `.scroll-area` dazwischen wächst/scrollt mit dem jetzt
	   verfügbaren vollen Platz. */
	.sheet {
		position: fixed;
		inset: 0;
		display: flex;
		flex-direction: column;
		background: var(--color-surface);
		z-index: 47;
	}

	.dialog-header {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-5) var(--space-4) var(--space-3);
		border-bottom: 1px solid var(--color-border);
	}

	.header-title {
		min-width: 0;
	}

	/* Notch + Schließen-Kreuz als eine gemeinsame rechte Gruppe -- sonst
	   würde `.dialog-header`s `justify-content: space-between` die Notch
	   als drittes Element in die Mitte schieben statt sie neben dem Kreuz
	   zu halten. */
	.header-actions {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		flex-shrink: 0;
	}

	/* Welcher Tisch das ist, bleibt beim Scrollen der Positionsliste sichtbar
	   (hands-on gewünscht, 2026-08-25) -- an zwei Tischen fast gleichzeitig
	   kassiert, sonst nicht mehr auf den ersten Blick zu unterscheiden,
	   welcher Dialog gerade offen ist. */
	.table-label {
		margin: 0.2em 0 0;
		font-size: 0.9rem;
		font-weight: 600;
		color: var(--color-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.close-x {
		flex-shrink: 0;
		/* 44px Mindestgröße (HIG-Abgleich 2026-11-17, vorher 38px). */
		width: 2.75rem;
		height: 2.75rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.scroll-area {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: var(--space-4);
	}

	.footer {
		flex-shrink: 0;
		padding: var(--space-3) var(--space-4);
		border-top: 1px solid var(--color-border);
	}

	h2 {
		margin: 0;
		font-size: 1.3rem;
	}

	.hint {
		color: var(--color-text-muted);
		font-size: 1.05rem;
	}

	.tap-hint {
		margin: 0 0 var(--space-2);
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	/* Noch nicht beim Server angekommene Positionen (Outbox), siehe
	   Kommentar bei `pendingOutboxOrders` -- deutlich zurückhaltender als
	   die echte, abrechenbare Liste darunter (kein Rahmen/keine Fläche wie
	   `.line-tap`), damit auf den ersten Blick klar ist: hier ist nichts zu
	   tun, nur abzuwarten. */
	.pending-block {
		margin: 0 0 var(--space-4);
		padding: var(--space-3);
		border: 1px dashed var(--color-border);
		border-radius: var(--radius-sm);
	}

	.pending-hint {
		display: flex;
		/* Oben ausrichten, nicht mittig: Der Text läuft auf einem Handy über
		   zwei bis drei Zeilen, ein mittig sitzender Spinner stünde dann
		   irgendwo neben der zweiten Zeile statt am Satzanfang. */
		align-items: flex-start;
		gap: var(--space-2);
		margin: 0 0 var(--space-2);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.pending-hint :global(.spinner) {
		/* Auf die Höhe der ersten Textzeile setzen. */
		margin-top: 0.15em;
		flex-shrink: 0;
	}

	/* Ein eigener, sichtbar abgegrenzter Kasten je wartender Bestellung --
	   damit auf einen Blick zählbar ist, WIE VIELE Bestellungen hängen und
	   welche Artikel zu welcher gehören (siehe `pendingOrders` im Skript). */
	.pending-order {
		margin-top: var(--space-2);
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-sm);
		background: var(--color-bg);
	}

	.pending-order-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		margin-bottom: var(--space-1);
	}

	.pending-order-time {
		font-size: 0.8rem;
		font-weight: 700;
		color: var(--color-text-muted);
	}

	.pending-order-sum {
		margin-top: var(--space-1);
		padding-top: var(--space-1);
		border-top: 1px solid var(--color-border);
		text-align: right;
		font-size: 0.82rem;
		font-weight: 700;
		color: var(--color-text-muted);
	}

	.pending-lines {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.pending-lines li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		font-size: 0.9rem;
		color: var(--color-text-muted);
	}

	.pending-line-sum {
		flex-shrink: 0;
		font-variant-numeric: tabular-nums;
	}

	.pending-tag {
		flex-shrink: 0;
		font-size: 0.72rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		color: var(--color-warn);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.lines {
		list-style: none;
		margin: 0 0 var(--space-3);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	/* Zeile = Tap-Fläche (Menge erhöhen) + eigener Minus-Button (Menge
	   verringern) -- getrennte Tap-Ziele statt einer einzigen Fläche, die
	   zyklisch durchschaltet, war Nutzerfeedback: "ganz klar sichtbar werden,
	   welcher Artikel zur Abrechnung dazu kommt" ließ sich damit eindeutiger
	   lösen als mit reiner Farbgebung. */
	.line {
		display: flex;
		align-items: stretch;
		gap: var(--space-2);
	}

	.line-tap {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex: 1;
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		font-size: 1.05rem;
		text-align: left;
		cursor: pointer;
	}

	/* Deutlich sichtbarer Unterschied ausgewählt/nicht: Rahmen, Hintergrund,
	   Fettung UND ein Häkchen -- nicht nur ein Farbton, der leicht übersehen
	   werden kann. */
	.line.selected .line-tap {
		border: 2px solid var(--color-accent);
		background: var(--color-accent-soft);
		color: var(--color-text);
		font-weight: 600;
	}

	.check {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 1.2em;
		height: 1.2em;
		border-radius: 999px;
		border: 2px solid var(--color-border);
		color: var(--color-accent-contrast);
	}

	.line.selected .check {
		border-color: var(--color-accent);
		background: var(--color-accent);
	}

	.qty-name {
		flex: 1;
		display: flex;
		flex-direction: column;
		/* `gap` statt Absatz-Rand -- die Zeilenhöhe soll sich nicht ändern,
		   nur weil jetzt zwei Zeilen statt einer drinstehen. */
		gap: 0.1em;
	}

	.unit-price {
		font-size: 0.85rem;
		font-weight: 400;
		color: var(--color-text-muted);
	}

	.amount {
		flex-shrink: 0;
		font-weight: 600;
	}

	/* Hervorhebung erst bei Auswahl -- der Preis selbst ist immer sichtbar
	   (auch unausgewählt, s. Template), nur die Betonung ändert sich. */
	.line.selected .amount {
		color: var(--color-accent);
		font-size: 1.15rem;
	}

	.line-minus {
		flex-shrink: 0;
		width: var(--tap-min);
		min-height: var(--tap-min);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-crit);
		background: var(--color-crit-bg);
		color: var(--color-crit);
		font-size: 1.3rem;
		font-weight: 700;
		line-height: 1;
		cursor: pointer;
	}

	/* Deutlich als eigener Button erkennbar statt einer reinen Textzeile mit
	   oberer Trennlinie (hands-on gemeldet, 2026-08-07: "'Alles auswählen'
	   soll etwas prägnanter als Button sichtbar sein") -- Rahmen, Füllung
	   und Radius wie die übrigen Buttons in diesem Dialog, statt nur `border-
	   top`. */
	.total {
		display: flex;
		justify-content: space-between;
		align-items: center;
		width: 100%;
		min-height: var(--tap-min);
		margin: 0 0 var(--space-3);
		padding: var(--space-3);
		border: 2px solid var(--color-accent);
		border-radius: var(--radius);
		background: var(--color-accent-soft);
		color: var(--color-text);
		font-weight: 700;
		font-size: 1.4rem;
		cursor: pointer;
	}

	.total span:first-child {
		font-size: 0.9rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.erhalten-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-bottom: var(--space-2);
	}

	.erhalten-display {
		flex: 1;
		min-width: 0;
		min-height: var(--tap-min);
		display: flex;
		align-items: center;
		font-size: 1.15rem;
		font-weight: 700;
		color: var(--color-text);
		text-align: left;
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		cursor: pointer;
	}

	.erhalten-placeholder {
		font-weight: 500;
		color: var(--color-text-muted);
	}

	/* Eigener Zifferblock statt Systemtastatur (hands-on gemeldet,
	   2026-08-07) -- eigene, über dem Zahldialog-Sheet selbst liegende Ebene
	   (siehe Template), kein `z-index` unter dessen 40/41 mehr. */
	.keypad-backdrop {
		z-index: 50;
	}

	.keypad-sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 51;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-4);
		padding-bottom: calc(var(--space-4) + var(--safe-bottom));
		background: var(--color-surface);
		border-radius: var(--radius) var(--radius) 0 0;
		box-shadow: 0 -4px 20px rgb(0 0 0 / 15%);
	}

	.keypad-total {
		margin: 0;
		text-align: center;
		font-size: 1.2rem;
		font-weight: 700;
		color: var(--color-text-muted);
	}

	.keypad-close {
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font-weight: 600;
		font-size: 1.05rem;
		cursor: pointer;
	}

	/* Feste Mindesthöhe -- bleibt leer, aber gleich hoch, wenn (noch) nichts
	   einzutragen ist, damit der Bestätigen-Button darunter nicht ständig
	   springt. Nur eine Zeile (Rückgeld-Text) standardmäßig; die zweite
	   Zeile (Trinkgeld-Checkbox) gibt es nur bei eingeschaltetem
	   `catalog.eventSettings.tipAsChangeEnabled` -- die Reserve wächst dann mit. */
	.change-area {
		min-height: 1.6em;
	}

	.change-area.tall {
		min-height: 3.4em;
	}

	.change {
		margin: 0 0 var(--space-1);
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.change.tip {
		color: var(--color-ok);
	}

	.tip-toggle {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: 0.9rem;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.tip-toggle input {
		flex-shrink: 0;
		width: 1.2em;
		height: 1.2em;
	}

	.actions {
		flex-shrink: 0;
		display: flex;
		gap: var(--space-2);
		padding: 0 var(--space-4) var(--space-4);
		/* `.sheet` ist `inset: 0`, dieser Button sitzt also am echten unteren
		   Bildschirmrand -- ohne diesen Zuschlag läuft "Als bezahlt
		   markieren" hinter den Home-Indicator-Streifen eines iPhones. */
		padding-bottom: calc(var(--space-4) + var(--safe-bottom));
	}

	.actions button {
		flex: 1;
		min-height: var(--tap-min);
		border-radius: var(--radius);
		font-weight: 600;
		font-size: 1.05rem;
		cursor: pointer;
		padding: 0 var(--space-2);
	}

	.actions button:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.confirm {
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	/* Eigenes In-App-Popup statt window.confirm() (siehe Script-Kommentar bei
	   `confirmingPayment`) -- über allem anderen in diesem Dialog, deshalb ein
	   höherer z-index als sowohl das Sheet (41) als auch der Zifferblock
	   (50/51). Zentriert statt eines von unten hochfahrenden Sheets: eine
	   Ja/Nein-Rückfrage mit einem einzigen Satz braucht keine Bildschirmfläche
	   auszunutzen, wirkt zentriert eher wie ein bewusster Zwischenschritt. */
	.confirm-backdrop {
		z-index: 60;
	}

	.confirm-popup {
		position: fixed;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		z-index: 61;
		width: min(90vw, 24rem);
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-4);
		border-radius: var(--radius);
		background: var(--color-surface);
		box-shadow: 0 4px 24px rgb(0 0 0 / 25%);
	}

	.confirm-popup p {
		margin: 0;
		font-weight: 600;
		font-size: 1.15rem;
	}

	/* Klein aufgelistet, WAS genau abgerechnet wird (hands-on gewünscht,
	   2026-08-25) -- die Rückfrage selbst nennt nur die Summe, bei mehreren
	   unterschiedlichen Positionen war daraus bisher nicht ersichtlich,
	   welche das konkret sind. */
	.confirm-popup-lines {
		margin: calc(var(--space-3) * -1) 0 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 0.2em;
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.confirm-popup-actions {
		display: flex;
		gap: var(--space-2);
	}

	.confirm-popup-actions button {
		flex: 1;
		min-height: var(--tap-min);
		border-radius: var(--radius);
		font-weight: 600;
		font-size: 1.05rem;
		cursor: pointer;
	}

	.confirm-popup-cancel {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
	}

	.confirm-popup-accept {
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}
</style>
