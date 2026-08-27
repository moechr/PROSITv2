<script lang="ts">
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import type { Ansicht } from '$lib/admin/api';
	import { catalog } from '$lib/catalog.svelte';
	import { scrollLock } from '$lib/scrollLock';
	import { session } from '$lib/session.svelte';
	import { theme, type Theme } from '$lib/theme.svelte';
	import { broadcast } from '$lib/broadcast.svelte';
	import StockSheet from '$lib/components/StockSheet.svelte';
	import BroadcastSheet from './BroadcastSheet.svelte';
	import { BUILD_KENNUNG } from '$lib/appUpdate';
	import { apiBase } from '$lib/api';

	let { onClose }: { onClose: () => void } = $props();

	/**
	 * Mit welchem Server spricht dieses Gerät gerade? (hands-on gewünscht,
	 * 2026-08-27: "im hamburger menü gerne auch anzeigen von welchem server
	 * man gerade läuft. Im bereich vom stand dieser app")
	 *
	 * Wichtig geworden mit Ebene 10 (Redundanz): Nach einem Failover läuft
	 * derselbe Client gegen einen ANDEREN Knoten, und beim Nachsehen vor Ort
	 * ("warum sieht das Handy da drüben was anderes?") ist genau das die erste
	 * Frage. Auch ohne Redundanz nützlich: Im Zelt stehen Geräte, die auf die
	 * LAN-IP zeigen, neben solchen auf dem Domainnamen -- und ein Handy, das
	 * versehentlich noch am Demo- oder Dev-Stand hängt, verrät sich hier
	 * sofort, statt durch widersprüchliche Zahlen.
	 *
	 * Nur Host (+ Port), nicht die volle URL mit `/api`-Pfad: Das Schema
	 * interessiert vor Ort niemanden, der Rest ist genau die Information, die
	 * man vorlesen oder mit einem anderen Gerät vergleichen will. `URL` kann
	 * bei einem ungewöhnlichen Wert werfen -- dann lieber den Rohwert zeigen
	 * als hier eine Ausnahme zu riskieren, dieses Menü ist auch der Weg zum
	 * Abmelden.
	 */
	let serverAdresse = $derived.by(() => {
		try {
			return new URL(apiBase, window.location.origin).host;
		} catch {
			return apiBase;
		}
	});

	/** Backlog: Broadcast-Chat/Inbox (Ebene 11) -- eigene, über diesem Sheet liegende Ebene, gleiches Prinzip wie der Zahldialog/Zahlenblock in PaymentDialog.svelte. */
	let broadcastOpen = $state(false);
	let stockOpen = $state(false);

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
		session.currentUser = null;
		onClose();
		goto('/');
	}

	const themeOptions: { value: Theme; label: string }[] = [
		{ value: 'system', label: 'System' },
		{ value: 'light', label: 'Hell' },
		{ value: 'dark', label: 'Dunkel' }
	];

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
			{ href: '/tables', label: 'Bestellung', ansicht: 'bedienung' as const },
			{ href: '/station', label: 'Ausgabe', ansicht: 'station' as const },
			...(catalog.eventSettings.direktverkaufEnabled
				? [{ href: '/kasse', label: 'POS-Kasse', ansicht: 'kasse' as const }]
				: []),
			{ href: '/verwaltung', label: 'Verwaltung', ansicht: 'verwaltung' as const }
		].filter((v) => session.darf(v.ansicht))
	);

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

<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<div class="sheet scroll-shadows">
	<h2>Menü</h2>
	<p class="user">Angemeldet als <strong>{session.currentUser ?? '–'}</strong></p>

	{#if views.length > 1}
		<!-- Bleibt komplett weg, wenn nach der `session.darf()`-Filterung nur
		     noch EINE Ansicht übrig ist (hands-on gemeldet, 2026-08-26: "wenn
		     ein user nur eine bestimmte ansicht freigeschalten hat, dann ist
		     der button im hamburger menü überflüssig ... wenn er eh nur das
		     sehen kann"): der einzige Link würde ohnehin nur auf die Seite
		     zeigen, auf der man schon steht -- kein echter Umschalter mehr,
		     nur toter Platz im Menü. -->
		<div class="field">
			<span>Ansicht wechseln</span>
			<div class="view-switch">
				{#each views as view (view.href)}
					<a href={view.href} class:active={isActiveView(view.href)} onclick={onClose}>{view.label}</a>
				{/each}
			</div>
		</div>
	{/if}

	{#if inEinerStation}
		<div class="field">
			<span>Ausgabestelle</span>
			<a class="station-wechsel" href="/station" onclick={onClose}>Andere Ausgabestelle wählen</a>
		</div>
	{/if}

	<button class="messages-entry" onclick={() => (broadcastOpen = true)}>
		<span>Nachrichten</span>
		{#if broadcast.unreadCount > 0}
			<span class="unread-badge">{broadcast.unreadCount}</span>
		{/if}
	</button>

	<!-- "Wie viel ist noch da?" -- die Frage kommt punktuell, kurz bevor man
	     einem Gast etwas Knappes anbietet. Deshalb hier im Menü statt als Zahl
	     an jeder Kachel (siehe StockSheet.svelte). -->
	<button class="stock-entry" onclick={() => (stockOpen = true)}>
		<span>Restmengen</span>
	</button>

	<div class="field">
		<span>Darstellung</span>
		<div class="theme-switch">
			{#each themeOptions as option (option.value)}
				<button
					class:active={theme.current === option.value}
					onclick={() => theme.set(option.value)}
				>
					{option.label}
				</button>
			{/each}
		</div>
	</div>

	<!-- Nur noch der Stand, keine Knöpfe (hands-on gemeldet, 2026-08-14: "der
	     button zum app neu laden und update checken stört mich"). Die App hält
	     sich selbst aktuell (siehe appUpdate.ts); die Kennung bleibt sichtbar,
	     weil man am Gerät ablesen können muss, welcher Stand läuft. -->
	<div class="field">
		<span>Stand dieser App</span>
		<p class="build">{BUILD_KENNUNG}</p>
		<p class="build server-line">
			<span class="build-label">Server:</span>
			{serverAdresse}
		</p>
	</div>

	<button class="logout" onclick={logout}>
		<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
			<path d="M16 17l5-5-5-5" />
			<path d="M21 12H9" />
		</svg>
		Abmelden
	</button>
	<button class="close" onclick={onClose}>Schließen</button>
</div>

{#if broadcastOpen}
	<BroadcastSheet onClose={() => (broadcastOpen = false)} />
{/if}

{#if stockOpen}
	<StockSheet onClose={() => (stockOpen = false)} />
{/if}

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

	/* Klein, aber lesbar und markierbar: bei einer Rückfrage soll man die
	   Kennung vorlesen oder kopieren können. */
	.build {
		margin: var(--space-1) 0 var(--space-2);
		font-family: ui-monospace, monospace;
		font-size: 0.8rem;
		color: var(--color-text-muted);
		user-select: text;
	}

	/* Adresse kann lang werden (Domain + Port) -- darf das Sheet nicht
	   seitlich aufreißen, deshalb umbrechen statt überlaufen. */
	.server-line {
		margin-top: calc(-1 * var(--space-1));
		word-break: break-all;
	}

	.build-label {
		font-family: inherit;
		opacity: 0.75;
	}


	/* Gleiche Anmutung wie der Nachrichten-Eintrag, aber eigene Klasse:
	   `.messages-entry` ist in e2e-Specs als eindeutiger Treffer verwendet. */
	.stock-entry,
	/* Sieht aus wie die Einträge im Ansichts-Umschalter darüber -- es ist
	   dieselbe Art Handlung, nur eine Ebene tiefer. */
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

	.messages-entry {
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-height: var(--tap-min);
		margin-bottom: var(--space-4);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.unread-badge {
		background: var(--color-warn);
		color: white;
		border-radius: 999px;
		min-width: 1.5em;
		height: 1.5em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.78rem;
		padding: 0 0.4em;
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

	.theme-switch,
	.view-switch {
		display: flex;
		gap: var(--space-2);
	}

	.theme-switch button,
	.view-switch a {
		flex: 1;
		min-height: var(--tap-min);
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		font-size: 0.9rem;
		color: var(--color-text-muted);
		text-decoration: none;
		text-align: center;
		cursor: pointer;
	}

	.theme-switch button.active,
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
