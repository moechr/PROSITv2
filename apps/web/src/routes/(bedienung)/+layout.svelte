<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/stores';
	import SoldOutAlert from '$lib/components/SoldOutAlert.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import {
		offeneRueckerstattungen,
		offeneZubereitung,
		unbezahlteZeilen,
		waiterHistory
	} from '$lib/waiterHistory.svelte';
	import { initWakeLock } from '$lib/wakeLock';

	let { children } = $props();

	// connectionStatus.init() läuft inzwischen im Root-Layout (Ebene 1: auch
	// die Login-Ansicht braucht den Banner), hier nur noch das, was
	// tatsächlich Bedienung-spezifisch ist.
	onMount(() => {
		outbox.init();
		waiterHistory.init();

		/**
		 * Markiert, dass GERADE die Bedienung offen ist -- nur dann darf das
		 * Dokument festgesetzt werden (siehe `.bedienung-fest` im CSS unten).
		 *
		 * Warum eine Klasse und nicht einfach `:global(html[data-standalone])`
		 * allein: Component-CSS wird gebündelt ausgeliefert und bleibt nach dem
		 * Wegnavigieren geladen. Eine Regel, die `body` festsetzt, würde sonst
		 * in der Verwaltung weiterwirken -- und die muss scrollen. Die Klasse
		 * verschwindet beim Verlassen der Route und macht die Regel damit
		 * zuverlässig wirkungslos.
		 */
		document.documentElement.classList.add('bedienung-fest');

		const wakeLockAufraeumen = initWakeLock();
		return () => {
			document.documentElement.classList.remove('bedienung-fest');
			wakeLockAufraeumen();
		};
	});

	let waitingCount = $derived(outbox.orders.filter((o) => o.state !== 'bestaetigt').length);

	/**
	 * Status-Icons am "Meine Bestellungen"-Button (hands-on gewünscht,
	 * 2026-08-26: "icons ergänzen die dem bediener zeigen sollen, wenn er
	 * noch was zu tun hat" -- und im selben Zuge: "wenn eine rückerstattung
	 * offen ist, soll auch gewarnt werden und auch wenn noch was nicht
	 * bezahlt ist und die sofortabrechnung aktiv ist"). Der Button soll schon
	 * VOR dem Öffnen zeigen, wenn dort etwas ansteht, statt dass die
	 * Bedienung jedes Mal nachsehen muss. `waitingCount` oben (Outbox: noch
	 * nicht/dauerhaft nicht gesendet) bleibt der bestehende, dringendste
	 * Fall -- diese vier ergänzen den serverseitigen Verlauf um das, was NACH
	 * dem Senden noch passieren kann. Details/Warum je Funktion siehe
	 * waiterHistory.svelte.ts.
	 */
	let unbezahltCount = $derived(
		catalog.eventSettings.sofortabrechnungEnabled ? unbezahlteZeilen(waiterHistory.orders) : 0
	);
	let rueckerstattungCount = $derived(
		offeneRueckerstattungen(waiterHistory.orders, waiterHistory.erledigteRueckerstattungen)
	);
	let inArbeitCount = $derived(offeneZubereitung(waiterHistory.orders));
	// "Kürzlich storniert" (×) ist hier bewusst NICHT mehr dabei (hands-on
	// gemeldet, 2026-08-27: "das kürzlich storniert x ist übertrieben und
	// versteht der laie so nicht"). Es war das einzige Zeichen ohne
	// Handlungsauftrag -- ein abstraktes × erklärt sich nicht von selbst, und
	// eine Stornierung ist bereits erledigt, wenn sie hier auftaucht. Genau
	// dafür ist dieser Knopf aber da: zeigen, was noch ZU TUN ist. Die offene
	// Rückerstattung (↩) deckt den einen Storno-Fall ab, bei dem wirklich
	// etwas zu tun ist -- nämlich Geld zurückzugeben.
	let irgendeinIcon = $derived(
		waitingCount > 0 || unbezahltCount > 0 || rueckerstattungCount > 0 || inArbeitCount > 0
	);

	/**
	 * Messanzeige für Layout-Fragen, die sich nur auf dem echten Gerät zeigen
	 * (`/tables?messen=1`). Reines Diagnosewerkzeug, im Normalbetrieb nicht
	 * vorhanden -- angelegt, nachdem mehrere Anläufe am iPhone-Layout blind
	 * geraten waren, weil Playwright weder Browser-Leisten noch
	 * Standalone-Modus nachstellt. Ein Screenshot davon ersetzt eine ganze
	 * Runde Rätselraten.
	 */
	let messen = $derived($page.url.searchParams.get('messen') === '1');
	let messwerte = $state('');
	$effect(() => {
		if (!messen) return;
		const lesen = () => {
			const stil = getComputedStyle(document.documentElement);
			const shell = document.querySelector('.shell')?.getBoundingClientRect();
			const nav = document.querySelector('.bottom-nav')?.getBoundingClientRect();
			const sicher = (seite: string) =>
				stil.getPropertyValue(`--safe-${seite}`).trim() || '?';
			messwerte = [
				`standalone=${document.documentElement.hasAttribute('data-standalone')}`,
				`innerH=${window.innerHeight} screenH=${window.screen.height}`,
				`visualH=${Math.round(window.visualViewport?.height ?? -1)}`,
				`bodyH=${Math.round(document.body.getBoundingClientRect().height)} pos=${getComputedStyle(document.body).position}`,
				`shellH=${shell ? Math.round(shell.height) : '?'} top=${shell ? Math.round(shell.top) : '?'}`,
				`navTop=${nav ? Math.round(nav.top) : '?'} navBot=${nav ? Math.round(nav.bottom) : '?'} navH=${nav ? Math.round(nav.height) : '?'}`,
				`safeTop=${sicher('top')} safeBottom=${sicher('bottom')}`
			].join('\n');
		};
		lesen();
		window.addEventListener('resize', lesen);
		return () => window.removeEventListener('resize', lesen);
	});
</script>

<div class="shell">
	{#if messen}
		<pre class="messwerte">{messwerte}</pre>
	{/if}
	<div class="content">
		{@render children()}
	</div>
	<nav class="bottom-nav">
		<a href="/tables" class:active={$page.url.pathname.startsWith('/tables')}><span class="label">Tische</span></a>
		<a href="/my-orders" class:active={$page.url.pathname === '/my-orders'}>
			<!-- Gekürzt von "Meine Bestellungen" (hands-on gewünscht, 2026-08-29:
			     "aus meine Bestellungen einfach nur Bestellungen machen, damit
			     der Button schmal werden kann ich möchte die displayfläche nicht
			     vergeuden") -- der Knopf ist ja bereits als "meine" erkennbar:
			     angemeldet ist immer nur eine Person, die Seite zeigt ohnehin nur
			     ihre eigenen Bestellungen. -->
			<span class="label">Bestellungen</span>
			{#if irgendeinIcon}
				<!-- Direkt rechts neben dem Namen (hands-on gewünscht, 2026-08-29),
				     siehe `flex-direction` bei `.bottom-nav a` für die Begründung,
				     warum das die frühere zweizeilige Anordnung ablöst. Nur
				     gerendert, wenn wirklich etwas ansteht -- ohne offene Punkte
				     steht dort nur die Beschriftung, keine leere Fläche aus reiner
				     Vorsicht. -->
				<span class="status-icons">
					{#if waitingCount > 0}
						<span class="badge" title="Noch nicht beim Server angekommen oder braucht eine Entscheidung">{waitingCount}</span>
					{/if}
					{#if unbezahltCount > 0}
						<span
							class="icon icon-crit"
							title="{unbezahltCount} unbezahlte Position{unbezahltCount === 1 ? '' : 'en'} trotz Sofortabrechnung"
						>€</span>
					{/if}
					{#if rueckerstattungCount > 0}
						<!-- Rückgabe-Pfeil als eigenes SVG statt des ↩-Zeichens (hands-on
						     gemeldet, 2026-08-29: "der Storno pfeil icon ist am handy noch
						     furchtbar hässlich") -- Unicode-Pfeile hängen vom Gerätefont
						     ab und sehen je nach Plattform grob oder verzerrt aus. Gleicher
						     Grund und gleiche Technik wie beim Uhr-Icon unten: rendert
						     überall exakt gleich, erbt `currentColor`. Bedeutet weiterhin
						     "zurückgeben" statt erneut € -- sonst nicht von "unbezahlt" zu
						     unterscheiden, obwohl es das Gegenteil bedeutet: hier schuldet
						     der Verein dem Gast Geld, nicht umgekehrt. Bewusst ebenfalls
						     "kritisch" eingefärbt (bleibt stehen, bis in Meine Bestellungen
						     abgehakt -- echtes Geld, keine Kleinigkeit). -->
						<span
							class="icon icon-crit"
							title="{rueckerstattungCount} offene Rückerstattung{rueckerstattungCount === 1 ? '' : 'en'} -- bereits bezahlt, aber storniert"
						>
							<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
								<path d="M9 15 3 9l6-6" />
								<path d="M3 9h12a5 5 0 0 1 0 10h-4" />
							</svg>
						</span>
					{/if}
					{#if inArbeitCount > 0}
						<!-- Uhr als eigenes SVG statt Text/Emoji (hands-on gemeldet,
						     2026-08-26: "ich möchte symbolisch alle aktionen sehen die
						     anstehen" -- "…" allein sagte nichts über die Bedeutung aus).
						     SVG statt Emoji-Zeichen: rendert überall exakt gleich groß/
						     einfarbig (erbt `currentColor`), keine
						     Font-/Emoji-Darstellungsunterschiede je Plattform -- gleiche
						     Technik wie die übrigen Icons dieser App (AppMenuButton.svelte
						     u. a.). Die Zahl bleibt im `title` erhalten. -->
						<span class="icon icon-muted" title="{inArbeitCount} Position{inArbeitCount === 1 ? '' : 'en'} noch in Zubereitung">
							<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
								<circle cx="12" cy="12" r="9" />
								<path d="M12 7v5l3.5 3.5" />
							</svg>
						</span>
					{/if}
				</span>
			{/if}
		</a>
	</nav>
</div>

<SoldOutAlert />

<style>
	/* Nur mit `?messen=1` im Bild -- siehe `messwerte` im Skript oben. */
	.messwerte {
		position: fixed;
		top: 0;
		left: 0;
		z-index: 99;
		margin: 0;
		padding: 4px 6px;
		background: rgb(0 0 0 / 80%);
		color: #0f0;
		font-family: monospace;
		font-size: 11px;
		line-height: 1.35;
		white-space: pre;
		pointer-events: none;
	}

	.shell {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
		/* EINE Zahl an EINER Stelle statt zweimal getrennt gepflegt (echter Bug,
		   hands-on gemeldet 2026-08-26: "die beiden button unten doch wieder
		   weiter runter beim iphone" -- `.content`s Reserve unten rechnete noch
		   mit der alten, kürzeren `--tap-min`-Höhe, während die Nav-Leiste
		   durch die neue Status-Icons-Zeile schon höher war. Jetzt reserviert
		   `.content` genau so viel, wie `.bottom-nav a` tatsächlich hoch ist --
		   War 76px -- großzügig für zwei Zeilen "Meine Bestellungen" PLUS die
		   Icon-Zeile darunter bemessen, per Playwright am schmalsten Fall
		   (390px, alle fünf Marker gleichzeitig) nachgemessen. Seit der
		   Kürzung auf "Bestellungen" (2026-08-29) bricht der Name nicht mehr
		   um, der zweizeilige Fall existiert also gar nicht mehr. Deshalb auf
		   `--tap-min` zurück (hands-on gewünscht, 2026-08-29: "die beiden
		   unteren buttons bitte noch flacher machen") -- derselbe
		   Mindest-Tippbereich wie jeder andere Knopf der App; `min-height`
		   lässt die Icon-Zeile trotzdem darüber hinauswachsen, wenn sie da ist. */
		--nav-content-height: var(--tap-min);
		/*
		 * Wie viel Platz die fixe Bottom-Nav tatsächlich auf dem Bildschirm
		 * belegt (Inhalt + eigenes Innenpolster oben/unten + --safe-bottom) --
		 * zum Andocken für Sheets, die ÜBER der Nav sitzen sollen statt sie zu
		 * verdecken (LineEditor/ServerLineEditor, der Warenkorb hier in
		 * tables/[id]). Eigener Name statt direkt `--nav-content-height`
		 * dort verwendet, weil diese drei Stellen in einer eigenen
		 * component-scoped <style> stehen und die Variable über die normale
		 * CSS-Vererbung erreichen -- ein Fallback im jeweiligen var(...) hält
		 * sie trotzdem in Kontexten OHNE Bottom-Nav funktionsfähig (LineEditor
		 * läuft auch in der Kasse, die bewusst keine hat, s. dortiges
		 * +layout.svelte).
		 *
		 * Realer Bug (hands-on gemeldet, 2026-08-29, Screenshot): "Bestellung
		 * senden"-Leiste im Warenkorb verschwand unter der Bottom-Nav. Ursache:
		 * alle drei Stellen rechneten noch mit der alten, kürzeren
		 * `--tap-min` (56px) als Nav-Höhe -- ein Wert, der beim Umbau der Nav
		 * auf `--nav-content-height` (s.o.) nicht mitgezogen wurde, exakt
		 * dieselbe Klasse Bug wie der bei `.content` oben, nur an einer
		 * zweiten, unabhängig gepflegten Stelle.
		 */
		/*
		 * Unteres Innenpolster der Leiste, als eigene Variable, weil es an DREI
		 * Stellen zusammenpassen muss (Leiste selbst, `.content`-Reserve,
		 * `--bottom-nav-total-height` unten) und im Browser-Tab einen anderen
		 * Wert braucht als vom Startbildschirm aus -- siehe die
		 * `@media (display-mode: browser)`-Regel weiter unten. Genau diese
		 * "eine Zahl, drei Stellen"-Konstellation ist in dieser Datei schon
		 * zweimal als echter Fehler aufgeschlagen (2026-08-26 und 2026-08-29),
		 * beide Male weil eine der Stellen nicht mitgezogen wurde.
		 */
		--nav-pad-bottom: var(--safe-bottom);
		--bottom-nav-total-height: calc(var(--nav-content-height) + var(--space-2) + var(--nav-pad-bottom));
	}

	.content {
		flex: 1;
		/* Muss um denselben Betrag wachsen, um den die Leiste unten durch
		   --safe-bottom höher wird -- sonst verschwindet der letzte Inhalt
		   genau in dem neu entstandenen Zwischenraum. Seit die Knöpfe eigene
		   Rahmen bekamen (2026-08-29), trägt die Leiste zusätzlich ihr eigenes
		   Innenpolster oben UND unten mit (siehe `--bottom-nav-total-height`,
		   das genau das zusammenrechnet) -- sonst verschwindet der letzte
		   Inhalt wieder ein Stück hinter der Leiste. `--space-4` obendrauf als
		   Luft, damit die letzte Zeile nicht bündig an der Leiste klebt. */
		padding-bottom: calc(var(--bottom-nav-total-height) + var(--space-4));
	}

	.bottom-nav {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		display: flex;
		/* Als kompakte, mittig sitzende Gruppe statt randlos über die volle
		   Breite gestreckt (hands-on gemeldet, 2026-08-29: "die beiden buttons
		   unten [sollen] keine variable breite mehr [haben]" -- vorher zwang
		   `flex:1` beide auf exakt 50%, unabhängig vom Text). Jeder Knopf ist
		   jetzt so breit wie sein eigener Inhalt braucht (siehe `.bottom-nav
		   a` unten), "Tische" also spürbar schmaler als "Meine
		   Bestellungen" -- `justify-content: center` hält die Gruppe trotzdem
		   mittig statt links hängend. */
		justify-content: center;
		/* Lücke zwischen den beiden Knöpfen statt eines Trennstrichs durch eine
		   durchgehende Leiste (hands-on gemeldet, 2026-08-29: "die beiden
		   buttons sollen als solche auch besser optisch getrennt sein") --
		   jeder Knopf bekommt unten seinen eigenen Rahmen/Hintergrund, das
		   allein reicht als Trennung noch nicht, solange sie aneinanderkleben. */
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		border-top: 1px solid var(--color-border);
		/* Unten nur noch die Aussparung selbst (Home-Indicator-Streifen), ohne
		   das frühere zusätzliche `--space-2`-Polster (hands-on gewünscht,
		   2026-08-29: "gerne doch wieder ohne abstand unten ran. wenn diese
		   schmal sind, dann ist es beim display mit der abrundung kein problem
		   mehr") -- die flachere `--nav-content-height` (s. o.) macht den
		   Puffer entbehrlich. `--safe-bottom` bleibt Pflicht: nur DAS verhindert
		   die Beschriftung unter dem Home-Indicator-Streifen (hands-on gemeldet,
		   2026-08-25: "unten wird manchmal text beschnitten"); auf Geräten ohne
		   Aussparung ist der Wert 0, dort sitzt die Leiste dann wirklich randlos. */
		padding-bottom: var(--nav-pad-bottom);
	}

	/*
	 * NUR im normalen Browser-Tab (nicht vom Startbildschirm gestartet):
	 * zusätzlicher Abstand nach unten (hands-on gemeldet, 2026-08-29, per
	 * Screenshot: "drücke ich auf Tische geht die Safari Navigation nach wie
	 * vor auf").
	 *
	 * Der Grund liegt nicht in der App: In einem Safari-Tab gehört der untere
	 * Bildschirmrand Safari. Ist dessen Leiste eingeklappt (was beim Scrollen
	 * passiert), fängt ein Tipp in diesem Streifen die Leiste wieder AUF,
	 * statt an die Seite darunter durchzureichen -- der erste Tipp auf
	 * "Tische" ging also an Safari, nicht an den Knopf. Randlos unten (siehe
	 * oben) legt die Knöpfe genau dorthin.
	 *
	 * `display-mode: browser` trifft ausschließlich den Tab-Fall. Vom
	 * Startbildschirm gestartet (`apple-mobile-web-app-capable`, siehe
	 * app.html -- der vorgesehene Weg auf die Geräte, Ebene 9) gibt es keine
	 * Safari-Leiste und damit auch keinen Grabbereich: dort bleibt es randlos
	 * wie gewünscht. Diese Regel kostet also nichts im echten Betrieb, macht
	 * aber das Ausprobieren im Browser wieder bedienbar.
	 */
	/* Nur im Browser-Tab (NICHT vom Startbildschirm): dort gehört der untere
	   Bildschirmrand Safari -- bei eingeklappter Leiste fängt ein Tipp dort
	   die Leiste wieder auf, statt ihn an den Knopf durchzureichen. Über die
	   Variable, nicht direkt an `.bottom-nav`: sonst wüchse die Leiste, aber
	   weder `.content`s Reserve noch der Andockpunkt der Sheets
	   (`--bottom-nav-total-height`) zögen mit -- und der "Bestellung
	   senden"-Knopf verschwände wieder darunter (derselbe Fehler wie am
	   2026-08-29 schon einmal, per Gegenprobe bestätigt).
	   `html:not([data-standalone])` statt `@media (display-mode: browser)`:
	   dasselbe Ergebnis, aber im Test beidseitig erzwingbar -- `display-mode`
	   kann Playwright nicht emulieren (siehe routes/+layout.svelte). */
	:global(html:not([data-standalone])) .shell {
		--nav-pad-bottom: calc(var(--space-5) + var(--safe-bottom));
	}

	/*
	 * Startbildschirm-Modus: die Seite steht fest, gescrollt wird nur noch
	 * INNERHALB der jeweiligen Ansicht (deren `.scroll-region`). Damit gehört
	 * der graue Scroll-Indikator genau dem Bereich, der auch wirklich scrollt,
	 * statt über den festen Kopf und hinter die Leiste zu laufen (hands-on
	 * gemeldet, 2026-08-29: "die scrolleiste ist auch ausserhalb des bereichs
	 * in dem überhaupt gescrollt wird").
	 *
	 * Bewusst NUR hier und nicht generell: Im Safari-Tab hängt das Einklappen
	 * der Browser-Leisten daran, dass das DOKUMENT scrollt. Genau daran ist
	 * der erste Anlauf gescheitert (Commit 6dfbb9e, zurückgenommen mit
	 * 10379c7): Safaris Leisten blieben dauerhaft stehen und die untere
	 * Adressleiste lag über der Bedienleiste, "Tische" war nicht mehr
	 * antippbar. Vom Startbildschirm gestartet gibt es diese Leisten gar
	 * nicht -- dort ist die Ursache des damaligen Fehlers strukturell weg.
	 *
	 * `.content` gibt seine Reserve unten ab: die trägt jetzt die
	 * `.scroll-region` der Ansicht, sonst läge sie doppelt an.
	 */
	/*
	 * Das Dokument selbst festsetzen, nicht nur "nichts zu scrollen" lassen
	 * (hands-on gemeldet, 2026-08-29: "der sticky head ist aber noch nicht
	 * festgetackert ... das gesamte fenster kann verschoben werden").
	 *
	 * `.shell` bildschirmhoch zu machen reicht dafür NICHT: iOS lässt das
	 * Dokument trotzdem am Gummiband mitziehen, sobald eine Geste auf einer
	 * nicht scrollbaren Fläche beginnt -- der Kopf wandert dann mit, obwohl es
	 * gar nichts zu scrollen gibt. `overscroll-behavior` allein hilft hier
	 * ebenfalls nicht zuverlässig. Ein festgesetzter `body` schon: was
	 * `position: fixed` ist, kann nicht mitgezogen werden.
	 *
	 * Die `.bedienung-fest`-Klasse (gesetzt/entfernt in onMount oben) ist
	 * dabei kein Beiwerk: ohne sie wirkte diese Regel nach dem Wegnavigieren
	 * weiter und würde die Verwaltung unscrollbar machen.
	 */
	:global(html[data-standalone].bedienung-fest),
	:global(html[data-standalone].bedienung-fest body) {
		overflow: hidden;
		overscroll-behavior: none;
	}

	:global(html[data-standalone].bedienung-fest body) {
		position: fixed;
		inset: 0;
		display: flex;
		flex-direction: column;
		/*
		 * Flex-Spalte, damit ein Geschwister VOR der Shell (der
		 * Verbindungs-Streifen aus dem Root-Layout, ConnectionBanner.svelte)
		 * seinen Platz bekommt und die Shell entsprechend schrumpft, statt
		 * die Bedienleiste unten aus dem Bild zu drücken (hands-on gemeldet,
		 * 2026-08-29: "die verbindung instabil meldung ... schiebt nun auch
		 * die bottom-nav raus").
		 *
		 * Der `display: contents`-Wrapper aus app.html erzeugt selbst keine
		 * Box -- Streifen und `.shell` werden dadurch direkt zu Flex-Kindern
		 * von `body`, ohne dass dort etwas angepasst werden müsste.
		 */
	}

	:global(html[data-standalone]) .shell {
		/* `100%` (also: genau so hoch wie der oben festgesetzte `body`) statt
		   `100dvh` -- hands-on gemeldet (2026-08-29): "das bottom-nav ist nun
		   halb abgeschnitten". `100dvh` ist auf iOS im Startbildschirm-Modus
		   mit `viewport-fit=cover` nicht verlässlich deckungsgleich mit der
		   tatsächlich sichtbaren Fläche; war die Shell auch nur ein paar Pixel
		   zu hoch, rutschte die Leiste als letztes Kind unten heraus. `body`
		   ist durch `position: fixed; inset: 0` per Definition exakt der
		   sichtbare Bereich -- daran gemessen kann nichts mehr überstehen. */
		/*
		 * `flex: 1` statt `height: 100%`: `body` ist jetzt eine Flex-Spalte
		 * (s. o.), damit der Verbindungs-Streifen davor seinen Platz bekommen
		 * kann. `height: 100%` würde die volle Body-Höhe beanspruchen und den
		 * Streifen wieder nach unten hinausdrücken -- `flex: 1` nimmt genau
		 * den Rest.
		 */
		flex: 1;
		/*
		 * `min-height` MUSS hier zurückgenommen werden: die Grundregel oben
		 * setzt `min-height: 100vh`, und `min-height` schlägt `height`. Auf
		 * iOS ist `100vh` die GROSSE Variante der Viewport-Höhe (rechnet
		 * Browser-/Systemleisten heraus, als wären sie eingeklappt) -- also
		 * mehr als der `body`, an dem wir uns hier messen. Die Shell wurde
		 * dadurch höher als der sichtbare Bereich und schob die Leiste als
		 * letztes Kind unten hinaus (hands-on gemeldet, 2026-08-29: "die
		 * buttons unten sind abgeschnitten"). In Chromium sind beide Werte
		 * gleich, deshalb war davon in den Tests nichts zu sehen.
		 */
		min-height: 0;
		overflow: hidden;
	}

	:global(html[data-standalone]) .content {
		min-height: 0;
		overflow: hidden;
		padding-bottom: 0;
	}

	/*
	 * Leiste als normales Flex-Element statt `position: fixed`: `.shell` ist
	 * hier ohnehin exakt bildschirmhoch, die Leiste sitzt als letztes Kind
	 * also von selbst unten -- und `.content` bekommt genau den Rest.
	 *
	 * Das ist der Punkt, an dem der Scroll-Indikator endlich stimmt: Bliebe
	 * die Leiste `fixed`, wäre sie aus dem Fluss, `.scroll-region` liefe bis
	 * zur Bildschirmunterkante weiter -- also wieder hinter die Leiste, genau
	 * der gemeldete Fehler. Nebenbei entfällt die Reserve unten komplett: was
	 * im Fluss steht, muss nicht mehr freigehalten werden.
	 *
	 * `--bottom-nav-total-height` (Andockpunkt der Sheets, die weiterhin
	 * `fixed` sind) bleibt richtig: die Leiste belegt unverändert dieselbe
	 * Höhe am unteren Bildschirmrand.
	 */
	:global(html[data-standalone]) .bottom-nav {
		position: static;
		flex-shrink: 0;
	}

	.bottom-nav a {
		/* Inhaltsbreite statt gleicher Aufteilung -- weder wachsen (kein
		   `flex-grow`) noch auf 50% gepresst, nur die eigene Breite plus das
		   Innenpolster unten. `min-width` sorgt trotzdem für eine anständige
		   Tippfläche bei kurzen Texten wie "Tische". */
		/* Wachsen weiterhin nein (kein `flex-grow` -- sonst wären beide wieder
		   auf 50% gestreckt, siehe `.bottom-nav`), Schrumpfen aber JA: mit dem
		   früheren `flex: 0 0 auto` blieb der Knopf auch dann auf seinen
		   220px, wenn daneben gar kein Platz mehr war, und lief auf einem
		   320px-Display seitlich aus der Leiste. Jetzt gibt er im Engpass
		   nach, und das `flex-wrap` unten schiebt die Marker in eine zweite
		   Zeile, statt die Beschriftung abzuschneiden. */
		flex: 0 1 auto;
		min-width: 6rem;
		max-width: 220px;
		padding: 0 var(--space-4);
		min-height: var(--nav-content-height);
		display: flex;
		/* Icons NEBEN der Beschriftung statt in einer zweiten Zeile darunter
		   (hands-on gewünscht, 2026-08-29: "wenn es icons gibt diese direkt
		   rechts neben 'Bestellungen' button ran, nicht als zweizeiler").
		   Kehrt die Entscheidung vom 2026-08-26 um ("das schaut komisch aus")
		   -- deren Begründung war die seitliche Platzierung NEBEN einem
		   zweizeilig umbrechenden Namen; seit der Kürzung auf "Bestellungen"
		   bricht der Name nicht mehr um, damit ist die Voraussetzung weg. Die
		   Leiste wird dadurch nebenbei flacher, was zum ebenfalls gewünschten
		   flacheren Knopf passt. */
		flex-direction: row;
		/* Notausgang für den engsten Fall: Auf einem 320px-Display (iPhone SE)
		   mit allen vier Markern gleichzeitig passt "Bestellungen" + vier
		   Zeichen nicht mehr in einer Zeile -- ohne `wrap` lief der Knopf dort
		   seitlich aus der Leiste heraus (beim Nachmessen aufgefallen, nicht
		   geschätzt). Mit `wrap` rutschen dann NUR die Marker in eine zweite
		   Zeile, statt die Beschriftung abzuschneiden; im Normalfall (ab
		   360px, oder mit weniger Markern) bleibt alles einzeilig wie
		   gewünscht. */
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: 0.4em;
		/* Eigener Rahmen + eigener Hintergrund je Knopf statt der früheren
		   randlosen Fläche mit einem Trennstrich dazwischen -- macht aus
		   "eine Leiste, zufällig zweigeteilt" zwei erkennbar eigenständige
		   Knöpfe, unabhängig von der Lücke oben. */
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		text-decoration: none;
		background: var(--color-bg);
		color: var(--color-text-muted);
		font-weight: 600;
		font-size: 0.95rem;
		text-align: center;
		cursor: pointer;
	}

	.bottom-nav a.active {
		color: var(--color-accent);
		background: var(--color-accent-soft);
		border-color: var(--color-accent);
	}

	/* Mehrere kleine Marker statt nur einer Zahl -- eng gepackt, damit sie bei
	   bis zu vier gleichzeitigen (Badge + 3 Icons) nicht den ohnehin schon
	   knappen Platz im Bottom-Nav-Tab sprengen (dieses Projekt hat genau das
	   an dieser Stelle schon zweimal gefixt, siehe project_prosit_todo_liste
	   in den Session-Notizen -- deshalb hier per Playwright auf 390px
	   verifiziert statt nur angenommen). */
	.status-icons {
		display: inline-flex;
		align-items: center;
		gap: 0.25em;
	}

	.badge,
	.icon {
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

	.badge {
		background: var(--color-warn);
		color: white;
	}

	/* € (unbezahlt trotz Sofortabrechnung) und ↩ (offene Rückerstattung) --
	   beide bedeuten offenes Geld in die eine oder andere Richtung und
	   verlangen eine Handlung, deshalb die kräftige Warnfarbe. */
	.icon-crit {
		background: var(--color-crit-bg);
		color: var(--color-crit);
		border: 1px solid var(--color-crit);
	}

	/* Rein informativ (noch in Zubereitung) -- bewusst zurückhaltend, keine
	   Handlung der Bedienung nötig, siehe waiterHistory.svelte.ts. */
	.icon-muted {
		background: var(--color-bg);
		color: var(--color-text-muted);
		border: 1px solid var(--color-border);
		font-weight: 600;
	}
</style>
