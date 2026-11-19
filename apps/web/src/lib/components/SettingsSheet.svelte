<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import type { Ansicht } from '$lib/admin/api';
	import { catalog } from '$lib/catalog.svelte';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';
	import { session } from '$lib/session.svelte';
	import { broadcast } from '$lib/broadcast.svelte';
	import { rundgang } from '$lib/rundgang/rundgang.svelte';
	import { seiteVonPfad } from '$lib/rundgang/schritte';
	import StockSheet from '$lib/components/StockSheet.svelte';
	import BroadcastSheet from './BroadcastSheet.svelte';
	import PreferencesSheet from './PreferencesSheet.svelte';

	let { onClose }: { onClose: () => void } = $props();

	/** Backlog: Broadcast-Chat/Inbox (Ebene 11) -- eigene, über diesem Sheet liegende Ebene, gleiches Prinzip wie der Zahldialog/Zahlenblock in PaymentDialog.svelte. */
	let broadcastOpen = $state(false);
	let stockOpen = $state(false);
	/**
	 * Persönliche Einstellungen (Ebene 11, hands-on gewünscht 2026-09-01) --
	 * eigenes Sheet statt hier direkt, damit dieses Menü schlank bleibt
	 * (Wortlaut: "damit das menü selbst wieder schlank wird"). Darstellung
	 * und Stand dieser App sind mit umgezogen, siehe PreferencesSheet.svelte.
	 */
	let prefsOpen = $state(false);

	/**
	 * Ersetzt die vorherige dauerhaft sichtbare SessionBar (nahm auf jeder
	 * Seite permanent Platz weg) — dasselbe "Abmelden" jetzt hinter einem
	 * kompakten Menü-Icon, als Sheet wie LineEditor/ServerLineEditor. Aus
	 * "Einstellungen" wurde "Menü" (hands-on gemeldet, 2026-08-07): der
	 * Sammelplatz ist jetzt nicht mehr nur für Einstellungen da, sondern auch
	 * für den Ansichtswechsel (siehe `views` unten) -- ein "Einstellungen"
	 * betiteltes Sheet mit Navigationslinks darin wäre irreführend gewesen.
	 */
	function logout() {
		// War bislang nur `session.currentUser = null` -- ließ staffId,
		// allowedViews, token und die persönlichen Einstellungen der VORIGEN
		// Person unbemerkt in localStorage stehen (echter Fund, 2026-09-01,
		// unterwegs beim Ergänzen der persönlichen Einstellungen: `abmelden()`
		// existierte bereits vollständig, wurde aber von hier nie aufgerufen).
		session.abmelden();
		onClose();
		goto('/');
	}

	/**
	 * Ansichtswechsel direkt aus dem Menü heraus, statt nur "abmelden und über
	 * den Login neu wählen" (hands-on gemeldet, 2026-08-07: "anstelle des
	 * reinen Abmeldens möchte ich über das Einstellmenü auch die Ansichten
	 * Bestellung/Ausgabe/Settings wechseln können"). Funktioniert ohne
	 * erneute Anmeldung -- die Ansichtswahl auf der Login-Seite entscheidet
	 * nur über die anfängliche Zielroute, `session.currentUser` selbst ist an
	 * keine Rolle gebunden (siehe routes/+page.svelte). Als Liste statt
	 * einzeln verdrahteter Links -- "und welche Menüs sonst noch dazu kommen"
	 * (künftige weitere Rollen/Ansichten sollen sich hier einfach ergänzen
	 * lassen, ohne das Sheet-Markup jedes Mal umzubauen).
	 */
	/**
	 * Kasse nur, wenn in der Verwaltung eingeschaltet -- eigenständiger
	 * Eintrag hier statt eines gesonderten "Kasse"-Buttons auf der
	 * Tischliste (hands-on gemeldet, 2026-08-09: "die direktkasse sollte
	 * ... wie z.B. die bedienungs und ausgabe ansicht auch [aufgerufen
	 * werden] ... den 'Kasse' button hierfür zu verwenden finde ich
	 * ungünstig"). `$derived` statt der bisherigen festen Liste, weil die
	 * Sichtbarkeit jetzt vom Event-Setting abhängt.
	 *
	 * Zusätzlich nach `session.darf()` gefiltert (hands-on gewünscht,
	 * 2026-08-25: "wäre es nicht eine bessere idee, wenn einem user eine
	 * ansicht komplett entzogen wird wenn er diese nicht sehen darf
	 * anstelle einer Meldung?") -- eine Ansicht, für die keine Freigabe
	 * besteht, taucht hier gar nicht erst als Option auf, statt sie
	 * anzubieten und danach mit dem "Kein Zugriff"-Sperrbildschirm
	 * (AnsichtSperre.svelte) abzuweisen. Der Sperrbildschirm bleibt als
	 * Riegel bestehen -- er greift jetzt nur noch bei einer direkt
	 * eingegebenen/alten URL, nicht mehr im normalen Klickweg.
	 */
	let views = $derived<{ href: string; label: string; ansicht: Ansicht }[]>(
		[
			{ href: '/tables', label: t('menue.bestellung'), ansicht: 'bedienung' as const },
			{ href: '/station', label: t('menue.ausgabe'), ansicht: 'station' as const },
			...(catalog.eventSettings.direktverkaufEnabled
				? [{ href: '/kasse', label: t('ansicht.kasse'), ansicht: 'kasse' as const }]
				: []),
			{ href: '/verwaltung', label: t('ansicht.verwaltung'), ansicht: 'verwaltung' as const }
		].filter((v) => session.darf(v.ansicht))
	);

	/**
	 * Der geführte Rundgang (Migration 0051, hands-on gewünscht 2026-10-02) --
	 * der dauerhafte Einstieg. Das Angebot über der Tischliste
	 * (RundgangAngebot.svelte) ist einmalig und danach weg; hier bleibt er
	 * erreichbar, auch für die dritte Runde am zweiten Festtag.
	 *
	 * Nur für Personen mit freigegebener Bedienung-Ansicht: Alle Schritte
	 * stehen dort, und ein Eintrag, der an einem Ausgabe-Display in eine
	 * Ansicht führt, die man gar nicht öffnen darf, wäre eine Sackgasse
	 * (gleiche Überlegung wie beim Ansichts-Umschalter oben).
	 */
	let rundgangMoeglich = $derived(catalog.eventSettings.rundgangEnabled && session.darf('bedienung'));

	function rundgangStarten() {
		rundgang.starten();
		onClose();
		// Der erste Schritt steht auf der Tischliste -- wer gerade in der
		// Verwaltung oder an einer Ausgabestelle steht, wird dorthin gebracht,
		// statt eine Sprechblase ohne zugehörige Ansicht zu sehen.
		if (seiteVonPfad($page.url.pathname) !== 'tische') goto('/tables');
	}

	function isActiveView(href: string) {
		return $page.url.pathname.startsWith(href);
	}

	/**
	 * Weg zurück zur Ausgabestellen-Liste, wenn man gerade in einer Station
	 * steht (Ebene 11, Geräte-Zuordnung).
	 *
	 * Eigener Eintrag, weil der Umschalter oben genau dann verschwindet, wenn
	 * er hier gebraucht würde: Eine Person mit nur einer freigegebenen Ansicht
	 * -- also der Normalfall an einem Stationsdisplay -- sieht ihn nicht. Seit
	 * ein zugeordnetes Gerät beim Einschalten direkt in seine Station springt,
	 * wäre sie ohne diesen Eintrag dort gefangen: kein Weg zu einer anderen
	 * Ausgabestelle, obwohl genau das im Betrieb vorkommt ("die Ausgabe hinten
	 * macht zu, hilf vorne mit").
	 *
	 * Das widerspricht der Entscheidung von 2026-08-26 nicht: Die betraf den
	 * Wechsel der ANSICHT (Bedienung/Ausgabe/Kasse), hier geht es um die Wahl
	 * innerhalb derselben Ansicht.
	 */
	let inEinerStation = $derived($page.url.pathname.startsWith('/station/') && session.darf('station'));

	// Sofortabrechnung, "Rückgeld als Trinkgeld", die Halte-Pause und
	// "Unbedruckte Positionen bleiben sichtbar" zogen aus diesem Menü in die
	// Verwaltung um (Ebene 11, hands-on gemeldet 2026-08-08: "das sind alles
	// einstellungen die in die verwaltung sollen... die direktabrechnug soll
	// global eingestellt werden können und nicht tischweise") -- jetzt Event-
	// weite Server-Einstellungen (siehe catalog.eventSettings) statt
	// geräte-lokaler bzw. tischweiser Umschalter hier.
</script>

<div class="modal-root" use:modal={{ onClose: onClose }}>
<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<div class="sheet scroll-shadows">
	<h2>{t('allgemein.menue')}</h2>
	<p class="user">{t('menue.angemeldetAls')} <strong>{session.currentUser ?? '–'}</strong></p>

	{#if views.length > 1}
		<!-- Bleibt komplett weg, wenn nach der `session.darf()`-Filterung nur
		     noch EINE Ansicht übrig ist (hands-on gemeldet, 2026-08-26: "wenn
		     ein user nur eine bestimmte ansicht freigeschalten hat, dann ist
		     der button im hamburger menü überflüssig ... wenn er eh nur das
		     sehen kann"): der einzige Link würde ohnehin nur auf die Seite
		     zeigen, auf der man schon steht -- kein echter Umschalter mehr,
		     nur toter Platz im Menü. -->
		<div class="field">
			<span>{t('menue.ansichtWechseln')}</span>
			<!-- Je ein passendes Icon (hands-on gewünscht, 2026-09-03: "für die
			     ansicht wechseln buttons noch icons ergänzen") -- Kaffeetasse für
			     die Bedienung (Getränke/Speisen am Tisch), Glocke für die Ausgabe
			     (klassisches "zur Abholung bereit"-Zeichen), Kreditkarte fürs
			     Kassieren, Zahnrad für die Verwaltung. Bewusst NICHT dieselbe
			     Zahnrad-Variante wie "Einstellungen" weiter unten (dort die
			     Regler/Sliders-Form) -- sonst zwei Einträge im selben Menü mit
			     kaum unterscheidbarem Symbol. -->
			<div class="view-switch">
				{#each views as view (view.href)}
					<a href={view.href} class:active={isActiveView(view.href)} onclick={onClose}>
						{#if view.ansicht === 'bedienung'}
							<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
								<path d="M17 8h1a4 4 0 0 1 0 8h-1" />
								<path d="M2 8h15v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8Z" />
								<line x1="6" y1="1" x2="6" y2="4" />
								<line x1="10" y1="1" x2="10" y2="4" />
								<line x1="14" y1="1" x2="14" y2="4" />
							</svg>
						{:else if view.ansicht === 'station'}
							<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
								<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
								<path d="M13.73 21a2 2 0 0 1-3.46 0" />
							</svg>
						{:else if view.ansicht === 'kasse'}
							<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
								<rect x="2" y="5" width="20" height="14" rx="2" />
								<line x1="2" y1="10" x2="22" y2="10" />
							</svg>
						{:else}
							<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
								<circle cx="12" cy="12" r="3" />
								<circle cx="12" cy="12" r="7.5" />
								<line x1="12" y1="1.5" x2="12" y2="4" />
								<line x1="12" y1="20" x2="12" y2="22.5" />
								<line x1="4.4" y1="4.4" x2="6.1" y2="6.1" />
								<line x1="17.9" y1="17.9" x2="19.6" y2="19.6" />
								<line x1="1.5" y1="12" x2="4" y2="12" />
								<line x1="20" y1="12" x2="22.5" y2="12" />
								<line x1="4.4" y1="19.6" x2="6.1" y2="17.9" />
								<line x1="17.9" y1="6.1" x2="19.6" y2="4.4" />
							</svg>
						{/if}
						{view.label}
					</a>
				{/each}
			</div>
		</div>
	{/if}

	{#if inEinerStation}
		<div class="field">
			<span>{t('ansicht.station')}</span>
			<a class="station-wechsel" href="/station" onclick={onClose}>{t('menue.andereStation')}</a>
		</div>
	{/if}

	<!-- Drei gleich gebaute Zeilen statt bisher drei verschiedener Anmutungen
	     (hands-on gemeldet, 2026-09-01, per Screenshot: "der nachrichten
	     button schaut noch komisch aus", "die restmengenabfrage und
	     einstellungen sind dann wieder andere buttons"). Ursache war ein
	     nicht verankerter Badge (bloßes Flex-Kind am Zeilenende statt wie
	     beim Warenkorb-/Nachrichten-Icon in MessagesButton.svelte am Icon
	     selbst positioniert) UND drei unterschiedliche Hintergrund-/Radius-
	     Werte. Jetzt eine gemeinsame `.menu-row`, Icon links (verankert den
	     Badge dort, exakt wie in MessagesButton.svelte), Text mittig, Zahl
	     rechts. -->
	<div class="menu-list">
		<!-- `.messages-row` zusätzlich zu `.menu-row`: e2e/broadcast.spec.ts
		     braucht einen eindeutigen Treffer -- seit dem direkten
		     Nachrichten-Icon in der Bedienung (MessagesButton.svelte, "immer
		     ganz links") gibt es zwei Buttons mit "Nachrichten" im
		     zugänglichen Namen gleichzeitig sichtbar. -->
		<button class="menu-row messages-row" onclick={() => (broadcastOpen = true)}>
			<span class="menu-row-icon">
				<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
				</svg>
				{#if broadcast.unreadCount > 0}
					<span class="badge">{broadcast.unreadCount}</span>
				{/if}
			</span>
			<span class="menu-row-label">{t('nachrichten.titel')}</span>
		</button>

		<!-- "Wie viel ist noch da?" -- die Frage kommt punktuell, kurz bevor man
		     einem Gast etwas Knappes anbietet. Deshalb hier im Menü statt als
		     Zahl an jeder Kachel (siehe StockSheet.svelte). -->
		<button class="menu-row" onclick={() => (stockOpen = true)}>
			<span class="menu-row-icon">
				<!-- Einkaufstüte statt des ursprünglichen Paket-Icons (hands-on
				     gewünscht, 2026-09-01: "finde noch ein besseres icon für die
				     restmengen ... es geht ums essen und trinken hier") -- unter
				     mehreren vorgeschlagenen und als Vorschau gerenderten
				     Varianten (Bierkrug, Kaffeetasse, Einkaufswagen/-tüte,
				     Messbecher) gewählt. -->
				<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" />
					<line x1="3" y1="6" x2="21" y2="6" />
					<path d="M16 10a4 4 0 0 1-8 0" />
				</svg>
			</span>
			<span class="menu-row-label">{t('restmengen.titel')}</span>
		</button>

		{#if rundgangMoeglich}
			<!-- Geführter Rundgang: eine Zeile wie die anderen, aber bewusst
			     NICHT in den persönlichen Einstellungen versteckt -- es ist
			     keine Einstellung, sondern etwas, das man tut. Kompass-Icon:
			     "hier entlang", nicht "Hilfe" (ein Fragezeichen hätte nach
			     Nachschlagewerk ausgesehen, nicht nach Mitmachen). -->
			<button class="menu-row" onclick={rundgangStarten}>
				<span class="menu-row-icon">
					<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<circle cx="12" cy="12" r="9" />
						<path d="m15.5 8.5-2 5-5 2 2-5z" />
					</svg>
				</span>
				<span class="menu-row-label">{t('rundgang.titel')}</span>
			</button>
		{/if}

		<!-- Schriftgröße, Darstellung, Bestätigung vor dem Kassieren,
		     Tischauswahl-Voreinstellung, Stand dieser App -- siehe
		     PreferencesSheet.svelte. -->
		<button class="menu-row" onclick={() => (prefsOpen = true)}>
			<span class="menu-row-icon">
				<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<line x1="4" y1="21" x2="4" y2="14" />
					<line x1="4" y1="10" x2="4" y2="3" />
					<line x1="12" y1="21" x2="12" y2="12" />
					<line x1="12" y1="8" x2="12" y2="3" />
					<line x1="20" y1="21" x2="20" y2="16" />
					<line x1="20" y1="12" x2="20" y2="3" />
					<line x1="1" y1="14" x2="7" y2="14" />
					<line x1="9" y1="8" x2="15" y2="8" />
					<line x1="17" y1="16" x2="23" y2="16" />
				</svg>
			</span>
			<span class="menu-row-label">{t('einstellungen.titel')}</span>
		</button>
	</div>

	<button class="logout" onclick={logout}>
		<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
			<path d="M16 17l5-5-5-5" />
			<path d="M21 12H9" />
		</svg>
		{t('menue.abmelden')}
	</button>
	<button class="close" onclick={onClose}>{t('allgemein.schliessen')}</button>
</div>

{#if broadcastOpen}
	<BroadcastSheet onClose={() => (broadcastOpen = false)} />
{/if}

{#if stockOpen}
	<StockSheet onClose={() => (stockOpen = false)} />
{/if}

{#if prefsOpen}
	<PreferencesSheet onClose={() => (prefsOpen = false)} />
{/if}
</div>

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 40%);
		z-index: 40;
	}

	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		max-height: 70vh;
		overflow-y: auto;
		/* Hintergrund kommt von .scroll-shadows (tokens.css). */
		border-radius: var(--radius) var(--radius) 0 0;
		padding: var(--space-5) var(--space-4);
		/* "Abmelden"/"Schließen" sitzen sonst hinter dem Home-Indicator-
		   Streifen eines iPhones (hands-on gemeldet, 2026-08-25). */
		padding-bottom: calc(var(--space-5) + var(--safe-bottom));
		box-shadow: 0 -4px 20px rgb(0 0 0 / 15%);
		z-index: 41;
	}

	h2 {
		margin: 0 0 var(--space-3);
		font-size: 1.2rem;
	}

	.user {
		margin: 0 0 var(--space-4);
		color: var(--color-text-muted);
	}

	.field {
		margin-bottom: var(--space-4);
	}

	/* Sieht aus wie die Einträge im Ansichts-Umschalter darüber -- es ist
	   dieselbe Art Handlung, nur eine Ebene tiefer. Steckt in einem `.field`,
	   dessen eigener Abstand schon reicht. */
	.station-wechsel {
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font-weight: 600;
		text-decoration: none;
	}

	/* Nachrichten, Restmengen, Einstellungen -- drei gleich gebaute Zeilen
	   statt bisher drei verschiedener Anmutungen, siehe Kommentar am Markup
	   oben. `gap` auf dem gemeinsamen Container statt einzelner
	   margin-bottom-Werte je Zeile. */
	.menu-list {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin-bottom: var(--space-4);
	}

	.menu-row {
		width: 100%;
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
	}

	.menu-row-icon {
		position: relative;
		flex-shrink: 0;
		display: inline-flex;
		color: var(--color-text-muted);
	}

	.menu-row-label {
		flex: 1;
	}

	/* Am Icon verankert statt frei im Zeilenraum schwebend (das war der
	   eigentliche Fehler -- siehe Kommentar am Markup oben) -- exakt dasselbe
	   Aussehen wie der Warenkorb-/Nachrichten-Button anderswo
	   (MessagesButton.svelte), nur hier am kleineren Icon in einer vollen
	   Zeile statt an einem eigenständigen quadratischen Knopf. */
	.badge {
		position: absolute;
		top: -0.5em;
		right: -0.6em;
		background: var(--color-warn);
		color: white;
		border-radius: 999px;
		min-width: 1.4em;
		height: 1.4em;
		padding: 0 0.3em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.72rem;
		font-weight: 700;
		line-height: 1;
		border: 2px solid var(--color-surface);
	}

	.field > span {
		display: block;
		margin-bottom: var(--space-2);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.view-switch {
		display: flex;
		gap: var(--space-2);
	}

	/* Icon über Text statt nebeneinander (hands-on gewünscht, 2026-09-03:
	   "für die ansicht wechseln buttons noch icons ergänzen") -- bei bis zu
	   vier gleichzeitig sichtbaren, unterschiedlich langen Beschriftungen
	   ("Bestellung"/"POS-Kasse"/"Verwaltung") wäre Icon+Text nebeneinander
	   auf einem schmalen Gerät eng geworden, gestapelt bleibt jeder Knopf
	   gleich breit. */
	.view-switch a {
		flex: 1;
		min-width: 0;
		min-height: 3.6em;
		padding: var(--space-1) var(--space-1);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.3em;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		font-size: 0.8rem;
		color: var(--color-text-muted);
		text-decoration: none;
		text-align: center;
		cursor: pointer;
	}

	.view-switch a.active {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	.logout,
	.close {
		width: 100%;
		min-height: var(--tap-min);
		border-radius: var(--radius);
		font-weight: 600;
		font-size: 0.95rem;
		cursor: pointer;
		margin-bottom: var(--space-2);
	}

	.logout {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		border: 1px solid var(--color-crit);
		background: var(--color-crit-bg);
		color: var(--color-crit);
	}

	.close {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
	}
</style>
