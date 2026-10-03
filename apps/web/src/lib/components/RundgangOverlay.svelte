<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import { t } from '$lib/i18n/index.svelte';
	import { rundgang } from '$lib/rundgang/rundgang.svelte';
	import { seiteVonPfad, type Seite } from '$lib/rundgang/schritte';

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
	 * Rundgang (siehe `passenderIndex()`), statt ihn zurückzuzwingen.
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

	let schritt = $derived(rundgang.schritt);
	let anker = $derived(schritt?.anker ?? null);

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
	onMount(() => {
		let laeuft = true;
		function messen() {
			if (!laeuft) return;
			requestAnimationFrame(messen);
			if (!rundgang.aktiv || !anker) {
				rahmen = null;
				return;
			}
			const el = document.querySelector(`[data-rundgang="${anker}"]`);
			if (!el) {
				rahmen = null;
				return;
			}
			const r = el.getBoundingClientRect();
			// Weggescrollt/ausgeblendet: lieber kein Rahmen als einer auf einer
			// zusammengefallenen Null-Fläche in der linken oberen Ecke.
			if (r.width === 0 && r.height === 0) {
				rahmen = null;
				return;
			}
			rahmen = {
				top: r.top - LUFT,
				left: r.left - LUFT,
				width: r.width + 2 * LUFT,
				height: r.height + 2 * LUFT
			};
			const platzUnten = window.innerHeight - blasenHoehe - 2 * LUFT;
			oben = r.bottom > platzUnten && r.top > blasenHoehe + 2 * LUFT;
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
		if (seiteVonPfad($page.url.pathname) === ziel.seite) return;
		const pfad = PFAD_JE_SEITE[ziel.seite];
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
	let pulsiert = $derived(Boolean(schritt?.aufgabe) && !rundgang.manuell);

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
	<!-- Zwei Schleier-Varianten: mit Loch (box-shadow nach außen) und ohne.
	     Beide `pointer-events: none`, siehe Kommentar oben. -->
	{#if rahmen}
		<div
			class="loch"
			class:pulsiert
			style="top: {rahmen.top}px; left: {rahmen.left}px; width: {rahmen.width}px; height: {rahmen.height}px"
			aria-hidden="true"
		></div>
	{:else}
		<div class="schleier" aria-hidden="true"></div>
	{/if}

	<!-- `aria-live`: Beim Weiterschalten von allein (die Bedienung hat die
	     Aufgabe erledigt) gibt es keinen Tastendruck, an dem ein Screenreader
	     den Wechsel bemerken würde. -->
	<div
		class="blase"
		class:oben
		bind:clientHeight={blasenHoehe}
		role="dialog"
		aria-live="polite"
		aria-label={t('rundgang.titel')}
	>
		<div class="kopf">
			<span class="zaehler">{t('rundgang.schrittVon', { nummer: rundgang.index + 1, gesamt: rundgang.anzahl })}</span>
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
			<div class="inhalt">
				<h2>{t(schritt.titel)}</h2>
				<p class="text">{t(schritt.text)}</p>

				{#if schritt.aufgabe && !rundgang.manuell}
					<!-- Die Aufgabe ist der eigentliche Inhalt dieses Schritts, nicht
					     eine Fußnote darunter: Hier macht die Bedienung selbst weiter,
					     und erst ihr Tipp in der echten App bringt den Rundgang zum
					     nächsten Schritt. -->
					<p class="aufgabe">
						<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<path d="M5 12h13" />
							<path d="m12 5 7 7-7 7" />
						</svg>
						{t(schritt.aufgabe)}
					</p>
				{/if}
			</div>

			<div class="knoepfe">
				<button class="zurueck" onclick={() => rundgang.zurueck()} disabled={rundgang.index === 0}>
					{t('rundgang.zurueck')}
				</button>
				{#if rundgang.manuell}
					<button class="weiter" onclick={weiter}>{letzter ? t('rundgang.fertig') : t('rundgang.weiter')}</button>
				{:else}
					<!-- Kein vollwertiger "Weiter"-Knopf neben einer Aufgabe: Sonst
					     tippt man sich durch den Rundgang, ohne je etwas gemacht zu
					     haben, und hat am Ende nichts geübt. Übersprungen werden kann
					     er trotzdem -- ein Rundgang, der jemanden festhält, weil eine
					     Bedingung nicht erkannt wurde, wäre schlimmer als einer, den
					     man abkürzt. -->
					<button class="ueberspringen" onclick={weiter}>{t('rundgang.ueberspringen')}</button>
				{/if}
			</div>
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
		/* Nie mehr als knapp die Hälfte des Bildschirms, egal wie lang der
		   Text oder wie groß die eingestellte Schrift ist -- darunter liegt
		   schließlich die App, mit der gearbeitet werden soll. Lieber in der
		   Blase scrollen als die halbe Speisekarte verdecken. */
		max-height: 48vh;
		display: flex;
		flex-direction: column;
		margin: 0 auto;
		padding: var(--space-4);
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

	/* Weicht nach oben aus, wenn das Ziel in der unteren Bildschirmhälfte
	   liegt (Warenkorb-Schublade, Senden-Knopf, Zahlenfeld). */
	.blase.oben {
		bottom: auto;
		top: calc(var(--space-3) + var(--safe-top));
	}

	.inhalt {
		min-height: 0;
		overflow-y: auto;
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
</style>
