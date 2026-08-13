<script lang="ts">
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import { catalog } from '$lib/catalog.svelte';
	import { scrollLock } from '$lib/scrollLock';
	import { session } from '$lib/session.svelte';
	import { theme, type Theme } from '$lib/theme.svelte';
	import { broadcast } from '$lib/broadcast.svelte';
	import StockSheet from '$lib/components/StockSheet.svelte';
	import BroadcastSheet from './BroadcastSheet.svelte';
	import { appAuffrischen, aufUpdatePruefen, BUILD_KENNUNG, offeneBestellungen } from '$lib/appUpdate';

	let { onClose }: { onClose: () => void } = $props();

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

	/**
	 * App neu holen (hands-on gemeldet, 2026-08-13: "die app ist nun so super
	 * persistent, dass ich diese komplett schließen und öffnen musste").
	 *
	 * Die Kehrseite der Offlinefähigkeit: der Service Worker liefert aus dem
	 * Gerät aus, damit die App ohne Netz startet -- also braucht es einen
	 * sichtbaren Weg, ihn absichtlich zu übergehen, statt die App im
	 * Betriebssystem zu schließen.
	 *
	 * Zweistufig: erst höflich nachfragen (das reicht fast immer und kostet
	 * nichts), und nur wenn das nicht hilft, alles verwerfen und neu holen.
	 */
	let updateLaeuft = $state(false);
	let updateHinweis = $state<string | null>(null);

	async function nachUpdateSuchen() {
		updateLaeuft = true;
		updateHinweis = null;
		const gefunden = await aufUpdatePruefen();
		updateLaeuft = false;
		updateHinweis = gefunden
			? 'Neuer Stand gefunden — die App lädt sich gleich selbst neu.'
			: 'Kein neuer Stand vorhanden. Dieses Gerät ist aktuell.';
	}

	async function allesNeuHolen() {
		const wartend = offeneBestellungen();
		const warnung =
			wartend > 0
				? `Achtung: ${wartend} Bestellung${wartend === 1 ? '' : 'en'} ist noch nicht zugestellt. Sie bleibt erhalten und geht danach automatisch raus.

Alles neu holen?`
				: 'Alles neu holen? Die App holt Programm und Daten frisch vom Server — dafür wird kurz eine Verbindung gebraucht.';
		if (!confirm(warnung)) return;
		updateLaeuft = true;
		await appAuffrischen();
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
	 */
	let views = $derived<{ href: string; label: string }[]>([
		{ href: '/tables', label: 'Bestellung' },
		{ href: '/station', label: 'Ausgabe' },
		...(catalog.eventSettings.direktverkaufEnabled ? [{ href: '/kasse', label: 'POS-Kasse' }] : []),
		{ href: '/verwaltung', label: 'Verwaltung' }
	]);

	function isActiveView(href: string) {
		return $page.url.pathname.startsWith(href);
	}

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

	<div class="field">
		<span>Ansicht wechseln</span>
		<div class="view-switch">
			{#each views as view (view.href)}
				<a href={view.href} class:active={isActiveView(view.href)} onclick={onClose}>{view.label}</a>
			{/each}
		</div>
	</div>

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

	<!-- Stand und Auffrischen unten, direkt über dem Abmelden: gebraucht wird
	     beides selten, aber dann sucht man es genau hier. -->
	<div class="field">
		<span>Stand dieser App</span>
		<p class="build">{BUILD_KENNUNG}</p>
		<div class="update-actions">
			<button class="update-check" disabled={updateLaeuft} onclick={nachUpdateSuchen}>
				{updateLaeuft ? 'Prüft …' : 'Nach Update suchen'}
			</button>
			<button class="update-hard" disabled={updateLaeuft} onclick={allesNeuHolen}>Alles neu holen</button>
		</div>
		{#if updateHinweis}
			<p class="update-hinweis">{updateHinweis}</p>
		{/if}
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

	.update-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.update-actions button {
		flex: 1 1 10rem;
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	/* Der harte Weg sieht anders aus als der harmlose -- er wirft den
	   gespeicherten Stand weg und braucht dafür kurz eine Verbindung. */
	.update-actions .update-hard {
		border-color: var(--color-warn);
		color: var(--color-warn);
	}

	.update-actions button:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.update-hinweis {
		margin: var(--space-2) 0 0;
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	/* Gleiche Anmutung wie der Nachrichten-Eintrag, aber eigene Klasse:
	   `.messages-entry` ist in e2e-Specs als eindeutiger Treffer verwendet. */
	.stock-entry,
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
