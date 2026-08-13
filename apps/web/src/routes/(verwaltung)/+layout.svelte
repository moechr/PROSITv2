<script lang="ts">
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import SettingsSheet from '$lib/components/SettingsSheet.svelte';
	import { broadcast } from '$lib/broadcast.svelte';
	import { fetchEvent } from '$lib/admin/api';
	import { friendlyError } from '$lib/friendlyError';
	import { verwaltungLock } from '$lib/verwaltungLock.svelte';

	let { children } = $props();

	/**
	 * PIN-Sperre (Ebene 11, hands-on gemeldet, 2026-08-08: "das
	 * verwaltungsmenü soll über eine pin gesperrt sein") -- `null` = noch am
	 * Laden (kein "kurz alles sichtbar, dann Sperrbildschirm"-Flackern),
	 * danach entweder gar kein PIN gesetzt (weiterhin frei zugänglich wie
	 * bisher) oder gesperrt, bis `verwaltungLock.unlocked` stimmt. Bei jedem
	 * Betreten dieses Layouts neu geprüft (nicht nur einmal beim App-Start),
	 * damit ein frisch in der Event-Seite gesetzter PIN auch ohne Reload
	 * sofort greift.
	 */
	let pinRequired = $state<boolean | null>(null);
	let pinInput = $state('');
	let pinError = $state('');
	let checking = $state(false);
	/**
	 * Ob die Sperre nur deshalb greift, weil der Server nicht erreichbar war.
	 * Macht einen Unterschied für den Menschen davor: ein PIN hilft dann
	 * nämlich auch nicht weiter, geprüft wird er beim Server (hands-on
	 * gemeldet, 2026-08-13).
	 */
	let ohneVerbindung = $state(false);

	async function loadPinState() {
		try {
			const event = await fetchEvent();
			pinRequired = event.verwaltungPinSet;
			ohneVerbindung = false;
		} catch {
			// Netz kurz weg -- lieber vorsichtshalber sperren als versehentlich offenlassen.
			pinRequired = true;
			ohneVerbindung = true;
		}
	}
	loadPinState();

	async function submitPin() {
		if (!pinInput.trim()) return;
		checking = true;
		pinError = '';
		try {
			const ok = await verwaltungLock.tryUnlock(pinInput.trim());
			if (!ok) pinError = 'Falscher PIN.';
			pinInput = '';
		} catch (err) {
			pinError = friendlyError(err, 'PIN konnte nicht geprüft werden');
		} finally {
			checking = false;
		}
	}

	function leaveWithoutPin() {
		verwaltungLock.lock();
		goto('/');
	}

	/** Fokussiert das PIN-Feld beim Erscheinen -- `use:` statt `autofocus`-Attribut (a11y-Lint). */
	function focusOnMount(node: HTMLElement) {
		node.focus();
	}

	// Vereinheitlicht mit (bedienung)/(station): dasselbe Menü-Icon öffnet
	// überall dasselbe SettingsSheet (Ansichtswechsel, Einstellungen,
	// Abmelden) statt hier weiterhin ein eigenes, schmaleres "nur Abmelden"
	// zu pflegen (hands-on gemeldet, 2026-08-07: "Lege sämtliche Dinge, die
	// man konfigurieren kann, ins Einstellmenü"). "Angemeldet als" stand
	// bisher zusätzlich fest in dieser Kopfzeile -- steht jetzt nur noch im
	// Sheet selbst, keine doppelte Anzeige derselben Info mehr.
	let settingsOpen = $state(false);

	// Reihenfolge nach Häufigkeit während des Fests: Speisekarte (Bestand
	// live nachjustieren) zuerst, "einmalig vor dem Fest eingerichtet und
	// selten wieder angefasst" (Personal/Räume/Stationen/Drucker/Bon-Layout/
	// Event) danach (hands-on gemeldet, 2026-08-07/08: "orientiere dich an
	// vielen Settings aus dem OrderSprinter und dem Bassist. Ich möchte auch
	// alles Mögliche konfigurieren können").
	const tabs = [
		{ href: '/verwaltung/speisekarte', label: 'Speisekarte' },
		{ href: '/verwaltung/zuordnung', label: 'Zuordnung' },
		{ href: '/verwaltung/personal', label: 'Personal' },
		{ href: '/verwaltung/raeume', label: 'Räume & Tische' },
		{ href: '/verwaltung/stationen', label: 'Stationen' },
		{ href: '/verwaltung', label: 'Drucker' },
		{ href: '/verwaltung/bon', label: 'Bon-Layout' },
		{ href: '/verwaltung/event', label: 'Event' },
		{ href: '/verwaltung/auswertung', label: 'Auswertung' },
		{ href: '/verwaltung/geraete', label: 'Geräte' },
		{ href: '/verwaltung/sicherung', label: 'Sicherung' }
	];
</script>

{#if pinRequired === null}
	<!-- Auch der Ladezustand braucht einen Rückweg: ohne Netz stand hier
	     dauerhaft nur "Lädt…" -- kein Menü, kein Zurück, die App war von hier
	     aus nicht mehr verlassbar (hands-on gemeldet, 2026-08-13: "wenn ich
	     offline von der bedien ansicht wegnavigiere ist es schwer bis
	     unmöglich wieder zurück zu kommen, weil das menü fehlt oder nur
	     'lädt...' dransteht"). -->
	<div class="lock-screen">
		<p class="loading">Lädt…</p>
		<button class="leave" onclick={leaveWithoutPin}>Zurück zur Anmeldung</button>
	</div>
{:else if pinRequired && !verwaltungLock.unlocked}
	<div class="lock-screen">
		<h1>Verwaltung gesperrt</h1>
		{#if ohneVerbindung}
			<p class="hint">
				Keine Verbindung zum Server — der PIN lässt sich gerade nicht prüfen. Die Verwaltung bleibt
				deshalb zu; Bestellen und Abarbeiten funktionieren weiter.
			</p>
		{:else}
			<p class="hint">Bitte PIN eingeben, um fortzufahren.</p>
		{/if}
		<form onsubmit={(e) => (e.preventDefault(), submitPin())}>
			<input
				type="password"
				inputmode="numeric"
				autocomplete="off"
				bind:value={pinInput}
				placeholder="PIN"
				aria-label="Verwaltungs-PIN"
				use:focusOnMount
			/>
			{#if pinError}
				<p class="error">{pinError}</p>
			{/if}
			<button type="submit" disabled={checking || !pinInput.trim()}>{checking ? 'Prüft …' : 'Entsperren'}</button>
		</form>
		{#if ohneVerbindung}
			<button class="retry" onclick={loadPinState}>Erneut versuchen</button>
		{/if}
		<button class="leave" onclick={leaveWithoutPin}>Zurück zur Anmeldung</button>
	</div>
{:else}
	<div class="shell">
		<header class="topbar">
			<h1>Verwaltung</h1>
			<button class="menu" onclick={() => (settingsOpen = true)} aria-label="Menü">
				<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M4 6h16" />
					<path d="M4 12h16" />
					<path d="M4 18h16" />
				</svg>
				{#if broadcast.unreadCount > 0}
					<span class="unread-dot"></span>
				{/if}
			</button>
		</header>

		<nav class="tabs">
			{#each tabs as tab (tab.href)}
				<a href={tab.href} class:active={$page.url.pathname === tab.href}>{tab.label}</a>
			{/each}
		</nav>

		<div class="content">
			{@render children()}
		</div>
	</div>
{/if}

{#if settingsOpen}
	<SettingsSheet onClose={() => (settingsOpen = false)} />
{/if}

<style>
	.shell {
		min-height: 100vh;
	}

	.topbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-4);
	}

	h1 {
		margin: 0;
		font-size: 1.4rem;
	}

	.menu {
		position: relative;
		flex-shrink: 0;
		width: 2.6rem;
		height: 2.6rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		cursor: pointer;
	}

	/* Ungelesen-Punkt für den Broadcast-Chat (Ebene 11, Backlog), gleiches Prinzip wie in (bedienung)/(station). */
	.unread-dot {
		position: absolute;
		top: 0.3em;
		right: 0.3em;
		width: 0.55em;
		height: 0.55em;
		border-radius: 999px;
		background: var(--color-warn);
	}

	/* overflow-x statt Umbruch (hands-on gemeldet, 2026-08-07/08): mit
	   inzwischen deutlich mehr als den ursprünglichen zwei Reitern passen
	   nicht mehr alle nebeneinander auf schmale Bildschirme -- lieber
	   horizontal scrollbar als umbrechend/gequetscht. */
	.tabs {
		display: flex;
		gap: var(--space-1);
		padding: 0 var(--space-4);
		border-bottom: 1px solid var(--color-border);
		overflow-x: auto;
	}

	.tabs a {
		flex-shrink: 0;
		padding: var(--space-3) var(--space-4);
		text-decoration: none;
		font-weight: 600;
		color: var(--color-text-muted);
		white-space: nowrap;
		border-bottom: 3px solid transparent;
	}

	.tabs a.active {
		color: var(--color-accent);
		border-bottom-color: var(--color-accent);
	}

	.content {
		padding: var(--space-4);
		max-width: 40rem;
	}

	.loading {
		padding: var(--space-4);
		color: var(--color-text-muted);
	}

	.lock-screen {
		min-height: 100vh;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-3);
		padding: var(--space-4);
		text-align: center;
	}

	.lock-screen .hint {
		margin: 0;
		color: var(--color-text-muted);
	}

	.lock-screen form {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		width: 100%;
		max-width: 16rem;
	}

	.lock-screen input {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		font: inherit;
		font-size: 1.2rem;
		text-align: center;
		letter-spacing: 0.2em;
	}

	.lock-screen .error {
		margin: 0;
		color: var(--color-crit);
		font-weight: 600;
		font-size: 0.9rem;
	}

	.lock-screen button[type='submit'] {
		min-height: var(--tap-min);
		border-radius: var(--radius);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}

	.lock-screen button[type='submit']:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.lock-screen .leave {
		border: none;
		background: none;
		color: var(--color-text-muted);
		font-weight: 600;
		text-decoration: underline;
		cursor: pointer;
	}

	.lock-screen .retry {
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
</style>
