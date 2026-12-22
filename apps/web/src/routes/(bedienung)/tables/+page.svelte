<script lang="ts">
	import { betrag, t, tischName } from '$lib/i18n/index.svelte';
	import { goto } from '$app/navigation';
	import AppMenuButton from '$lib/components/AppMenuButton.svelte';
	import CategoryTabs from '$lib/components/CategoryTabs.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import NumericKeypad from '$lib/components/NumericKeypad.svelte';
	import RundgangAngebot from '$lib/components/RundgangAngebot.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { fetchTableOverview, POLL_INTERVAL_MS, type TableOverview } from '$lib/orderstate/api';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import { startPolling } from '$lib/poll';
	import { session } from '$lib/session.svelte';
	import { subscribeToEvents } from '$lib/sse';
	import { swipeTabs } from '$lib/swipeTabs';
	import { ABSCHLUSS_ANZEIGE_MS, nachAbschluss } from '$lib/nachAbschluss.svelte';
	import {
		offeneRueckerstattungen,
		offeneZubereitung,
		unbezahlteZeilen,
		waiterHistory
	} from '$lib/waiterHistory.svelte';

	let activeRoomId = $state('');

	/**
	 * Bestätigung nach dem Rücksprung von der Tischseite (siehe
	 * nachAbschluss.svelte.ts) -- einmal beim Öffnen gelesen, dann nach
	 * Ablauf von selbst weg.
	 */
	let abschluss = $state(nachAbschluss.aktuell());
	$effect(() => {
		if (!abschluss) return;
		const rest = Math.max(0, abschluss.at + ABSCHLUSS_ANZEIGE_MS - Date.now());
		const timer = setTimeout(() => {
			abschluss = null;
			nachAbschluss.verwerfen();
		}, rest);
		return () => clearTimeout(timer);
	});
	let quickJumpError = $state('');

	/**
	 * Dieselben vier tischübergreifenden Warnzähler wie am Status-Knopf in
	 * tables/[id]/+page.svelte (dort ausführlich begründet) -- früher am
	 * "Bestellungen"-Bottom-Nav-Knopf, jetzt hier am neuen Kopf-Knopf, denn
	 * von der Tischliste aus gibt es keinen geöffneten Tisch mit einem
	 * eigenen Status-Knopf.
	 */
	let waitingCount = $derived(outbox.orders.filter((o) => o.state !== 'bestaetigt').length);
	let unbezahltCount = $derived(
		catalog.eventSettings.sofortabrechnungEnabled ? unbezahlteZeilen(waiterHistory.orders) : 0
	);
	let rueckerstattungCount = $derived(
		offeneRueckerstattungen(waiterHistory.orders, waiterHistory.erledigteRueckerstattungen)
	);
	let inArbeitCount = $derived(offeneZubereitung(waiterHistory.orders));
	/**
	 * Die Marker stehen wieder einzeln, in einer EIGENEN zweiten Zeile im
	 * Knopf (hands-on gewünscht, 2026-09-11: "würdest du das meine
	 * bestellungen auch in eine zeile im button bekommen, zweite zeile dann
	 * für die symbole?") -- und zwar IMMER, nur ihre Farbe wechselt mit dem
	 * Zustand (direkt nachgeschoben: "die symbole sind ggfs immer da wechsel
	 * dann aber die farbe je nach zustand?"). Damit steht jedes Symbol immer
	 * an derselben Stelle und der Knopf springt nie zwischen ein- und
	 * zweizeilig.
	 *
	 * Zwischenzeitlich (e6271ee, 2026-09-06) waren sie zu einem einzigen
	 * Sammel-Punkt zusammengefasst, weil sie neben dem zweizeilig umbrochenen
	 * Text in der Breite wuchsen und über den Bildschirmrand liefen. In einer
	 * eigenen Zeile teilen sie sich die Breite nicht mehr mit dem Text: auch
	 * alle gleichzeitig aktiv sind sie schmaler als "Meine Bestellungen"
	 * darüber.
	 *
	 * Das €-Symbol nur bei eingeschalteter Sofortabrechnung: ohne sie kann es
	 * nie aufleuchten (`unbezahltCount` bleibt 0) und wäre bloß Rauschen. Der
	 * Schalter ist event-weit und ändert sich im Betrieb nicht -- die
	 * Anordnung bleibt also trotzdem stabil.
	 */
	let euroMarkerSichtbar = $derived(catalog.eventSettings.sofortabrechnungEnabled);

	/**
	 * Womit die Tischauswahl aufgeht -- Liste oder Zahlenfeld (Migration 0026,
	 * hands-on gewünscht 2026-08-13). Beides gab es schon, nur war die Liste
	 * immer der Normalfall: bei vielen durchnummerierten Zelttischen tippt man
	 * die Nummer aber schneller, als man sie in einer Liste findet.
	 *
	 * Persönliche Übersteuerung (Ebene 11, hands-on gewünscht 2026-09-01,
	 * `session.tableEntryMode` -- siehe PreferencesSheet.svelte) geht vor:
	 * `null` heißt "keine gesetzt", dann gilt weiter die event-weite Vorgabe.
	 *
	 * `catalog.eventSettings` steht beim ersten Rendern evtl. noch nicht (der
	 * Abruf läuft im Root-Layout), deshalb nachgezogen -- aber nur, solange
	 * niemand selbst umgeschaltet hat: eine nachlaufende Antwort darf einem
	 * nicht das gerade geöffnete Zahlenfeld wieder zuklappen.
	 */
	let quickJumpOpen = $state((session.tableEntryMode ?? catalog.eventSettings.tableEntryMode) === 'nummer');
	let selbstUmgeschaltet = $state(false);
	$effect(() => {
		const modus = session.tableEntryMode ?? catalog.eventSettings.tableEntryMode;
		if (!selbstUmgeschaltet) quickJumpOpen = modus === 'nummer';
	});

	// Auf-einen-Blick-Übersicht pro Tisch (Ebene 1): offener Betrag als Chip
	// (ein Tap springt direkt in den Zahldialog statt erst über Status
	// öffnen -> Bezahlen) und eine Positionszahl-Badge für
	// noch in Bearbeitung befindliche Bestellungen, damit die Bedienung nicht
	// jeden Tisch einzeln öffnen muss, um zu sehen, wo noch was los ist.
	let overview = $state<Record<string, TableOverview>>({});
	async function reloadOverview() {
		try {
			overview = await fetchTableOverview();
		} catch {
			// Verbindung kurz weg — bleibt einfach beim letzten bekannten Stand.
		}
	}
	$effect(() => startPolling(reloadOverview, POLL_INTERVAL_MS));
	$effect(() =>
		subscribeToEvents((event) => {
			if (event.type === 'orders') reloadOverview();
		})
	);

	// catalog.rooms ist beim ersten Render evtl. noch leer (Fetch läuft im
	// Root-Layout) — activeRoomId zieht nach, sobald Daten da sind.
	$effect(() => {
		if (!activeRoomId && catalog.rooms.length > 0) {
			activeRoomId = catalog.rooms[0].id;
		}
	});

	const roomTabs = $derived(catalog.rooms.map((r) => ({ id: r.id, label: r.label })));
	let activeRoom = $derived(catalog.rooms.find((r) => r.id === activeRoomId));

	// Tischnummern sind eventweit eindeutig (Ebene 1/11), daher reicht die Nummer
	// allein, um raumübergreifend direkt zum Tisch zu springen. Die Schnellsuche
	// vergleicht hier gegen die Tischnummer, nicht die (UUID-)Tisch-ID.
	function jumpToTable(number: string) {
		const match = catalog.rooms
			.flatMap((r) => r.tables)
			.find((t) => String(t.tableNumber) === number);
		if (match) {
			quickJumpError = '';
			goto(`/tables/${match.id}`);
		} else {
			quickJumpError = t('tische.nichtGefunden', { nummer: number });
		}
	}
</script>

<!-- Topbar + Umschalter + Raum-Tabs zusammen fest oben, nur die Liste
     darunter scrollt (hands-on gewünscht, 2026-08-29: "wäre es nicht besser
     wenn in der bestellansicht nur die bereiche gescrollt werden, die auch
     eine liste sind? [...] die naviagtionsleisten genauso fest machen wie
     die buttons unten am bildrand" -- am Beispiel Tischliste/Produkte).
     Zwei Wege, je nach Startart (siehe CSS unten): im Browser-Tab
     `position: sticky; top: 0` -- bleibt im Dokumentfluss und rastet oben
     ein; vom Startbildschirm eine echte Flex-Aufteilung mit eigener
     Scroll-Box. -->
<!-- Kopf und Liste getrennt, damit die Ansicht im Startbildschirm-Modus eine
     eigene Scroll-Box bekommt (siehe (bedienung)/+layout.svelte): Der graue
     Scroll-Indikator gehört dann genau der Liste, statt über den festen Kopf
     und hinter die Bedienleiste zu laufen (hands-on gemeldet, 2026-08-29:
     "die scrolleiste ist auch ausserhalb des bereichs in dem überhaupt
     gescrollt wird"). Im Browser-Tab bleibt `.sticky-head` sticky und das
     Dokument scrollt wie bisher. -->
<div class="page-shell">
<div class="sticky-head">
	<header class="topbar">
		<!-- Menü-Icon + Verbindungsnotch direkt in der Topbar statt fest
		     schwebend darüber (hands-on gewünscht, 2026-08-25: "bei der
		     bestellungsansicht soll das hamburgermenü/online anzeiger in die
		     topbar rein um platz zu sparen") -- der frühere Nachrichten-Knopf
		     entfällt, "Nachrichten" steht im selben Menü dahinter. -->
		<AppMenuButton />
		<h1>{t('tische.titel')}</h1>
		<!-- Ersetzt den früheren "Bestellungen"-Knopf im Bottom-Nav (das komplett
		     wegfiel, hands-on gewünscht 2026-09-02: "wäre es denkbar,
		     bestellungen mit dem status button zu kombinieren?") -- von der
		     Tischliste aus gibt es keinen geöffneten Tisch mit einem eigenen
		     Status-Knopf, deshalb hier ein eigener Kopf-Knopf. Dieselben vier
		     Warnzähler wie am Status-Knopf in tables/[id]/+page.svelte. -->
		<!-- "Meine" ergänzt statt nur "Bestellungen" (hands-on gemeldet,
		     2026-09-03: "der bestellungen button in der tischansicht
		     entspricht ja 'meinen bestellungen'. dies noch textuell im button
		     und im menü ergänzen, dass das klar ist") -- sonst liest sich das
		     wie ein tischübergreifender Überblick über ALLE Bestellungen,
		     dabei zeigt die Zielseite nur die eigene Schicht (siehe
		     my-orders/+page.svelte, dort dieselbe Ergänzung). -->
		<!-- Zwei Zeilen (hands-on gewünscht, 2026-09-11): oben Icon + Text,
		     unten die Marker -- immer alle, nur die Farbe zeigt den Zustand
		     (siehe `euroMarkerSichtbar` im Script). Reihenfolge fest:
		     Senden, €, Rückerstattung, Zubereitung. -->
		<button class="bestellungen-btn" onclick={() => goto('/my-orders')} aria-label={t('tische.meineBestellungen')}>
			<span class="zeile-titel">
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<rect x="5" y="4" width="14" height="17" rx="2" />
					<path d="M9 3h6a1 1 0 0 1 1 1v1H8V4a1 1 0 0 1 1-1Z" />
					<path d="M9 12l2 2 4-4" />
				</svg>
				<span>{t('tische.meineBestellungen')}</span>
			</span>
			<span class="status-icons">
				<!-- Früher nur eine nackte Zahl (erschien ja nur, wenn etwas
				     hing) -- als dauerhaftes Symbol braucht es eine eigene Form
				     für den Ruhezustand: Pfeil nach oben = "wird gesendet". Die
				     Anzahl kommt im aktiven Zustand dazu, weil hier (anders als
				     bei den drei anderen) die Menge selbst zählt: EINE hängende
				     Bestellung ist ein Wackler, fünf sind ein Netzproblem. -->
				<span
					class="icon"
					class:icon-warn={waitingCount > 0}
					title={waitingCount > 0
						? t('warnung.nichtAngekommen', { anzahl: waitingCount })
						: t('warnung.allesAngekommen')}
				>
					<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M12 19V5" />
						<path d="m5 12 7-7 7 7" />
					</svg>
					{#if waitingCount > 0}{waitingCount}{/if}
				</span>
				{#if euroMarkerSichtbar}
					<span
						class="icon"
						class:icon-crit={unbezahltCount > 0}
						title={unbezahltCount > 0
							? t('warnung.unbezahlt', { anzahl: unbezahltCount })
							: t('warnung.allesBezahlt')}
					>€</span>
				{/if}
				<span
					class="icon"
					class:icon-crit={rueckerstattungCount > 0}
					title={rueckerstattungCount > 0
						? t('warnung.rueckerstattungLang', { anzahl: rueckerstattungCount })
						: t('warnung.keineRueckerstattung')}
				>
					<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M9 15 3 9l6-6" />
						<path d="M3 9h12a5 5 0 0 1 0 10h-4" />
					</svg>
				</span>
				<span
					class="icon"
					class:icon-info={inArbeitCount > 0}
					title={inArbeitCount > 0
						? t('warnung.inZubereitung', { anzahl: inArbeitCount })
						: t('warnung.nichtsInZubereitung')}
				>
					<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<circle cx="12" cy="12" r="9" />
						<path d="M12 7v5l3.5 3.5" />
					</svg>
				</span>
			</span>
		</button>
	</header>

	<!-- Vollflächiger Umschalter statt des früheren schmalen "# Tischnummer"-
	     Knopfes in der Ecke (hands-on gewünscht, 2026-08-13: "bei der tischauswahl
	     soll vollflächig zwischen dem Zahlenfeld und der Scroll-Auswahl hin und
	     her gewechselt werden können"). Zwei gleich große Hälften über die ganze
	     Breite: mit einer Hand, im Gehen, ohne Zielen zu treffen.

	     Die beiden Wege schließen einander jetzt aus, statt übereinander zu
	     liegen -- auf einem Handy ist der Platz für beides zusammen zu knapp,
	     und wer die Nummer tippt, sucht nicht gleichzeitig in der Liste. -->
	<!-- Als großer Schalter mit gleitendem Kissen statt zweier separater
	     Flächen (hands-on gewünscht, 2026-08-29: "wäre es noch schön, wenn
	     Tischliste und das Zahlenfeld als großer umschalt slider angelegt
	     sind ... man kann ja immer nur eines haben") -- die Optik betont,
	     dass es EIN Zustand mit zwei Ausprägungen ist, nicht zwei
	     unabhängige Knöpfe. `role="tablist"`/`role="tab"` und die Klicks
	     bleiben unverändert, nur das `<span>` für das Kissen ist neu. -->
	<div class="modus" role="tablist" aria-label={t('tische.auswahlArt')}>
		<span class="modus-kissen" class:rechts={quickJumpOpen} aria-hidden="true"></span>
		<button
			role="tab"
			aria-selected={!quickJumpOpen}
			class:active={!quickJumpOpen}
			onclick={() => {
				selbstUmgeschaltet = true;
				quickJumpOpen = false;
			}}
		>
			{t('tische.liste')}
		</button>
		<button
			role="tab"
			aria-selected={quickJumpOpen}
			class:active={quickJumpOpen}
			onclick={() => {
				selbstUmgeschaltet = true;
				quickJumpOpen = true;
			}}
		>
			{t('tische.zahlenfeld')}
		</button>
	</div>

	{#if !quickJumpOpen}
		<CategoryTabs tabs={roomTabs} activeId={activeRoomId} onSelect={(id) => (activeRoomId = id)} />
	{/if}
</div>

{#if abschluss}
	<div class="abschluss" role="status" data-testid="abschluss-hinweis">
		<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M20 6 9 17l-5-5" />
		</svg>
		{abschluss.art === 'bezahlt'
			? t('tische.abschlussBezahlt', { tisch: tischName(abschluss.tischName) })
			: t('tische.abschlussGesendet', { tisch: tischName(abschluss.tischName) })}
	</div>
{/if}

<div class="scroll-region scroll-shadows">
<!-- Einmaliges Angebot "Zeig mir, wie eine Bestellung läuft" -- siehe
     RundgangAngebot.svelte. Im scrollenden Bereich, damit es keinen festen
     Platz im ohnehin knappen Kopf belegt. -->
<RundgangAngebot />
{#if quickJumpOpen}
	<!-- `data-rundgang`: Ziel des Rundgang-Schritts "Tisch wählen" (Migration
	     0051) in dieser Hälfte des Umschalters -- in der anderen trägt es die
	     erste Tischzeile, siehe unten. -->
	<div class="quick-jump" data-rundgang="tischliste">
		<NumericKeypad label={t('tische.tischnummer')} maxLength={3} onConfirm={jumpToTable} />
		{#if quickJumpError}
			<p class="error">{quickJumpError}</p>
		{/if}
	</div>
{:else}

<div
	class="list"
	use:swipeTabs={{ tabs: roomTabs, activeId: activeRoomId, onSelect: (id) => (activeRoomId = id) }}
>
	{#if !catalog.loaded && catalog.error}
		<!-- Kein endloses "Lädt…" mehr (am Handy gemeldet, 2026-08-13: "wenn die
		     app offline gestartet wird, dann sehe ich immer noch das lädt bei den
		     tischen"). Ein Ladezustand ohne Ende sagt nicht, was los ist, und
		     bietet nichts an. Die App versucht es im Hintergrund weiter; der
		     Knopf ist für den Fall, dass jemand nicht warten will. -->
		<p class="empty">{t('tische.sitzplanFehler', { fehler: catalog.error })}</p>
		<div class="ausweg">
			<button onclick={() => catalog.retryNow()}>{t('allgemein.erneutVersuchen')}</button>
		</div>
	{:else if !catalog.loaded}
		<!-- `inset`: `.list` hat selbst kein seitliches Padding, jede Zeile
		     bringt ihres mit (siehe `.table-row`/`.empty`) -- ohne den
		     Schalter klebte der Ladehinweis als einziges Element am Rand. -->
		<Loading inset />
	{:else if activeRoom}
		{#each activeRoom.tables as table, i (table.id)}
			{@const openTotal = overview[table.id]?.openTotal ?? 0}
			{@const activeCount = overview[table.id]?.activeCount ?? 0}
			<!-- Die GANZE Zeile ist der Knopf (am Handy gemeldet, 2026-08-13: "die
			     tischauswahl soll dennoch auf der ganzen breite klickbar bleiben").
			     Vorher lag rechts daneben ein eigener Bereich für die Anzeigen -- wer
			     dort tippte, tippte ins Leere, und genau dorthin zielt man, wenn man
			     auf den Betrag schaut.
			
			     Anzeigen ohne eigene Farbfläche und in fester Breite, damit sie über
			     alle Zeilen hinweg untereinander stehen ("in einer Flucht"):
			     `visibility: hidden` hält den Platz, auch wo nichts steht. -->
			<!-- Eigene Beschriftung statt des zusammengesetzten Zeilentexts: seit
			     die Anzeigen IM Knopf liegen, hieß er "Tisch 1 · Stammtisch 240 in
			     Arbeit" -- und darin steckt "tisch 2" als Textstück. Eine Suche
			     nach "Tisch 2" traf damit zwei Zeilen (in der Testsuite prompt
			     aufgeschlagen, 2026-08-13). Die Kommas trennen die Angaben auch
			     beim Vorlesen sauber. -->
			<!-- `data-rundgang` nur an der ERSTEN Zeile (Migration 0051): Der
			     Rundgang zeigt damit, wie eine Tischzeile aussieht und was
			     rechts darin steht, statt die ganze Liste auszuleuchten. Ein
			     Scheinwerfer über den halben Bildschirm erklärt nichts -- und
			     die Sprechblase läge dann zwangsläufig auf genau den Zeilen,
			     die anzutippen sie auffordert (beim ersten Durchlauf im
			     Browser prompt passiert). Angetippt werden darf trotzdem jede. -->
			<button
				class="table-row"
				data-rundgang={i === 0 ? 'tischliste' : undefined}
				aria-label={[
					tischName(table.displayName),
					activeCount > 0 ? t('tische.inArbeit', { anzahl: activeCount }) : null,
					openTotal > 0 ? t('tische.betragOffen') : null
				]
					.filter(Boolean)
					.join(', ')}
				onclick={() => goto(`/tables/${table.id}`)}
			>
				<span class="label">{tischName(table.displayName)}</span>
				<span class="in-arbeit" class:invisible={activeCount === 0}>
					{t('tische.inArbeit', { anzahl: activeCount })}
				</span>
				<!-- Nur ein Zeichen statt des Betrags (am Handy gewünscht,
				     2026-08-13): der ausgeschriebene Betrag brauchte so viel Breite,
				     dass der Tischname daneben abgeschnitten wurde -- und welcher
				     Tisch das ist, ist beim Durchgehen der Liste die wichtigere
				     Information. Dass ETWAS offen ist, reicht hier; wie viel, steht
				     im Tisch selbst. Der Betrag bleibt im Tooltip erreichbar. -->
				<span
					class="open-mark"
					class:invisible={openTotal <= 0}
					title={t('tische.nochOffen', { betrag: betrag(openTotal) })}
					aria-label={openTotal > 0 ? t('tische.nochOffen', { betrag: betrag(openTotal) }) : undefined}
				>€</span>
			</button>
		{/each}
	{/if}
</div>
{/if}
</div>
</div>

<style>
	/* Bestätigung nach dem Rücksprung (Feedback Weihnachtsfeier 2026-12-19):
	   unten fest, damit sie in Liste UND Zahlenfeld gleich sichtbar ist, ohne
	   den Inhalt zu verschieben. */
	.abschluss {
		position: fixed;
		left: var(--space-3);
		right: var(--space-3);
		bottom: calc(var(--space-3) + env(safe-area-inset-bottom, 0px));
		z-index: 30;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-3);
		border-radius: var(--radius);
		background: #1f7a3d;
		color: #fff;
		font-weight: 600;
		box-shadow: 0 4px 16px rgb(0 0 0 / 0.25);
		pointer-events: none;
	}

	.sticky-head {
		position: sticky;
		top: 0;
		z-index: 5;
		background: var(--color-bg);
	}

	.topbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		/* Rand wie in der Tisch-Ansicht (tables/[id]/+page.svelte, dort
		   2026-09-06 aus Platznot verkleinert) -- vorher 16px hier und 12px
		   dort, das Menü-Icon sprang beim Wechsel zwischen Tischliste und Tisch
		   also um 4px. Gleichzeitig der Platz, den "Tische" auf 320px-Geräten
		   neben dem jetzt einzeiligen "Meine Bestellungen" braucht (2026-09-11).
		   Abstand bewusst etwas größer als dort (8px statt 4px): hier stehen nur
		   drei Elemente, keine sechs. */
		gap: var(--space-2);
		padding: var(--space-3);
		/* Menü-Icon sitzt hier drin (AppMenuButton) -- ohne den Zuschlag
		   liefe es auf einem iPhone unter Kerbe/Dynamic Island (hands-on
		   gemeldet, 2026-08-25, Fix betrifft den ganzen App-Rand, nicht nur
		   unten). Wirkt hier dauerhaft: `.sticky-head` hält Topbar+Umschalter+
		   Raum-Tabs bei `top: 0`, sie stehen also nach jedem Zurückscrollen
		   wieder exakt an der Bildschirmkante (gleiches Muster wie in
		   tables/[id]/+page.svelte). */
		padding-top: calc(var(--space-3) + var(--safe-top));
	}

	/* Der Titel wird nie gekürzt (2026-11-17, HIG-Abgleich): Bei
	   persönlicher Schriftgröße "sehr groß" stand hier nur noch "Ti…".
	   Wird es zu eng, rutscht stattdessen "Meine Bestellungen" in eine
	   eigene Zeile darunter (`flex-wrap` an `.topbar`, `margin-left: auto`
	   am Knopf) -- bei normaler Schrift passt weiterhin alles in eine
	   Zeile, auch auf 320px. */
	h1 {
		flex: 1 0 auto;
		margin: 0;
		font-size: 1.4rem;
		white-space: nowrap;
	}

	/* Zwei Zeilen übereinander statt Icon/Text/Marker nebeneinander
	   (hands-on gewünscht, 2026-09-11: "meine bestellungen auch in eine zeile
	   im button ..., zweite zeile dann für die symbole"). Vorgeschichte: mit
	   "Meine" (2026-09-03) wurde der Text so lang, dass er den Tischnamen
	   daneben verdrängte -- ein `max-width` brach ihn deshalb zweizeilig um
	   ("Meine" / "Bestellungen"), und die Marker daneben liefen dann aus dem
	   Bild (2026-09-05) und schrumpften zu einem Sammel-Punkt. Jetzt bekommt
	   der Text seine Zeile ungebrochen und die Marker ihre eigene darunter --
	   beides passt in dieselbe Knopfhöhe (--tap-min), die er ohnehin hatte. */
	.bestellungen-btn {
		flex-shrink: 0;
		margin-left: auto;
		display: inline-flex;
		flex-direction: column;
		justify-content: center;
		align-items: flex-start;
		gap: 0.2rem;
		min-height: var(--tap-min);
		/* 6px statt --space-2 (8px) seitlich: auf 320px-Geräten fehlten
		   "Tische" daneben sonst genau 2px (nachgemessen: 64 statt 66px). */
		padding: var(--space-1) 0.375rem;
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		font-size: 0.8rem;
		line-height: 1.2;
		text-align: left;
		cursor: pointer;
	}

	.zeile-titel {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		white-space: nowrap;
	}

	/* Zweite Zeile: unter dem TEXT ausgerichtet statt unter dem Icon (Einzug
	   = Icon-Breite + Abstand) -- liest sich als Unterzeile zu "Meine
	   Bestellungen", nicht als eigene lose Reihe. */
	.status-icons {
		display: inline-flex;
		align-items: center;
		gap: 0.25em;
		padding-left: calc(18px + var(--space-1));
	}

	/* Grundzustand = AUS: blasser Umriss ohne Füllung. Die aktiven Zustände
	   unten unterscheiden sich davon nicht nur im Farbton, sondern auch durch
	   Füllung und volle Deckkraft -- "an" bleibt so auch ohne Farbsehen
	   erkennbar. */
	.status-icons .icon {
		border-radius: 999px;
		min-width: 1.4em;
		height: 1.4em;
		padding: 0 0.35em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.15em;
		font-size: 0.72rem;
		font-weight: 700;
		line-height: 1;
		background: transparent;
		color: var(--color-text-muted);
		border: 1px solid var(--color-border);
		opacity: 0.55;
	}

	/* Sendestau -- braucht Aufmerksamkeit, aber noch kein Geld im Spiel.
	   Zarter Grund + kräftige Schrift wie bei den beiden anderen aktiven
	   Stufen (vorher weiß auf vollem Orange -- im Dunkelmodus, wo --color-warn
	   hell ist, kaum zu lesen). */
	.status-icons .icon.icon-warn {
		background: var(--color-warn-bg);
		color: var(--color-warn);
		border-color: var(--color-warn);
		opacity: 1;
	}

	/* € (unbezahlt trotz Sofortabrechnung) und ↩ (offene Rückerstattung) --
	   beide bedeuten offenes Geld in die eine oder andere Richtung und
	   verlangen eine Handlung, deshalb die kräftige Warnfarbe. */
	.status-icons .icon.icon-crit {
		background: var(--color-crit-bg);
		color: var(--color-crit);
		border-color: var(--color-crit);
		opacity: 1;
	}

	/* Rein informativ (noch in Zubereitung), keine Handlung der Bedienung
	   nötig, siehe waiterHistory.svelte.ts. War vorher grau -- das ginge bei
	   dauerhaft sichtbaren Symbolen im blassen AUS-Zustand unter, deshalb
	   jetzt das zarte Akzent-Blau: klar "an", aber ruhiger als Orange/Rot. */
	.status-icons .icon.icon-info {
		background: var(--color-accent-soft);
		color: var(--color-accent);
		border-color: var(--color-accent);
		opacity: 1;
	}

	/* Zwei gleich große Hälften über die volle Breite -- kein Zielen nötig. */
	/* EINE Fläche (Track) statt zwei getrennter Knöpfe mit Lücke dazwischen --
	   das gleitende Kissen darin macht sichtbar, dass es ein Zustand mit zwei
	   Ausprägungen ist. `position: relative` als Bezugspunkt für das Kissen. */
	.modus {
		position: relative;
		display: grid;
		grid-template-columns: 1fr 1fr;
		margin: 0 var(--space-4) var(--space-3);
		padding: var(--space-1);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
	}

	/* Das gleitende Kissen selbst: exakt eine Hälfte breit (die feste
	   Innenpolster-Randbreite `--space-1` links/rechts abgezogen), gleitet per
	   `translateX(100%)` -- prozentual zu SEINER EIGENEN Breite, deshalb ohne
	   JS-Breitenmessung exakt auf der zweiten Hälfte. */
	.modus-kissen {
		position: absolute;
		top: var(--space-1);
		bottom: var(--space-1);
		left: var(--space-1);
		width: calc(50% - var(--space-1));
		border-radius: calc(var(--radius) - 2px);
		background: var(--color-accent);
		transition: transform 0.2s ease;
	}

	.modus-kissen.rechts {
		transform: translateX(100%);
	}

	.modus button {
		position: relative;
		/* Über dem Kissen sichtbar (z-index), damit die Beschriftung beim
		   Gleiten nicht verdeckt wird. */
		z-index: 1;
		min-height: 3rem;
		border: none;
		border-radius: calc(var(--radius) - 2px);
		background: transparent;
		color: var(--color-text-muted);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
		/* Läuft synchron zum Kissen mit: sobald die Fläche darunter die
		   Textfarbe erreicht, ist der Umschlag fertig, nicht vorher/nachher. */
		transition: color 0.2s ease;
	}

	.modus button.active {
		color: var(--color-accent-contrast);
	}

	.quick-jump {
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: var(--space-4);
		gap: var(--space-2);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	/* min-height, damit die Wischgeste (`use:swipeTabs`) im ganzen Bereich
	   unterhalb der Reiter funktioniert, nicht nur dort, wo tatsächlich Text
	   steht (hands-on gemeldet, 2026-08-06, zum wiederholten Mal) -- ohne das
	   zieht sich `.list` nur so hoch wie die tatsächlichen Zeilen (bei wenigen
	   Tischen deutlich weniger als der Bildschirm), ein Touch-Start außerhalb
	   dieser Box löst den `touchstart`-Listener gar nicht erst aus. */
	.list {
		border-top: 1px solid var(--color-border);
		min-height: 60vh;
		/* Nur senkrechtes Wischen ist eine native Browser-Geste (hands-on
		   gemeldet, 2026-09-01: "wenn ich stark links rechts swipe, dann
		   wechselt teilweise die seite") -- waagerecht bleibt exklusiv
		   `swipeTabs.ts`, das ruft nie preventDefault auf und lässt die
		   Browser-eigene Zurück/Vor-Geste bei einem starken Wisch sonst
		   parallel mitlaufen. Reines Scrollen (senkrecht) bleibt unberührt.
		   Ergänzt `overscroll-behavior-x: none` in tokens.css, das für
		   dieselbe Geste den Rest der App abdeckt. */
		touch-action: pan-y;
	}

	/* Bewusst kein ListRow: zwei unabhängige Tap-Ziele (Tisch öffnen,
	   Bezahlen-Chip) nebeneinander lassen sich nicht als verschachtelte
	   Buttons bauen (ungültiges HTML), deshalb zwei Geschwister-Buttons statt
	   ListRows eigenem, die ganze Zeile umschließendem Button. */
	.table-row {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		width: 100%;
		min-height: var(--tap-min);
		padding: var(--space-3) var(--space-4);
		border: none;
		border-bottom: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: 1.05rem;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
	}

	.table-row:active {
		background: var(--color-bg);
	}

	.label {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Feste Breiten: dadurch stehen die Werte über alle Zeilen hinweg
	   untereinander, statt je nach Inhalt zu wandern. Ohne eigene Farbfläche --
	   die Zeile trennt sich schon durch ihre Linie vom Rest. */
	.in-arbeit {
		flex-shrink: 0;
		width: 6rem;
		text-align: right;
		font-size: 0.82rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	/* Warnzeichen statt Zahl: schmal, damit der Tischname die Breite bekommt,
	   die er braucht. Kräftige Farbe, weil es eine offene Sache anzeigt. */
	.open-mark {
		flex-shrink: 0;
		width: 1.8rem;
		height: 1.8rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		background: var(--color-warn-bg);
		color: var(--color-warn);
		font-size: 0.95rem;
		font-weight: 700;
	}

	/* Reserviert weiterhin den Platz (Layout bleibt stabil), aber unsichtbar
	   und nicht antippbar -- statt das Element ganz wegzulassen. */
	.invisible {
		visibility: hidden;
	}

	.ausweg {
		padding: 0 var(--space-4) var(--space-4);
	}

	.ausweg button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.empty {
		padding: var(--space-4);
		color: var(--color-text-muted);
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
