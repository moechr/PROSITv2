<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import { t } from '$lib/i18n/index.svelte';
	import StatusChip from '$lib/components/StatusChip.svelte';
	import { rundgang } from '$lib/rundgang/rundgang.svelte';
	import { seiteVonLage, seiteVonPfad, type Seite } from '$lib/rundgang/schritte';

	/**
	 * Der Scheinwerfer des geführten Rundgangs (siehe rundgang/schritte.ts
	 * für das Warum). Liegt über der ECHTEN Oberfläche und lässt sie
	 * durchtippen -- nichts hier ist eine nachgebaute Vorführung.
	 *
	 * **Nichts wird abgeblockt.** Der Dunkelschleier und der Rahmen sind
	 * `pointer-events: none`, nur die Sprechblase selbst nimmt Tipper an. Ein
	 * Rundgang, der den Rest der App sperrt, hätte zwei Nachteile, die beide
	 * schwerer wiegen als das Risiko, sich zu verklicken: Er könnte jemanden
	 * im Zelt mitten im Betrieb festhalten, und er würde aus dem Üben an der
	 * echten App wieder eine Vorführung machen, bei der man nur dorthin
	 * tippen darf, wo der Pfeil hinzeigt. Wer danebentippt, dem folgt der
	 * Rundgang (siehe `folgeIndex()`), statt ihn zurückzuzwingen.
	 *
	 * **Und sie geht aus dem Weg, sobald jemand arbeitet** (hands-on
	 * gemeldet, 2026-10-03: "die rundtour verdeckt teilweise große bereiche in
	 * der mobilen ansicht, dass man das bedienen/testen nicht richtig möglich
	 * ist"). Siehe `eingeklappt` unten.
	 */

	/** Wie weit der Rahmen um das hervorgehobene Element herumsteht. */
	const LUFT = 6;

	let rahmen = $state<{ top: number; left: number; width: number; height: number } | null>(null);
	/**
	 * Oben oder unten? Die Sprechblase dockt an einen Bildschirmrand an,
	 * statt frei neben dem Ziel zu schweben -- auf einem Telefon ist für
	 * "daneben" kein Platz, und eine Blase, die je nach Ziel woanders
	 * auftaucht, muss man jedes Mal neu suchen.
	 *
	 * Unten ist der Normalfall; nach oben weicht sie nur aus, wenn sie das
	 * Ziel sonst verdecken WÜRDE und oben überhaupt genug Platz ist. Beim
	 * ersten Durchlauf im Browser lag die Blase sonst genau auf dem Artikel,
	 * den sie anzutippen aufforderte (eine lange Liste reicht bis zum unteren
	 * Rand, ihre Unterkante liegt also immer "tief") -- deswegen zählt hier
	 * die tatsächliche Höhe der Blase und nicht ein fester Anteil des
	 * Bildschirms.
	 */
	let oben = $state(false);
	/** Gemessen statt geschätzt -- die Blase ist je nach Text und Schriftgröße unterschiedlich hoch. */
	let blasenHoehe = $state(0);
	/**
	 * Wo die Blase anfängt, wenn sie oben andockt: unter der Kopfleiste der
	 * Ansicht, nicht über ihr.
	 *
	 * Auf einem Telefon lag sie sonst genau auf den Kopf-Knöpfen (Menü,
	 * Zurück, Status, Bezahlen, Suche, Warenkorb) -- wer den Warenkorb wieder
	 * zuklappen wollte, kam an den Knopf nicht heran (beim Nachstellen auf
	 * 390×844 aufgefallen, hands-on gemeldet 2026-10-03: "verdeckt teilweise
	 * große bereiche in der mobilen ansicht, dass man das bedienen/testen
	 * nicht richtig möglich ist"). Auf dem breiten Bildschirm fiel das nicht
	 * auf, weil die Blase dort schmal in der Mitte sitzt.
	 *
	 * Gemessen am `<header>` der Ansicht -- ein Element, keine Klasse: Jede
	 * der drei Bedienungs-Seiten hat genau einen, und wenn keiner da ist,
	 * bleibt es beim normalen Abstand.
	 */
	let obenAb = $state(0);

	let schritt = $derived(rundgang.schritt);
	let anker = $derived(schritt?.anker ?? null);

	/**
	 * Zusammengeklappt auf eine Zeile -- der Kern der Antwort auf "die
	 * rundtour verdeckt teilweise große bereiche in der mobilen ansicht, dass
	 * man das bedienen/testen nicht richtig möglich ist" (hands-on gemeldet,
	 * 2026-10-03).
	 *
	 * Lesen und Tun brauchen unterschiedlich viel Platz. Beim Schrittwechsel
	 * steht der ganze Text da -- da wird gelesen, nicht bedient. Sobald die
	 * Bedienung IRGENDWO außerhalb der Blase hintippt, also anfängt zu
	 * arbeiten, schrumpft sie von allein auf eine Zeile mit der Aufgabe. Der
	 * Text ist einen Tipp auf den Pfeil entfernt und nicht weg.
	 *
	 * Von allein statt über einen "Verstanden"-Knopf: Das wäre ein zusätzlicher
	 * Tipp in jedem Schritt, nur damit die App wieder bedienbar wird. Die
	 * Geste, die sie freiräumt, ist dieselbe, mit der die Arbeit anfängt.
	 */
	let eingeklappt = $state(false);
	// Neuer Schritt, neuer Text: wieder ausklappen. Gilt auch, wenn der
	// Rundgang der Bedienung hinterherspringt -- dann ist der Text neu.
	$effect(() => {
		rundgang.index;
		eingeklappt = false;
	});

	let blase = $state<HTMLElement | null>(null);
	$effect(() => {
		// Nur solange ein Rundgang läuft: Das Overlay hängt im Layout ALLER
		// Bedienungs-Seiten und ist die meiste Zeit untätig -- dann soll es
		// auch nichts mithören.
		if (!rundgang.aktiv) return;
		function beiTipp(e: PointerEvent) {
			const ziel = e.target;
			if (ziel instanceof Node && blase?.contains(ziel)) return;
			eingeklappt = true;
		}
		// `capture`, damit es auch dann zählt, wenn das getroffene Element die
		// Geste selbst abfängt (die Produktkacheln und die Tischzeilen tun das).
		window.addEventListener('pointerdown', beiTipp, { capture: true });
		return () => window.removeEventListener('pointerdown', beiTipp, { capture: true });
	});

	// Pfad und Prüfung: Alles, was den Rundgang weiterschalten kann, läuft
	// über diesen einen Effekt -- er hängt an `$page` und an allem, was die
	// Tischseite meldet (rundgang.beobachte()).
	$effect(() => {
		rundgang.setzePfad($page.url.pathname);
		rundgang.pruefe();
	});

	/**
	 * Das Ziel suchen und vermessen -- Bild für Bild, solange ein Rundgang
	 * läuft.
	 *
	 * Warum nicht einmalig beim Schrittwechsel: Das Ziel bewegt sich. Die
	 * Listen scrollen, die Warenkorb-Schublade fährt auf, ein Banner oben
	 * schiebt alles nach unten, und auf dem Telefon klappen die Browserleisten
	 * ein. Ein einmal gemessener Rahmen steht nach der ersten Wischgeste
	 * daneben. Ein `getBoundingClientRect()` pro Bild ist dafür der mit
	 * Abstand einfachste verlässliche Weg -- Scroll- und Resize-Listener
	 * bräuchte es an jedem scrollenden Vorfahren einzeln, und einen
	 * aufklappenden Warenkorb bemerken sie trotzdem nicht.
	 */
	$effect(() => {
		// Auch das nur bei laufendem Rundgang -- eine Bild-für-Bild-Schleife,
		// die den ganzen Festtag über nichts tut, gehört nicht auf ein
		// Telefon, das zehn Stunden durchhalten muss.
		if (!rundgang.aktiv) {
			rahmen = null;
			return;
		}
		let laeuft = true;
		function messen() {
			if (!laeuft) return;
			requestAnimationFrame(messen);
			// Ohne Ziel (Schritt ohne Anker, oder der Kasten ist gerade nicht da)
			// zurück an den Normalplatz unten. Ohne dieses Zurücksetzen blieb die
			// Blase da hängen, wo der VORIGE Schritt sie hingeschoben hatte --
			// nach "Absenden" (Ziel unten, Blase oben) lag sie dadurch genau über
			// dem Kasten "Gerade abgeschickt" (hands-on gemeldet, 2026-10-04: "bei
			// unterwegs sieht man nicht, dass es abgeschickt wurde, das ist
			// überdeckt").
			const el = anker ? document.querySelector(`[data-rundgang="${anker}"]`) : null;
			if (!el) {
				rahmen = null;
				oben = false;
				return;
			}
			const r = el.getBoundingClientRect();
			// Weggescrollt/ausgeblendet: lieber kein Rahmen als einer auf einer
			// zusammengefallenen Null-Fläche in der linken oberen Ecke.
			if (r.width === 0 && r.height === 0) {
				rahmen = null;
				oben = false;
				return;
			}
			rahmen = {
				top: r.top - LUFT,
				left: r.left - LUFT,
				width: r.width + 2 * LUFT,
				height: r.height + 2 * LUFT
			};
			const kopf = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
			obenAb = Math.max(0, kopf);
			const platzUnten = window.innerHeight - blasenHoehe - 2 * LUFT;
			oben = r.bottom > platzUnten && r.top > obenAb + blasenHoehe + 2 * LUFT;
		}
		requestAnimationFrame(messen);
		return () => {
			laeuft = false;
		};
	});

	/**
	 * Bei jedem Schrittwechsel das Ziel in den sichtbaren Bereich holen --
	 * sonst zeigt der Rundgang auf etwas, das drei Bildschirme weiter unten
	 * steht.
	 *
	 * Aber NUR dann: Ein Ziel, das ohnehin schon dasteht, wird nicht
	 * verschoben. Sonst scrollt die Liste bei jedem Schritt unter der Hand
	 * weg, und wer gerade noch eine Zeile im Blick hatte, sucht sie neu.
	 * "Sichtbar" heißt dabei: oberhalb der Sprechblase -- darunter nützt es
	 * nichts.
	 */
	$effect(() => {
		const ziel = anker;
		if (!ziel) return;
		// Kurzer Vorlauf: Der Schritt wechselt oft genau dann, wenn die Seite
		// sich noch umbaut (Schublade auf, Status aufgeklappt).
		const timer = setTimeout(() => {
			const el = document.querySelector(`[data-rundgang="${ziel}"]`);
			if (!el) return;
			const r = el.getBoundingClientRect();
			const unterkante = oben ? window.innerHeight : window.innerHeight - blasenHoehe - 2 * LUFT;
			const obenkante = oben ? blasenHoehe + 2 * LUFT : 0;
			if (r.top >= obenkante && r.bottom <= unterkante) return;
			el.scrollIntoView({ block: 'center', behavior: 'smooth' });
		}, 60);
		return () => clearTimeout(timer);
	});

	/**
	 * Die Reserve am unteren Rand, solange die Blase dort steht (siehe
	 * `padding-bottom` am `body` in tokens.css). Damit lässt sich jede Liste
	 * so weit scrollen, dass auch ihre letzte Zeile über der Blase steht --
	 * sonst ist ausgerechnet das Ziel der Aufgabe unerreichbar.
	 */
	$effect(() => {
		const reserve = schritt && !oben ? blasenHoehe + 2 * LUFT : 0;
		document.documentElement.style.setProperty('--rundgang-reserve', `${reserve}px`);
		return () => document.documentElement.style.removeProperty('--rundgang-reserve');
	});

	/** Wohin ein Schritt gehört, wenn die Bedienung gerade woanders steht. */
	const PFAD_JE_SEITE: Record<Seite, string | null> = {
		tische: '/tables',
		// Welcher Tisch, weiß nur die Bedienung selbst -- dorthin führt der
		// Rundgang über die Aufgabe ("Tippe einen Tisch an"), nicht von Hand.
		tisch: null,
		meine: '/my-orders'
	};

	/**
	 * Weiterblättern -- und, wenn der nächste Schritt auf einer anderen Seite
	 * steht, auch dorthin gehen. Sonst zeigte "Weiter" auf einen Anker, den es
	 * auf dieser Seite gar nicht gibt. Gilt auch fürs Überspringen: Wer eine
	 * Aufgabe nicht selbst machen will, soll trotzdem am richtigen Ort landen.
	 */
	function weiter() {
		rundgang.weiter();
		const ziel = rundgang.schritt;
		if (!ziel) return;
		const seite = seiteVonLage(ziel.lage);
		if (seiteVonPfad($page.url.pathname) === seite) return;
		const pfad = PFAD_JE_SEITE[seite];
		if (pfad) goto(pfad);
	}

	let fortschritt = $derived(schritt ? ((rundgang.index + 1) / rundgang.anzahl) * 100 : 0);
	let letzter = $derived(rundgang.index === rundgang.anzahl - 1);

	/**
	 * Gibt es gerade etwas zu tippen? Dann pulsiert der Rahmen um das Ziel
	 * (hands-on gewünscht, 2026-10-03: "gerne auch pulsierend highlighten wo
	 * die bedienung drücken soll").
	 *
	 * Nur bei einer offenen Aufgabe und nicht bei reinen Erklärschritten: Ein
	 * Dauerpulsieren über den ganzen Rundgang hinweg wäre nach drei Schritten
	 * nur noch Unruhe -- die Bewegung soll genau das heißen, was sie hier
	 * heißt: "hier, dieser Knopf".
	 */
	let pulsiert = $derived(Boolean(schritt?.aufgabe) && rundgang.wartet);

	/**
	 * Rückfrage vor dem Abbrechen (hands-on gewünscht, 2026-10-03: "wenn ich
	 * die tour schließe soll erst eine abfrage kommen, ob man die wirklich
	 * schließen will -- mit hinweis wo sie fortgesetzt werden kann").
	 *
	 * Das × sitzt direkt neben dem Fortschritt und ist auf einem Telefon
	 * schnell versehentlich getroffen -- ohne Rückfrage wäre der halbe
	 * Rundgang weg, und wer ihn nicht selbst gestartet hat, findet den Weg
	 * zurück nicht von allein. Deshalb steht im selben Atemzug, wo er
	 * weitergeht.
	 *
	 * Als Zustand DIESER Sprechblase, nicht als eigenes Fenster darüber: Die
	 * Frage gehört zum Rundgang, und ein zweites Overlay über dem Overlay
	 * wäre eine Ebene mehr, die auf einem schmalen Bildschirm Platz kostet.
	 *
	 * Nur beim Abbrechen. Der letzte Schritt endet mit "Fertig" -- wer durch
	 * ist, wird nicht gefragt, ob er wirklich fertig sein will.
	 */
	let frageAbbruch = $state(false);
	// Ein Schrittwechsel räumt eine offene Frage weg: Sie gehörte zu dem
	// Schritt, auf dem das × getippt wurde.
	$effect(() => {
		rundgang.index;
		frageAbbruch = false;
	});

	function abbrechen() {
		frageAbbruch = false;
		rundgang.beenden();
	}
</script>

{#if schritt}
	<!-- Der Schleier: mit Loch, wo ein Ziel steht. Beide Varianten
	     `pointer-events: none`, siehe Kommentar oben.

	     Gar keinen Schleier gibt es, wenn ein Schritt zwar auf etwas zeigen
	     WILL, das Ziel aber gerade nicht da ist (die Bedienung hat etwas
	     anderes aufgeklappt, die Liste ist noch am Laden). Ein abgedunkelter
	     Bildschirm ohne jeden hellen Fleck erklärt nichts und nimmt nur Sicht
	     -- genau die Beschwerde, um die es hier geht. Dunkel wird es deshalb
	     nur bei den Schritten, die bewusst ohne Ziel auskommen. -->
	{#if rahmen}
		<div
			class="loch"
			data-modal-ausnahme
			class:pulsiert
			style="top: {rahmen.top}px; left: {rahmen.left}px; width: {rahmen.width}px; height: {rahmen.height}px"
			aria-hidden="true"
		></div>
	{:else if !schritt.anker}
		<div class="schleier" aria-hidden="true" data-modal-ausnahme></div>
	{/if}

	<!-- `aria-live`: Beim Weiterschalten von allein (die Bedienung hat die
	     Aufgabe erledigt) gibt es keinen Tastendruck, an dem ein Screenreader
	     den Wechsel bemerken würde. -->
	<div
		class="blase"
		data-modal-ausnahme
		class:oben
		class:eingeklappt
		class:mit-demo={Boolean(schritt.demo) && !eingeklappt}
		bind:this={blase}
		bind:clientHeight={blasenHoehe}
		style="--blase-oben: {obenAb}px"
		role="dialog"
		aria-live="polite"
		aria-label={t('rundgang.titel')}
	>
		{#if eingeklappt && !frageAbbruch}
			<!-- Eine Zeile: was zu tun ist, und zwei Knöpfe. Mehr darf es nicht
			     sein -- der Rest des Bildschirms gehört jetzt der Arbeit. -->
			<div class="kurz">
				<button
					class="aufklappen"
					onclick={() => (eingeklappt = false)}
					aria-expanded="false"
					aria-label={t('rundgang.erklaerungZeigen')}
				>
					<span class="kurz-zaehler">{rundgang.index + 1}/{rundgang.anzahl}</span>
					<span class="kurz-text">{t(schritt.aufgabe ?? schritt.titel)}</span>
					<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="m6 15 6-6 6 6" />
					</svg>
				</button>
				<button class="schliessen" onclick={() => (frageAbbruch = true)} aria-label={t('rundgang.beenden')}>
					<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true">
						<path d="M6 6l12 12M18 6L6 18" />
					</svg>
				</button>
			</div>
		{:else}
		<div class="kopf">
			<span class="zaehler">{t('rundgang.schrittVon', { nummer: rundgang.index + 1, gesamt: rundgang.anzahl })}</span>
			{#if !frageAbbruch}
				<button
					class="schliessen"
					onclick={() => (eingeklappt = true)}
					aria-expanded="true"
					aria-label={t('rundgang.erklaerungAusblenden')}
				>
					<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="m6 9 6 6 6-6" />
					</svg>
				</button>
			{/if}
			<button class="schliessen" onclick={() => (frageAbbruch = true)} aria-label={t('rundgang.beenden')}>
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true">
					<path d="M6 6l12 12M18 6L6 18" />
				</svg>
			</button>
		</div>
		<div class="balken" aria-hidden="true"><span style="width: {fortschritt}%"></span></div>

		{#if frageAbbruch}
			<!-- Dieselbe Sprechblase, anderer Inhalt -- siehe `frageAbbruch`. -->
			<div class="inhalt">
				<h2>{t('rundgang.abbruch.titel')}</h2>
				<p class="text">{t('rundgang.abbruch.text')}</p>
				<p class="wiederfinden">
					<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M4 6h16" />
						<path d="M4 12h16" />
						<path d="M4 18h16" />
					</svg>
					{t('rundgang.abbruch.wiederfinden')}
				</p>
			</div>

			<div class="knoepfe">
				<button class="zurueck" onclick={() => (frageAbbruch = false)}>{t('rundgang.abbruch.weiterUeben')}</button>
				<button class="weiter" onclick={abbrechen}>{t('rundgang.abbruch.beenden')}</button>
			</div>
		{:else}
			<!-- Nur dieser Teil scrollt, wenn der Text für die Höhengrenze zu lang
			     ist (langer Schritt, große Schriftgröße, kleines Gerät). Die
			     Knöpfe darunter stehen fest: Ein Rundgang, dessen "Weiter" man
			     erst herunterscrollen muss, ist ein Rundgang, in dem man
			     feststeckt. -->
			<div class="inhalt scroll-shadows">
				<h2>{t(schritt.titel)}</h2>
				<p class="text">{t(schritt.text)}</p>

				{#if schritt.demo === 'tischzeile'}
					<!-- Festes Beispiel statt Live-Daten (siehe `Schritt.demo`): Auf einem
					     frisch aufgesetzten System steht an keinem Tisch etwas, und der
					     Rundgang erklärte "3 in Arbeit" ins Leere. Dieselben Zeichen und
					     Farben wie die echte Tischliste, derselbe Wortlaut über
					     `tische.inArbeit`. -->
					<div class="demo">
						<span class="demo-etikett">{t('rundgang.demo.beispiel')}</span>
						<div class="demo-zeile">
							<span class="demo-name">{t('rundgang.demo.tisch')}</span>
							<span class="demo-arbeit">{t('tische.inArbeit', { anzahl: 3 })}</span>
							<span class="demo-euro">€</span>
						</div>
						<!-- "Zeichen = Bedeutung" als durchlaufender Text: Ein Spaltenraster
						     (Zeichen links, Erklärung rechts) ließ beide Erklärungen auf einem
						     Telefon umbrechen und kostete damit die Höhe, die der Blase
						     fehlte. -->
						<ul class="demo-legende">
							<li><span class="demo-arbeit">{t('tische.inArbeit', { anzahl: 3 })}</span> = {t('rundgang.demo.inArbeit')}</li>
							<li><span class="demo-euro klein">€</span> = {t('rundgang.demo.offen')}</li>
						</ul>
					</div>
				{:else if schritt.demo === 'abgeschickt'}
					<!-- Der echte Kasten "Gerade abgeschickt" ist im Normalfall nach
					     zwei Sekunden weg (outbox.svelte.ts) -- zu kurz zum Lesen. Hier
					     bleibt er stehen: erst "wird gesendet", dann "bestätigt". -->
					<div class="demo">
						<span class="demo-etikett">{t('rundgang.demo.beispiel')}</span>
						<div class="demo-karte">
							<strong>{t('tisch.geradeAbgeschickt')}</strong>
							<div class="demo-karte-zeile">
								<StatusChip variant="warn" label={t('versand.wirdGesendet')} />
								<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
									<path d="M5 12h13" />
									<path d="m12 5 7 7-7 7" />
								</svg>
								<StatusChip variant="ok" label={t('versand.bestaetigt')} />
							</div>
							<span class="demo-artikel">{t('rundgang.demo.artikel')}</span>
						</div>
					</div>
				{/if}
			</div>

			{#if schritt.aufgabe && rundgang.wartet}
				<!-- Die Aufgabe ist der eigentliche Inhalt dieses Schritts, nicht
				     eine Fußnote darunter: Hier macht die Bedienung selbst weiter,
				     und erst ihr Tipp in der echten App bringt den Rundgang zum
				     nächsten Schritt. Derselbe Satz bleibt stehen, wenn die Blase
				     gleich zusammenklappt.

				     FEST unter dem scrollenden Text statt darin: Mit Beispielbild
				     passt nicht mehr alles in die Blase, und das Erste, was dann
				     unten wegrutschte, war ausgerechnet die Aufgabe (beim Nachstellen
				     auf 390×844 aufgefallen: "Tipp einen Tisch an" war nicht mehr zu
				     sehen). -->
				<p class="aufgabe">
					<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M5 12h13" />
						<path d="m12 5 7 7-7 7" />
					</svg>
					{t(schritt.aufgabe)}
				</p>
			{/if}

			<div class="knoepfe">
				{#if rundgang.kannZurueck}
					<!-- Nur innerhalb derselben Lage, siehe `kannZurueck` -- ein
					     Schritt weiter zurück gehörte zu einem Bildschirm, der
					     gerade nicht da ist. -->
					<button class="zurueck" onclick={() => rundgang.zurueck()}>{t('rundgang.zurueck')}</button>
				{/if}
				{#if rundgang.wartet}
					<!-- Kein vollwertiger "Weiter"-Knopf neben einer Aufgabe: Sonst
					     tippt man sich durch den Rundgang, ohne je etwas gemacht zu
					     haben, und hat am Ende nichts geübt. Übersprungen werden kann
					     er trotzdem -- ein Rundgang, der jemanden festhält, weil eine
					     Bedingung nicht erkannt wurde, wäre schlimmer als einer, den
					     man abkürzt. -->
					<button class="ueberspringen" onclick={weiter}>{t('rundgang.ueberspringen')}</button>
				{:else}
					<button class="weiter" onclick={weiter}>{letzter ? t('rundgang.fertig') : t('rundgang.weiter')}</button>
				{/if}
			</div>
		{/if}
		{/if}
	</div>
{/if}

<style>
	/*
	 * Der Schleier entsteht als überdimensionaler Schlagschatten NACH AUSSEN
	 * statt als vier einzeln positionierte Flächen um das Ziel herum -- ein
	 * Element, eine Angabe, und das Loch bleibt beim Umpositionieren
	 * zwangsläufig genau an der richtigen Stelle. `100vmax` deckt auch im
	 * Querformat sicher über den Bildschirmrand hinaus.
	 */
	.loch {
		position: fixed;
		border-radius: var(--radius);
		box-shadow:
			0 0 0 100vmax rgb(0 0 0 / 55%),
			0 0 0 2px var(--color-accent-contrast) inset;
		outline: 3px solid var(--color-accent);
		outline-offset: 0;
		pointer-events: none;
		z-index: 80;
		/* Folgt dem Ziel weich, wenn der Schritt wechselt; beim Scrollen wird
		   Bild für Bild neu gesetzt, da fällt die kurze Dauer nicht auf. */
		transition:
			top 0.18s ease,
			left 0.18s ease,
			width 0.18s ease,
			height 0.18s ease;
	}

	/*
	 * Pulsierender Ring, solange es etwas zu tippen gibt (hands-on gewünscht,
	 * 2026-10-03). Ein eigener Ring als `::after` statt einer Animation am
	 * `outline` des Rahmens selbst: Der trägt den Schleier als riesigen
	 * Schatten: Animiert man daran, flackert die ganze abgedunkelte Fläche
	 * mit. Dieser hier wächst nur nach außen und verblasst.
	 *
	 * `prefers-reduced-motion` ist app-weit in tokens.css abgedeckt
	 * (`animation: none !important`). Dann bleibt der Ring in seinem
	 * Ausgangszustand stehen -- also als zweiter, ruhiger Rahmen um das Ziel.
	 * Genau das soll er aussagen, nur eben ohne Bewegung.
	 */
	.loch.pulsiert::after {
		content: '';
		position: absolute;
		inset: -3px;
		border-radius: inherit;
		border: 3px solid var(--color-accent);
		animation: rundgang-puls 1.6s ease-out infinite;
	}

	@keyframes rundgang-puls {
		0% {
			transform: scale(1);
			opacity: 0.85;
		}
		70% {
			transform: scale(1.04);
			opacity: 0;
		}
		100% {
			transform: scale(1.04);
			opacity: 0;
		}
	}

	.schleier {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 55%);
		pointer-events: none;
		z-index: 80;
	}

	.blase {
		position: fixed;
		left: var(--space-3);
		right: var(--space-3);
		bottom: calc(var(--space-3) + var(--safe-bottom));
		max-width: 32rem;
		/* Nie mehr als gut ein Drittel des Bildschirms, egal wie lang der Text
		   oder wie groß die eingestellte Schrift ist -- darunter liegt
		   schließlich die App, mit der gearbeitet werden soll. Lieber in der
		   Blase scrollen als die halbe Speisekarte verdecken (hands-on
		   gemeldet, 2026-10-03: "verdeckt teilweise große bereiche in der
		   mobilen ansicht"). Und sobald jemand arbeitet, bleibt ohnehin nur
		   noch eine Zeile stehen, siehe `.eingeklappt`. */
		max-height: 40vh;
		display: flex;
		flex-direction: column;
		margin: 0 auto;
		padding: var(--space-4);
		/* Beim Ein-/Ausklappen nicht springen, sondern gleiten -- sonst wirkt
		   es wie ein Fehler, wenn die Blase beim ersten Tipp verschwindet. */
		transition: padding 0.15s ease;
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		box-shadow: 0 8px 28px rgb(0 0 0 / 35%);
		/* Über dem Schleier, aber unter der Bildschirmtastatur (10000) -- wer
		   im Rundgang eine Anmerkung tippt, braucht die Tasten, nicht den
		   Erklärtext. */
		z-index: 81;
		pointer-events: auto;
	}

	.blase.eingeklappt {
		padding: var(--space-1) var(--space-3);
	}

	/* Mit Beispielbild brauchen Text, Beispiel und feste Aufgabe zusammen mehr
	   Platz, als 40 % hergeben -- sonst bleibt vom Beispiel ein Streifen. Das ist
	   die LESE-Haltung: Der erste Tipp irgendwo in der App klappt die Blase auf
	   eine Zeile zusammen, dann gehört der Bildschirm wieder der Arbeit. */
	.blase.mit-demo {
		max-height: 56vh;
	}

	/* Weicht nach oben aus, wenn das Ziel in der unteren Bildschirmhälfte
	   liegt (Warenkorb-Schublade, Senden-Knopf, Zahlenfeld). */
	.blase.oben {
		bottom: auto;
		/* `--blase-oben` ist die Unterkante der Kopfleiste (im Skript
		   gemessen) -- die Blase schiebt sich darunter, statt die Knöpfe
		   zuzudecken. Ohne Kopfleiste bleibt es beim Abstand zur Kerbe. */
		top: calc(var(--blase-oben, 0px) + var(--space-2) + var(--safe-top));
	}

	.inhalt {
		min-height: 0;
		overflow-y: auto;
		/* Der Rest der Blase (Kopf, Aufgabe, Knöpfe) bleibt stehen -- nur der Text
		   scrollt, und die Schatten von `.scroll-shadows` zeigen, DASS er es tut. */
		flex: 0 1 auto;
	}

	/* Eingeklappt: eine Zeile, Hand aufs Herz nicht mehr als eine Zeile --
	   der Rest des Bildschirms gehört der Arbeit (siehe `eingeklappt`). */
	.kurz {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.aufklappen {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--tap-min);
		padding: 0;
		border: none;
		background: none;
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
	}

	.kurz-zaehler {
		flex-shrink: 0;
		padding: 0.15em 0.5em;
		border-radius: 999px;
		background: var(--color-accent-soft);
		color: var(--color-text);
		font-size: 0.75rem;
		font-weight: 700;
	}

	/* Höchstens zwei Zeilen: Die Aufgaben sind kurz genug, dass sie damit
	   ganz dastehen -- eine harte Kürzung auf eine Zeile machte aus "Tipp
	   einen Artikel an -- am besten ein Getränk." ein "am best…". Länger darf
	   es trotzdem nicht werden, der Rest des Bildschirms gehört der Arbeit. */
	.kurz-text {
		flex: 1;
		min-width: 0;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
		font-size: 0.92rem;
		line-height: 1.3;
	}

	.aufklappen svg {
		flex-shrink: 0;
		color: var(--color-text-muted);
	}

	.kopf {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.zaehler {
		font-size: 0.78rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--color-text-muted);
	}

	.schliessen {
		flex-shrink: 0;
		width: 2rem;
		height: 2rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.balken {
		flex-shrink: 0;
		height: 3px;
		margin: var(--space-2) 0 var(--space-3);
		border-radius: 999px;
		background: var(--color-border);
		overflow: hidden;
	}

	.balken span {
		display: block;
		height: 100%;
		background: var(--color-accent);
		transition: width 0.2s ease;
	}

	h2 {
		margin: 0 0 var(--space-2);
		font-size: 1.05rem;
	}

	.text {
		margin: 0;
		font-size: 0.92rem;
		line-height: 1.45;
		color: var(--color-text);
	}

	.aufgabe {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		margin: var(--space-3) 0 0;
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-sm);
		background: var(--color-accent-soft);
		font-size: 0.92rem;
		font-weight: 600;
	}

	.aufgabe svg {
		flex-shrink: 0;
		margin-top: 0.15em;
	}

	/* Festes Beispielbild in der Blase (siehe `Schritt.demo`): Zeichen und Farben
	   wie die echte Tischliste bzw. der echte Kasten, aber bewusst als Beispiel
	   abgesetzt -- gestrichelter Rahmen und ein Etikett, damit niemand versucht,
	   darauf zu tippen. */
	.demo {
		margin: var(--space-2) 0 0;
		padding: var(--space-2) var(--space-3);
		border: 1px dashed var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg);
		pointer-events: none;
	}

	.demo-etikett {
		display: block;
		margin-bottom: var(--space-2);
		font-size: 0.7rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--color-text-muted);
	}

	.demo-zeile {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		font-size: 1rem;
		font-weight: 600;
	}

	.demo-name {
		flex: 1;
		min-width: 0;
	}

	/* Dieselben Werte wie `.in-arbeit` und `.open-mark` auf der Tischliste. */
	.demo-arbeit {
		flex-shrink: 0;
		font-size: 0.82rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.demo-euro {
		flex-shrink: 0;
		width: 1.6rem;
		height: 1.6rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		background: var(--color-warn-bg);
		color: var(--color-warn);
		font-size: 0.9rem;
		font-weight: 700;
	}

	.demo-legende {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin: var(--space-2) 0 0;
		padding: 0;
		list-style: none;
		font-size: 0.8rem;
		line-height: 1.5;
		color: var(--color-text-muted);
	}

	/* Das Zeichen steht im Fließtext der Zeile und behält dort sein Aussehen
	   aus der echten Tischliste. */
	.demo-legende .demo-arbeit {
		font-size: inherit;
		color: var(--color-text);
	}

	.demo-euro.klein {
		width: 1.25rem;
		height: 1.25rem;
		vertical-align: middle;
		font-size: 0.75rem;
	}

	.demo-karte {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		font-size: 0.9rem;
	}

	.demo-karte-zeile {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text-muted);
	}

	.demo-artikel {
		font-weight: 600;
	}

	/* "Wo finde ich ihn wieder" in der Abbruch-Frage -- dieselbe Form wie die
	   Aufgabe, aber ruhiger eingefärbt: Es ist ein Hinweis, keine Handlung. */
	.wiederfinden {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		margin: var(--space-3) 0 0;
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font-size: 0.9rem;
	}

	.wiederfinden svg {
		flex-shrink: 0;
		margin-top: 0.15em;
		color: var(--color-text-muted);
	}

	.knoepfe {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-top: var(--space-4);
	}

	.knoepfe button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius-sm);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.zurueck {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
	}

	.zurueck:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.weiter {
		flex: 1;
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	/* Zurückhaltend, nicht als zweiter Hauptweg -- siehe Kommentar am Markup. */
	.ueberspringen {
		margin-left: auto;
		border: none;
		background: none;
		color: var(--color-text-muted);
		text-decoration: underline;
	}

	/*
	 * Niedrige Bildschirme (kleines Telefon, Querformat): Dort passen Text,
	 * Beispiel, feste Aufgabe und Knöpfe nicht mehr in die Standardhöhe, und vom
	 * Beispiel blieb nur die Überschrift stehen (beim Nachstellen auf 375×667
	 * aufgefallen). Statt die Blase einfach höher zu machen, geht zuerst der
	 * Schmuck raus: Fortschrittsbalken, Ränder, Knopfhöhe. Der Rest der Höhe
	 * kommt nur Schritten mit Beispiel zugute.
	 */
	@media (max-height: 720px) {
		.blase {
			padding: var(--space-3);
		}

		.blase.mit-demo {
			max-height: 62vh;
		}

		.balken {
			display: none;
		}

		.kopf {
			margin-bottom: var(--space-1);
		}

		.text {
			font-size: 0.88rem;
			line-height: 1.35;
		}

		.knoepfe {
			margin-top: var(--space-2);
		}

		.knoepfe button {
			min-height: 48px;
		}
	}
</style>
