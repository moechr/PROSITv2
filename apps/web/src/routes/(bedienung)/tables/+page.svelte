<script lang="ts">
	import { goto } from '$app/navigation';
	import AppMenuButton from '$lib/components/AppMenuButton.svelte';
	import CategoryTabs from '$lib/components/CategoryTabs.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import NumericKeypad from '$lib/components/NumericKeypad.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { fetchTableOverview, POLL_INTERVAL_MS, type TableOverview } from '$lib/orderstate/api';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import { startPolling } from '$lib/poll';
	import { session } from '$lib/session.svelte';
	import { subscribeToEvents } from '$lib/sse';
	import { swipeTabs } from '$lib/swipeTabs';
	import {
		offeneRueckerstattungen,
		offeneZubereitung,
		unbezahlteZeilen,
		waiterHistory
	} from '$lib/waiterHistory.svelte';

	let activeRoomId = $state('');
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
	 * Ein einzelner Punkt statt vier einzelner Marker -- exakt dieselbe
	 * Korrektur wie am Status-Knopf in tables/[id]/+page.svelte (dort
	 * ausführlich begründet: "die vier kamen zusammen breiter als der Knopf").
	 * Hier zunächst NICHT nötig gewesen ("der Knopf steht allein in einer
	 * sonst leeren Kopfzeile, kein Breiten-Engpass wie dort"), bis der
	 * Knopftext um "Meine" wuchs und dafür ein `max-width` bekam (hands-on
	 * gemeldet, 2026-09-05, per Test: "wenn die symbole dazu kommen, laufen
	 * die aus dem Bildbereich hinaus" -- bei zwei gleichzeitigen Markern real
	 * nachgemessen: die Reihe lief ca. 13px über den Bildschirmrand hinaus). */
	let warnFarbe = $derived(
		unbezahltCount > 0 || rueckerstattungCount > 0
			? 'icon-crit'
			: waitingCount > 0
				? 'icon-warn'
				: inArbeitCount > 0
					? 'icon-muted'
					: null
	);
	let warnText = $derived(
		[
			waitingCount > 0 ? `${waitingCount} noch nicht beim Server angekommen oder braucht eine Entscheidung` : null,
			unbezahltCount > 0 ? `${unbezahltCount} unbezahlte Position${unbezahltCount === 1 ? '' : 'en'} trotz Sofortabrechnung` : null,
			rueckerstattungCount > 0
				? `${rueckerstattungCount} offene Rückerstattung${rueckerstattungCount === 1 ? '' : 'en'}`
				: null,
			inArbeitCount > 0 ? `${inArbeitCount} Position${inArbeitCount === 1 ? '' : 'en'} noch in Zubereitung` : null
		]
			.filter(Boolean)
			.join(' · ')
	);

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
			quickJumpError = `Tisch ${number} nicht gefunden`;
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
		<h1>Tische</h1>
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
		<button class="bestellungen-btn" onclick={() => goto('/my-orders')} aria-label="Meine Bestellungen">
			<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<rect x="5" y="4" width="14" height="17" rx="2" />
				<path d="M9 3h6a1 1 0 0 1 1 1v1H8V4a1 1 0 0 1 1-1Z" />
				<path d="M9 12l2 2 4-4" />
			</svg>
			<span>Meine Bestellungen</span>
			{#if warnFarbe}
				<span class="status-dot {warnFarbe}" title={warnText} aria-hidden="true"></span>
			{/if}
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
	<div class="modus" role="tablist" aria-label="Art der Tischauswahl">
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
			Tischliste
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
			# Zahlenfeld
		</button>
	</div>

	{#if !quickJumpOpen}
		<CategoryTabs tabs={roomTabs} activeId={activeRoomId} onSelect={(id) => (activeRoomId = id)} />
	{/if}
</div>

<div class="scroll-region scroll-shadows">
{#if quickJumpOpen}
	<div class="quick-jump">
		<NumericKeypad label="Tischnummer" maxLength={3} onConfirm={jumpToTable} />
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
		<p class="empty">Der Sitzplan konnte nicht geladen werden — {catalog.error}</p>
		<div class="ausweg">
			<button onclick={() => catalog.retryNow()}>Erneut versuchen</button>
		</div>
	{:else if !catalog.loaded}
		<!-- `inset`: `.list` hat selbst kein seitliches Padding, jede Zeile
		     bringt ihres mit (siehe `.table-row`/`.empty`) -- ohne den
		     Schalter klebte der Ladehinweis als einziges Element am Rand. -->
		<Loading inset />
	{:else if activeRoom}
		{#each activeRoom.tables as table (table.id)}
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
			<button
				class="table-row"
				aria-label={[
					table.displayName,
					activeCount > 0 ? `${activeCount} in Arbeit` : null,
					openTotal > 0 ? 'Betrag offen' : null
				]
					.filter(Boolean)
					.join(', ')}
				onclick={() => goto(`/tables/${table.id}`)}
			>
				<span class="label">{table.displayName}</span>
				<span class="in-arbeit" class:invisible={activeCount === 0}>
					{activeCount} in Arbeit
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
					title="Noch offen: {openTotal.toFixed(2)} €"
					aria-label={openTotal > 0 ? `Noch offen: ${openTotal.toFixed(2)} €` : undefined}
				>€</span>
			</button>
		{/each}
	{/if}
</div>
{/if}
</div>
</div>

<style>
	.sticky-head {
		position: sticky;
		top: 0;
		z-index: 5;
		background: var(--color-bg);
	}

	.topbar {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-4);
		/* Menü-Icon sitzt hier drin (AppMenuButton) -- ohne den Zuschlag
		   liefe es auf einem iPhone unter Kerbe/Dynamic Island (hands-on
		   gemeldet, 2026-08-25, Fix betrifft den ganzen App-Rand, nicht nur
		   unten). Wirkt hier dauerhaft: `.sticky-head` hält Topbar+Umschalter+
		   Raum-Tabs bei `top: 0`, sie stehen also nach jedem Zurückscrollen
		   wieder exakt an der Bildschirmkante (gleiches Muster wie in
		   tables/[id]/+page.svelte). */
		padding-top: calc(var(--space-4) + var(--safe-top));
	}

	h1 {
		flex: 1;
		min-width: 0;
		margin: 0;
		font-size: 1.4rem;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	/* "Meine" ergänzt (hands-on gemeldet, 2026-09-03: "der bestellungen
	   button ... entspricht ja 'meinen bestellungen' ... im button ...
	   ergänzen") -- der längere Text hätte sonst den Tischnamen daneben
	   verdrängt (h1 hat schon eine Ellipsis-Notbremse, aber "Tische" lief auf
	   einem iPhone SE bereits auf "Ti…" zusammen, real per Screenshot
	   gefunden). Text bricht deshalb jetzt in zwei Zeilen ("Meine" /
	   "Bestellungen") statt in der Breite zu wachsen, `max-width` erzwingt
	   den Umbruch zuverlässig statt auf zufälliges Wrapping zu hoffen. */
	.bestellungen-btn {
		position: relative;
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-height: var(--tap-min);
		max-width: 8rem;
		padding: 0 var(--space-2);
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

	.bestellungen-btn span {
		white-space: normal;
	}

	/* Ein einzelner Punkt statt vier Marker -- exakt dasselbe Muster wie am
	   Status-Knopf in tables/[id]/+page.svelte (`.status-dot`, dort
	   ausführlich begründet). Ursprünglich war hier eine breitere Reihe
	   einzelner Icons ("kein Breiten-Engpass, der Knopf steht allein in
	   einer sonst leeren Kopfzeile") -- das stimmte, bis der Knopftext um
	   "Meine" wuchs und dafür ein `max-width` bekam (hands-on gemeldet,
	   2026-09-05, real nachgemessen: zwei gleichzeitige Marker liefen dann
	   über den Bildschirmrand hinaus). Oben rechts am Knopf, da hier -- anders
	   als beim Status-Knopf -- keine andere Ecke schon belegt ist. */
	.status-dot {
		position: absolute;
		top: -0.3em;
		right: -0.3em;
		width: 0.85em;
		height: 0.85em;
		border-radius: 999px;
		box-shadow: 0 0 0 1px var(--color-surface);
	}

	.status-dot.icon-warn {
		background: var(--color-warn);
	}

	/* Geld in die eine oder andere Richtung (unbezahlt trotz Sofortabrechnung
	   bzw. offene Rückerstattung) -- die kräftigste Farbe, höchste Priorität
	   (siehe warnFarbe im Script). */
	.status-dot.icon-crit {
		background: var(--color-crit);
	}

	/* Rein informativ (noch in Zubereitung) -- bewusst zurückhaltend, keine
	   Handlung der Bedienung nötig, siehe waiterHistory.svelte.ts. */
	.status-dot.icon-muted {
		background: var(--color-text-muted);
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
