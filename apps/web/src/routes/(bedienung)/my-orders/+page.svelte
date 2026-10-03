<script lang="ts">
	import { betrag, t, tischName } from '$lib/i18n/index.svelte';
	import type { TextSchluessel } from '$lib/i18n/de';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import AppMenuButton from '$lib/components/AppMenuButton.svelte';
	import ErsatzSheet from '$lib/components/ErsatzSheet.svelte';
	import StatusChip from '$lib/components/StatusChip.svelte';
	import TableOrderStatus from '$lib/components/TableOrderStatus.svelte';
	import { catalog, type Product } from '$lib/catalog.svelte';
	import { connectionStatus } from '$lib/connectionStatus.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import { bucheErsatz } from '$lib/ersatz';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import type { OutboxOrder, OutboxState } from '$lib/outbox/types';
	import { cancelLine, editLine } from '$lib/orderstate/api';
	import {
		offeneRueckerstattungen,
		offeneZubereitung,
		unbezahlteZeilen,
		waiterHistory
	} from '$lib/waiterHistory.svelte';

	let sorted = $derived([...outbox.orders].sort((a, b) => a.createdAt - b.createdAt));

	// "Braucht Handlung": noch nicht raus (wartend/uebertragen/entwurf) oder mit
	// mindestens einer ausverkauften Position, die noch bestätigt werden muss.
	// 'bestaetigt' braucht hier keine eigene Sektion mehr — die Outbox räumt sie
	// ohnehin ~2s nach Erfolg automatisch weg; die dauerhafte, Reload/Geräte-
	// wechsel überstehende Sicht ist der Server-Verlauf unten.
	let needsAction = $derived(sorted.filter((o) => o.state !== 'bestaetigt'));

	// Schlüssel statt fertiger Texte -- übersetzt wird erst beim Anzeigen,
	// damit ein Sprachwechsel auch hier sofort greift.
	const stateLabel: Record<OutboxState, TextSchluessel> = {
		entwurf: 'versand.entwurf',
		wartend: 'versand.wirdGesendet',
		uebertragen: 'versand.wirdGesendet',
		bestaetigt: 'versand.bestaetigt',
		abgelehnt: 'versand.teilsAusverkauft',
		fehlgeschlagen: 'versand.fehlgeschlagen',
		// Anmeldung abgelaufen -- kein Fehler der Bestellung, sondern eine
		// Aufforderung. Deshalb "wartet auf Anmeldung" statt "fehlgeschlagen".
		auth_erforderlich: 'versand.wartetAufAnmeldung'
	};

	const stateVariant: Record<OutboxState, 'ok' | 'warn' | 'crit'> = {
		entwurf: 'warn',
		wartend: 'warn',
		uebertragen: 'warn',
		bestaetigt: 'ok',
		abgelehnt: 'crit',
		fehlgeschlagen: 'crit',
		auth_erforderlich: 'crit'
	};

	function waitSeconds(order: OutboxOrder) {
		return Math.round((Date.now() - order.createdAt) / 1000);
	}

	// Server-gestützter Verlauf (Ebene 1, lange offener Punkt): übersteht
	// Reload/Geräte-/App-Wechsel, anders als die rein lokale, transiente
	// Outbox oben. Kommt jetzt aus dem geteilten `waiterHistory`-Modul
	// (Ebene 11, hands-on 2026-08-26: die Status-Icons am "Meine
	// Bestellungen"-Button im Root-Layout brauchen dieselben Daten) --
	// SSE/Poll laufen dort EINMAL für die ganze Bedienung-Ansicht, nicht
	// hier nochmal separat dupliziert.
	let history = $derived(waiterHistory.orders);
	let historyError = $derived(waiterHistory.error);

	/**
	 * Dieselben vier Zähler wie am "Meine Bestellungen"-Button im Bottom-Nav
	 * ((bedienung)/+layout.svelte), hier zusätzlich mit **Kurztext statt nur
	 * Symbol** (hands-on gewünscht, 2026-08-27: "im geöffneten Meine
	 * bestellungen sollen die einzelnen icons auch nochmals mit erklärendem
	 * kurztext und den anzahlen abgebildet werden"). Der Button allein zeigt
	 * nur die blanken Zeichen -- genug, um "hier steht was an" zu signalisieren,
	 * zu wenig, um es einem Laien ohne Erklärung zuzumuten.
	 *
	 * Bewusst als eigene Kurzübersicht, nicht als Ersatz für die Detailliste
	 * der Rückerstattungen weiter unten: Die Legende beantwortet "was
	 * bedeuten die Zeichen am Knopf", die Liste "welche Positionen genau".
	 */
	let unbezahltCount = $derived(
		catalog.eventSettings.sofortabrechnungEnabled ? unbezahlteZeilen(history) : 0
	);
	let rueckerstattungCount = $derived(
		offeneRueckerstattungen(history, waiterHistory.erledigteRueckerstattungen)
	);
	let inArbeitCount = $derived(offeneZubereitung(history));
	let legendeSichtbar = $derived(
		needsAction.length > 0 || unbezahltCount > 0 || rueckerstattungCount > 0 || inArbeitCount > 0
	);

	// Ersetzt den früheren Status-Umschalter auf der Tischseite (Ebene 1):
	// "Status pro Tisch" ist hier jetzt ein Filter statt einer eigenen
	// Ansicht, "Gesamt" bleibt der Default. Nur Tische mit tatsächlichem
	// Verlauf stehen zur Auswahl, keine leere Sitzplan-Liste.
	//
	// Startwert optional aus `?tisch=<id>` (hands-on gewünscht 2026-09-02:
	// der Link "Alle Bestellungen ansehen" aus tables/[id]/+page.svelte
	// soll direkt auf DIESEM Tisch vorgefiltert öffnen statt auf "alle" --
	// der Filter bleibt danach trotzdem frei änderbar, kein fester Zustand.
	let tableFilter = $state<'alle' | string>($page.url.searchParams.get('tisch') ?? 'alle');
	let historyTables = $derived(
		[...new Map(history.map((o) => [o.tableId, o.tableLabel])).entries()].sort((a, b) =>
			a[1].localeCompare(b[1], 'de')
		)
	);
	let filteredHistory = $derived(
		tableFilter === 'alle' ? history : history.filter((o) => o.tableId === tableFilter)
	);

	async function cancelOrderLine(lineId: string) {
		try {
			await cancelLine(lineId);
			await waiterHistory.reload();
		} catch (err) {
			waiterHistory.error = friendlyError(err, t('tisch.stornierenFehler'));
		}
	}

	async function editOrderLine(lineId: string, edit: { note: string | null; priceOverride: number | null }) {
		try {
			await editLine(lineId, edit);
			await waiterHistory.reload();
		} catch (err) {
			waiterHistory.error = friendlyError(err, t('tisch.bearbeitenFehler'));
		}
	}

	/**
	 * Sicherheitsabfrage vor jedem Stornieren (hands-on gemeldet, 2026-08-06:
	 * "das Stornieren soll immer eine Sicherheitsabfrage beinhalten") -- auch
	 * hier, obwohl serverseitig noch nichts gebucht ist (weder ein noch nicht
	 * gesendeter Entwurf noch eine dauerhaft abgelehnte Bestellung buchen
	 * etwas, siehe orders.ts: jeder Fehlerpfad rollt die Transaktion zurück):
	 * ein Fehltipp würde sonst eine echte Bestellung ungefragt endgültig
	 * verwerfen.
	 */
	function confirmDismiss(order: (typeof needsAction)[number]) {
		const frage =
			order.state === 'fehlgeschlagen'
				? t('meine.verwerfenAbgelehnt', { fehler: order.lastError ?? t('allgemein.unbekannterFehler') })
				: t('meine.verwerfenUngesendet');
		if (confirm(frage)) outbox.dismiss(order.id);
	}

	/**
	 * Ausverkauft ist kein Hinweis, sondern eine offene Aufgabe (hands-on
	 * gewünscht, 2026-08-13): "es soll auf jeden Fall bei Meine Bestellungen
	 * stark gewarnt werden, dass die bestellung überarbeitet werden muss.
	 * Storno des einzelenen artikels soll möglich sein und ein ersatzartikel
	 * soll -- wenn möglich -- der selben bestellung zugeordnet werden können."
	 *
	 * Vorher gab es hier nur "ausverkauft · bestätigen" -- also das Wegräumen
	 * der Meldung. Der Gast stand danach immer noch ohne Getränk da, und
	 * nichts erinnerte mehr daran.
	 */
	let ersatzFuer = $state<{ orderId: string; line: OutboxOrder['lines'][number] } | null>(null);
	let ersatzBusy = $state(false);
	let ersatzFehler = $state<string | null>(null);
	/** Was zuletzt als Ersatz gebucht wurde -- kurz sichtbar, damit der Vorgang sichtbar endet. */
	let ersatzGebucht = $state<{ lineId: string; name: string } | null>(null);

	async function waehleErsatz(product: Product) {
		if (!ersatzFuer) return;
		const { orderId, line } = ersatzFuer;
		ersatzBusy = true;
		ersatzFehler = null;
		// Gemeinsame Logik mit dem Popup im Moment der Ablehnung
		// (SoldOutAlert) -- beide Wege müssen sich gleich verhalten, vor allem
		// darin, wann die ausverkaufte Position als erledigt gilt.
		const ergebnis = await bucheErsatz(orderId, line, product);
		ersatzBusy = false;
		if (ergebnis.ok) {
			ersatzGebucht = { lineId: line.lineId, name: ergebnis.produktName };
			ersatzFuer = null;
			await waiterHistory.reload();
			return;
		}
		ersatzFehler =
			ergebnis.grund === 'ausverkauft'
				? t('tisch.ebenfallsAusverkauft', { name: ergebnis.produktName })
				: friendlyError(ergebnis.fehler, t('ausverkauft.ersatzFehler'));
	}

	/**
	 * Offene Rückgaben: storniert, aber schon bezahlt (hands-on gewünscht,
	 * 2026-08-13). Ohne diese Liste fällt niemandem auf, dass Geld beim
	 * Verein liegt, das dem Gast gehört -- der Storno selbst passiert oft
	 * Minuten später und woanders als die Zahlung. Das Abhaken selbst lebt
	 * jetzt im geteilten `waiterHistory`-Modul (Ebene 11, 2026-08-26) statt
	 * in lokalem `$state` hier -- der Bottom-Nav-Button warnt darüber
	 * ebenfalls und muss sofort mitbekommen, wenn hier etwas abgehakt wird.
	 */
	let offeneRueckgaben = $derived(
		history
			.flatMap((o) => o.lines.map((l) => ({ line: l, tableLabel: o.tableLabel })))
			.filter(
				({ line }) =>
					line.status === 'storniert' &&
					(line.paidAmount ?? 0) > 0 &&
					!waiterHistory.erledigteRueckerstattungen.has(line.lineId)
			)
	);
	let rueckgabeSumme = $derived(offeneRueckgaben.reduce((summe, { line }) => summe + (line.paidAmount ?? 0), 0));

	/**
	 * Tische aus dem eigenen Verlauf, an denen noch Geld offen ist -- mit
	 * Direktweg in den Zahldialog (hands-on gewünscht, 2026-08-27:
	 * "praktisch wäre es noch aus meine bestellungen auch direkt zur
	 * abrechnung eines tisches zu gelangen, wenn posten noch offen sind").
	 *
	 * Bisher führte der Weg immer über Tischliste -> richtigen Tisch suchen ->
	 * Bezahlen. Wer hier gerade sieht, dass an Tisch 7 noch etwas offen ist,
	 * musste ihn danach in der Liste wiederfinden.
	 *
	 * Der offene Betrag wird aus den EIGENEN Bestellungen gerechnet, nicht aus
	 * `fetchTableOverview()` (das kennt den ganzen Tisch, auch fremde
	 * Positionen). Das passt zu dieser Seite -- sie heißt "Meine Bestellungen"
	 * -- und braucht keinen zusätzlichen Abruf. Der Zahldialog selbst zeigt
	 * anschließend ohnehin die vollständige Tischrechnung; die Zahl hier ist
	 * der Anlass hinzugehen, nicht die Abrechnung selbst.
	 *
	 * Stornierte Zeilen zählen nicht mit (die schuldet niemand mehr), und
	 * `paidQty` wird abgezogen, damit eine bereits teilbezahlte Position nur
	 * mit ihrem Rest erscheint -- dieselbe Rechnung wie serverseitig in
	 * `getTableOverview()`.
	 */
	interface OffenerTisch {
		tableId: string;
		tableLabel: string;
		betrag: number;
	}
	let tischeMitOffenemBetrag = $derived.by((): OffenerTisch[] => {
		const proTisch = new Map<string, OffenerTisch>();
		for (const order of history) {
			for (const line of order.lines) {
				if (line.status === 'storniert') continue;
				const offeneMenge = line.qty - (line.paidQty ?? 0);
				if (offeneMenge <= 0) continue;
				const eintrag = proTisch.get(order.tableId) ?? {
					tableId: order.tableId,
					tableLabel: order.tableLabel,
					betrag: 0
				};
				eintrag.betrag += offeneMenge * line.price;
				proTisch.set(order.tableId, eintrag);
			}
		}
		return [...proTisch.values()].sort((a, b) => a.tableLabel.localeCompare(b.tableLabel, 'de'));
	});

	/**
	 * Einzelne, bereits gebuchte Position derselben Bestellung stornieren --
	 * für den Fall, dass der Gast nach "ausverkauft" auch den Rest nicht mehr
	 * will. War sie schon bezahlt, steht der Rückgabebetrag in der Abfrage:
	 * das ist der Moment, in dem jemand ans Portemonnaie denken muss.
	 */
	async function storniereGebuchteZeile(lineId: string, name: string) {
		const bezahlt =
			history.flatMap((o) => o.lines).find((l) => l.lineId === lineId)?.paidAmount ?? 0;
		const frage =
			bezahlt > 0
				? t('meine.stornierenFrageBezahlt', { name, betrag: betrag(bezahlt) })
				: t('meine.stornierenFrage', { name });
		if (!confirm(frage)) return;
		try {
			await cancelLine(lineId);
			await waiterHistory.reload();
		} catch (err) {
			ersatzFehler = friendlyError(err, t('tisch.stornierenFehler'));
		}
	}
</script>

<!-- Kopf und Inhalt getrennt, damit die Ansicht im Startbildschirm-Modus
     eine eigene Scroll-Box bekommt (siehe (bedienung)/+layout.svelte). Im
     Browser-Tab sind das folgenlose <div>s -- dort scrollt weiterhin das
     ganze Dokument. -->
<div class="page-shell">
<div class="sticky-head">
<header class="topbar">
	<AppMenuButton />
	<!-- War 2026-08-29 zu "Bestellungen" gekürzt (Platzgrund: der frühere
	     Bottom-Nav-Knopf war schmal) -- das Bottom-Nav ist seit 2026-09-02
	     komplett weg, der Platzgrund gilt hier auf der eigentlichen Seite
	     ohnehin nicht mehr. "Meine" zurückgeholt (hands-on gemeldet,
	     2026-09-03: "der bestellungen button in der tischansicht entspricht
	     ja 'meinen bestellungen' ... im button und im menü ergänzen, dass das
	     klar ist") -- sonst klingt es nach einem tischübergreifenden
	     Überblick über ALLE Bestellungen, dabei zeigt diese Seite nur die
	     eigene Schicht. -->
	<h1>{t('tische.meineBestellungen')}</h1>
	<!-- Zurück zur Tischliste (hands-on gewünscht 2026-09-02: das Bottom-Nav
	     -- bisher der einzige Weg von hier zurück -- fiel komplett weg, siehe
	     (bedienung)/+layout.svelte). Gleiches SVG/Muster wie der
	     Zurück-Knopf in tables/[id]/+page.svelte. -->
	<button class="back" onclick={() => goto('/tables')} aria-label={t('tisch.zurueckZuTischen')}>
		<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M15 5 8 12l7 7" />
		</svg>
	</button>
</header>
</div>

<!-- `data-rundgang`: Ziel des geführten Rundgangs in den beiden letzten
     Schritten (Migration 0051) -- hier steht die Übungsbestellung, die er am
     Ende wieder aufräumen lässt. -->
<div class="scroll-region scroll-shadows" data-rundgang="meine-liste">

<!-- Legende: dieselben Zeichen wie am Bottom-Nav-Knopf, hier mit Kurztext
     und Anzahl -- siehe Begründung bei `legendeSichtbar` oben. Nur
     gerendert, wenn wirklich etwas ansteht, aus demselben Grund wie am
     Knopf selbst: keine leere Zeile aus reiner Vorsicht. -->
{#if legendeSichtbar}
	<ul class="legende">
		{#if needsAction.length > 0}
			<li>
				<span class="badge">{needsAction.length}</span>
				<span>{t('meine.unterwegs', { anzahl: needsAction.length })}</span>
			</li>
		{/if}
		{#if unbezahltCount > 0}
			<li>
				<span class="icon icon-crit">€</span>
				<span>{t('warnung.unbezahlt', { anzahl: unbezahltCount })}</span>
			</li>
		{/if}
		{#if rueckerstattungCount > 0}
			<li>
				<!-- Dasselbe SVG wie am Bottom-Nav-Knopf statt des ↩-Zeichens
				     (hands-on gemeldet, 2026-08-29: "der Storno pfeil icon ist am
				     handy noch furchtbar hässlich") -- Unicode-Pfeile hängen vom
				     Gerätefont ab. -->
				<span class="icon icon-crit">
					<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M9 15 3 9l6-6" />
						<path d="M3 9h12a5 5 0 0 1 0 10h-4" />
					</svg>
				</span>
				<span>{t('meine.rueckerstattung', { anzahl: rueckerstattungCount })}</span>
			</li>
		{/if}
		{#if inArbeitCount > 0}
			<li>
				<span class="icon icon-muted">
					<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<circle cx="12" cy="12" r="9" />
						<path d="M12 7v5l3.5 3.5" />
					</svg>
				</span>
				<span>{t('warnung.inZubereitung', { anzahl: inArbeitCount })}</span>
			</li>
		{/if}
	</ul>
{/if}

<!-- Ganz oben, noch vor den offenen Bestellungen: hier liegt fremdes Geld.
     Storniert wird oft Minuten später und an anderer Stelle als bezahlt --
     ohne diese Liste erinnert nichts mehr daran (hands-on gewünscht,
     2026-08-13). Abgehakt wird gerätelokal, siehe refundAck.ts. -->
{#if offeneRueckgaben.length > 0}
	<section class="refunds" role="alert">
		<h2>{t('meine.rueckerstattungOffen', { betrag: betrag(rueckgabeSumme) })}</h2>
		<p class="refund-hint">{t('meine.rueckerstattungHinweis')}</p>
		<ul>
			{#each offeneRueckgaben as { line, tableLabel } (line.lineId)}
				<li>
					<span class="refund-line">{tischName(tableLabel)} · {line.qty}× {line.name}</span>
					<span class="refund-amount">{betrag(line.paidAmount ?? 0)}</span>
					<button onclick={() => waiterHistory.markiereRueckerstattungErledigt(line.lineId)}>
						{t('meine.zurueckgegeben')}
					</button>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<!-- Direktweg in den Zahldialog des jeweiligen Tisches (hands-on gewünscht,
     2026-08-27) -- ohne diesen Abschnitt führte der Weg von hier immer über
     die Tischliste und das Wiederfinden des richtigen Tisches. `?pay=1` ist
     der schon vorhandene Einstieg auf der Tischseite (siehe dortiges
     `searchParams.get('pay')`), kein neuer Mechanismus. -->
{#if tischeMitOffenemBetrag.length > 0}
	<section class="offene-tische">
		<h2>{t('meine.nochOffen')}</h2>
		<ul>
			{#each tischeMitOffenemBetrag as tisch (tisch.tableId)}
				<li>
					<a class="tisch-abrechnen" href="/tables/{tisch.tableId}?pay=1">
						<span class="tisch-name">{tischName(tisch.tableLabel)}</span>
						<span class="tisch-betrag">{betrag(tisch.betrag)}</span>
						<span class="tisch-cta">{t('meine.abrechnen')}</span>
					</a>
				</li>
			{/each}
		</ul>
	</section>
{/if}

{#if needsAction.length === 0}
	{#if connectionStatus.online}
		<p class="empty ok">{t('meine.allesGesendet')}</p>
	{:else}
		<p class="empty offline">
			{t('meine.offlineUnsicher')}
		</p>
	{/if}
{:else}
	<div class="list">
		{#each needsAction as order (order.id)}
			<div class="row">
				<div class="row-main">
					<span class="table-label">{tischName(order.tableLabel)}</span>
					<span class="wait">~{waitSeconds(order)}s</span>
					<StatusChip variant={stateVariant[order.state]} label={t(stateLabel[order.state])} />
				</div>

				{#if order.state === 'abgelehnt'}
					<!-- Teilablehnung: die ausverkauften Positionen sind eine offene
					     Aufgabe, keine Meldung zum Wegklicken. Deshalb steht hier eine
					     deutliche Warnung samt der drei möglichen Auswege; gebuchte
					     Positionen derselben Bestellung lassen sich einzeln stornieren,
					     falls der Gast ohne das Ausverkaufte auch den Rest nicht will. -->
					<p class="rework" role="alert">
						{t('meine.ueberarbeiten', { anzahl: order.lines.filter((l) => l.result === 'ausverkauft').length })}
					</p>
					<div class="lines">
						{#each order.lines as line (line.lineId)}
							<div class="line-row" class:sold-out={line.result === 'ausverkauft'}>
								<span>
									{line.qty}× {line.name}
									{#if line.note}<span class="note">{line.note}</span>{/if}
								</span>
								{#if line.result === 'ausverkauft'}
									<span class="line-actions">
										<button class="ersatz" onclick={() => ((ersatzFuer = { orderId: order.id, line }), (ersatzFehler = null))}>
											{t('ausverkauft.ersatzWaehlen')}
										</button>
										<button
											class="ack"
											onclick={() => outbox.dismissLine(order.id, line.lineId)}
											title={t('meine.ohneErsatzTitel')}
										>
											{t('meine.ersatzlos')}
										</button>
									</span>
								{:else}
									<span class="line-actions">
										{#if ersatzGebucht && ersatzGebucht.lineId === line.lineId}
											<span class="ok-marker">{t('meine.ersatzGebucht', { name: ersatzGebucht.name })}</span>
										{:else}
											<span class="ok-marker">{t('meine.gebucht')}</span>
										{/if}
										<button class="storno-line" onclick={() => storniereGebuchteZeile(line.lineId, line.name)}>
											{t('tischstatus.stornieren')}
										</button>
									</span>
								{/if}
							</div>
						{/each}
					</div>
					{#if ersatzFehler}
						<p class="error">{ersatzFehler}</p>
					{/if}
				{:else if order.state === 'fehlgeschlagen'}
					<!-- Ganze Bestellung dauerhaft abgelehnt (4xx, z. B. Tisch existiert
					     nach einem Datenreset nicht mehr) -- anders als "abgelehnt" gibt
					     es hier keine Positionen zum Ersetzen, nur die Fehlermeldung und
					     die Wahl zwischen erneut versuchen (falls die Ursache inzwischen
					     behoben ist) und verwerfen. -->
					<p class="rework" role="alert">
						{t('meine.abgelehnt', { fehler: order.lastError ?? t('allgemein.unbekannterFehler') })}
					</p>
					<div class="lines">
						{#each order.lines as line (line.lineId)}
							<span>
								{line.qty}× {line.name}
								{#if line.note}<span class="note">{line.note}</span>{/if}
							</span>
						{/each}
					</div>
					<div class="retry-actions">
						<button class="ersatz" onclick={() => outbox.retryFailed(order.id)}>{t('allgemein.erneutVersuchen')}</button>
						<button class="discard" onclick={() => confirmDismiss(order)}>{t('tisch.verwerfen')}</button>
					</div>
				{:else}
					<div class="lines">
						{#each order.lines as line (line.lineId)}
							<span>
								{line.qty}× {line.name}
								{#if line.note}<span class="note">{line.note}</span>{/if}
							</span>
						{/each}
					</div>
					<button class="cancel" onclick={() => confirmDismiss(order)}>{t('meine.stornieren')}</button>
				{/if}
			</div>
		{/each}
	</div>
{/if}

{#if ersatzFuer}
	<ErsatzSheet
		ersetzt={{ name: ersatzFuer.line.name, productId: ersatzFuer.line.productId }}
		busy={ersatzBusy}
		onPick={waehleErsatz}
		onClose={() => (ersatzFuer = null)}
	/>
{/if}

<section class="history">
	<div class="history-head-row">
		<h2 class="history-head">{t('meine.verlauf')}</h2>
		{#if historyTables.length > 0}
			<select class="table-filter" bind:value={tableFilter}>
				<option value="alle">{t('meine.alleTische')}</option>
				{#each historyTables as [id, label] (id)}
					<option value={id}>{tischName(label)}</option>
				{/each}
			</select>
		{/if}
	</div>
	{#if historyError}
		<p class="error">{historyError}</p>
	{/if}
	<TableOrderStatus
		orders={filteredHistory}
		onCancel={cancelOrderLine}
		onEdit={editOrderLine}
		showFilter={false}
		showTable={tableFilter === 'alle'}
		emptyMessage={t('meine.nochKeine')}
		mayChangePrice={catalog.eventSettings.priceOverrideEnabled}
	/>
</section>

</div>
</div>

<style>
	.topbar {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-4);
		/* Menü-Icon sitzt hier drin (AppMenuButton) -- ohne den Zuschlag
		   liefe es auf einem iPhone unter Kerbe/Dynamic Island (hands-on
		   gemeldet, 2026-08-25, Fix betrifft den ganzen App-Rand, nicht nur
		   unten). */
		padding-top: calc(var(--space-4) + var(--safe-top));
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
		flex: 1;
	}

	/* Gleiches Muster wie tables/[id]/+page.svelte's Zurück-Knopf. */
	.back {
		flex-shrink: 0;
		min-height: var(--tap-min);
		min-width: var(--tap-min);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius);
		border: 1px solid transparent;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		cursor: pointer;
	}

	/* Legende: dieselben Zeichen/Farben wie am Bottom-Nav-Knopf
	   ((bedienung)/+layout.svelte), hier mit Kurztext statt nur Symbol --
	   siehe Begründung im Skript. Eigene Zeile je Eintrag statt einer Zeile
	   mit Trennzeichen: Auf einem schmalen Gerät bricht eine lange Zeile
	   sonst mitten im Text um, eine Liste bricht sauber zwischen den
	   Einträgen. */
	.legende {
		list-style: none;
		margin: 0 0 var(--space-3);
		padding: 0 var(--space-4);
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.legende li {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.legende .badge,
	.legende .icon {
		flex-shrink: 0;
		border-radius: 999px;
		min-width: 1.5em;
		height: 1.5em;
		padding: 0 0.35em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.78rem;
		font-weight: 700;
		line-height: 1;
	}

	.legende .badge {
		background: var(--color-warn);
		color: white;
	}

	.legende .icon-crit {
		background: var(--color-crit-bg);
		color: var(--color-crit);
		border: 1px solid var(--color-crit);
	}

	.legende .icon-muted {
		background: var(--color-bg);
		color: var(--color-text-muted);
		border: 1px solid var(--color-border);
		font-weight: 600;
	}

	.history {
		padding: 0 var(--space-4) var(--space-4);
	}

	.history-head-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		margin: var(--space-4) 0 var(--space-2);
	}

	.history-head {
		margin: 0;
		font-size: 0.9rem;
		color: var(--color-text-muted);
	}

	.table-filter {
		min-height: 2.2em;
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-size: 0.85rem;
		color: var(--color-text);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.empty {
		padding: var(--space-4);
		color: var(--color-text-muted);
	}

	.empty.ok {
		color: var(--color-ok);
		font-weight: 600;
	}

	.empty.offline {
		color: var(--color-warn);
	}

	.list {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: 0 var(--space-4) var(--space-4);
	}

	.row {
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		padding: var(--space-3);
	}

	.row-main {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		margin-bottom: var(--space-2);
	}

	.table-label {
		font-weight: 700;
		flex: 1;
	}

	.wait {
		color: var(--color-text-muted);
		font-size: 0.9rem;
	}

	.lines {
		display: flex;
		flex-direction: column;
		font-size: 0.92rem;
		color: var(--color-text-muted);
		gap: 0.2em;
	}

	.note {
		font-size: 0.85rem;
		font-style: italic;
	}

	.line-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: var(--space-1) 0;
	}

	/* Deutlich, nicht dezent: hier hat jemand keine Ware bekommen, und
	   niemand außer dieser Zeile erinnert später daran. */
	/* Offene Tische mit Direktweg zum Abrechnen -- bewusst ZURÜCKHALTENDER
	   als der Rückerstattungs-Kasten darüber (kein Rot, kein role="alert"):
	   Ein offener Tisch ist der Normalfall einer Schicht, keine Warnung. Es
	   ist eine Abkürzung, kein Alarm. */
	.offene-tische {
		margin: var(--space-3) var(--space-4) 0;
	}

	.offene-tische h2 {
		margin: 0 0 var(--space-2);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.offene-tische ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.tisch-abrechnen {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: var(--tap-min);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-text);
		text-decoration: none;
	}

	.tisch-name {
		flex: 1;
		min-width: 0;
		font-weight: 600;
	}

	.tisch-betrag {
		flex-shrink: 0;
		font-variant-numeric: tabular-nums;
		font-weight: 700;
	}

	/* Sieht aus wie ein Knopf, ist aber Teil des Links -- die ganze Zeile ist
	   das Tap-Ziel (gleiche Überlegung wie bei der Tischliste: "die
	   tischauswahl soll dennoch auf der ganzen breite klickbar bleiben"). */
	.tisch-cta {
		flex-shrink: 0;
		padding: 0.35em 0.8em;
		border-radius: var(--radius-sm);
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-size: 0.85rem;
		font-weight: 700;
	}

	.refunds {
		margin: var(--space-3) var(--space-4) 0;
		padding: var(--space-3);
		border: 2px solid var(--color-crit);
		border-radius: var(--radius);
		background: var(--color-crit-bg);
	}

	.refunds h2 {
		margin: 0;
		font-size: 1rem;
		color: var(--color-crit);
	}

	.refund-hint {
		margin: var(--space-1) 0 var(--space-2);
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.refunds ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.refunds li {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.refund-line {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.9rem;
	}

	.refund-amount {
		flex-shrink: 0;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.refunds button {
		flex-shrink: 0;
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
	}

	.rework {
		margin: var(--space-2) 0 0;
		padding: var(--space-2) var(--space-3);
		border-left: 4px solid var(--color-crit);
		border-radius: var(--radius-sm);
		background: var(--color-crit-bg);
		color: var(--color-crit);
		font-size: 0.88rem;
		font-weight: 600;
	}

	.line-row.sold-out {
		border-left: 4px solid var(--color-crit);
		padding-left: var(--space-2);
	}

	.line-actions {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	/* Der empfohlene Weg -- deshalb als einziger gefüllt. */
	.ersatz {
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid transparent;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-size: 0.82rem;
		font-weight: 700;
		cursor: pointer;
	}

	.storno-line {
		border: none;
		background: none;
		padding: 0;
		color: var(--color-text-muted);
		font-size: 0.78rem;
		font-weight: 600;
		text-decoration: underline;
		cursor: pointer;
	}

	.ok-marker {
		flex-shrink: 0;
		font-size: 0.78rem;
		font-weight: 600;
		color: var(--color-ok);
		text-transform: uppercase;
		letter-spacing: 0.03em;
	}

	.ack {
		flex-shrink: 0;
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-crit);
		background: var(--color-crit-bg);
		color: var(--color-crit);
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
	}

	.cancel {
		margin-top: var(--space-2);
		border: none;
		background: none;
		color: var(--color-crit);
		font-weight: 600;
		cursor: pointer;
		padding: 0;
	}

	.retry-actions {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		margin-top: var(--space-2);
	}

	.discard {
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: none;
		color: var(--color-crit);
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
	}

	/* Startbildschirm-Modus: Kopf steht fest, gescrollt wird nur die Box
	   darunter -- Begründung und Abgrenzung zum Browser-Tab in
	   (bedienung)/+layout.svelte. Im Browser-Tab greift nichts davon, dort
	   bleibt es beim Dokument-Scroll mit sticky-Kopf. */
	:global(html[data-standalone]) .page-shell {
		display: flex;
		flex-direction: column;
		height: 100%;
	}

	:global(html[data-standalone]) .sticky-head {
		/* `relative` statt `sticky`: der Kopf liegt hier strukturell außerhalb
		   der scrollenden Box, muss also gar nicht mehr kleben. `z-index`
		   bleibt nötig, damit er über einem später im DOM stehenden
		   Overlay-Backdrop (`position: fixed`, ohne eigenes `z-index`)
		   klickbar bleibt -- ein unpositioniertes Element verliert diesen
		   Wettkampf immer (2026-08-29 genau so passiert: der Warenkorb-Knopf
		   war bei offenem Warenkorb nicht mehr antippbar). */
		position: relative;
		top: auto;
		flex-shrink: 0;
		z-index: 5;
	}

	/* .scroll-shadows (tokens.css) braucht den tatsaechlichen Hintergrund
	   hinter der Liste als Deckflaeche, nicht die Sheet-Oberflaeche, die der
	   Utility-Default annimmt -- Zeilen liegen hier direkt auf --color-bg,
	   nicht auf --color-surface (hands-on gewuenscht, 2026-08-29: "wenn man
	   in der scrollliste nicht ganz oben ist, eine kleine andeutung, dass es
	   weiter oben noch was gibt"). Wirkt nur, wo diese Box selbst scrollt
	   (Startbildschirm-Modus) -- im Browser-Tab scrollt das Dokument, die
	   Verlaeufe bleiben dann unbewegt oben liegen und zeigen nichts, ohne
	   etwas kaputtzumachen. */
	.scroll-region {
		--scroll-shadow-bg: var(--color-bg);
	}

	:global(html[data-standalone]) .scroll-region {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior-y: contain;
		/* KEINE Nav-Reserve nötig: die Leiste steht hier im Fluss (siehe
		   (bedienung)/+layout.svelte), diese Box endet also ohnehin exakt an
		   ihr. Nur etwas Luft, damit die letzte Zeile nicht anstößt. */
		padding-bottom: var(--space-4);
	}
</style>
