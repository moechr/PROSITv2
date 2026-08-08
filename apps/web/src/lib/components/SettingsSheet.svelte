<script lang="ts">
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import { scrollLock } from '$lib/scrollLock';
	import { session } from '$lib/session.svelte';
	import { billingSettings } from '$lib/billingSettings.svelte';
	import { stationSettings } from '$lib/stationSettings.svelte';
	import { theme, type Theme } from '$lib/theme.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { broadcast } from '$lib/broadcast.svelte';
	import { setTableBillingMode } from '$lib/orderstate/api';
	import { friendlyError } from '$lib/friendlyError';
	import BroadcastSheet from './BroadcastSheet.svelte';

	let { onClose }: { onClose: () => void } = $props();

	/** Backlog: Broadcast-Chat/Inbox (Ebene 11) -- eigene, über diesem Sheet liegende Ebene, gleiches Prinzip wie der Zahldialog/Zahlenblock in PaymentDialog.svelte. */
	let broadcastOpen = $state(false);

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
	const views: { href: string; label: string }[] = [
		{ href: '/tables', label: 'Bestellung' },
		{ href: '/station', label: 'Ausgabe' },
		{ href: '/verwaltung', label: 'Verwaltung' }
	];

	function isActiveView(href: string) {
		return $page.url.pathname.startsWith(href);
	}

	/**
	 * Sofortabrechnung fürs gerade geöffnete Tisch-Detail zog aus der
	 * Statusansicht hierher um (hands-on gemeldet, 2026-08-07: "Lege
	 * sämtliche Dinge, die man konfigurieren kann, ins Einstellmenü. Mehr ist
	 * besser."), bleibt dabei aber weiterhin exakt an DIESEN einen Tisch
	 * gebunden, nicht global: `catalog` ist ein rollenübergreifender Store
	 * (catalog.svelte.ts), `$page.params.id` liefert nur auf
	 * `/tables/[id]` überhaupt eine Tisch-ID -- überall sonst (auch auf
	 * `/tables` selbst, ohne gewählten Tisch) bleibt dieser Abschnitt
	 * schlicht ausgeblendet, kein Rätselraten "für welchen Tisch gilt das
	 * gerade".
	 */
	let currentTable = $derived.by(() => {
		const id = $page.params.id;
		if (!id) return null;
		return catalog.tableById(id) ?? null;
	});
	let billingPending = $state(false);
	let billingError = $state<string | null>(null);

	async function toggleBillingMode() {
		const found = currentTable;
		if (!found) return;
		const next = found.table.billingMode === 'sofort' ? 'tab' : 'sofort';
		billingPending = true;
		billingError = null;
		try {
			await setTableBillingMode(found.table.id, next);
			catalog.setTableBillingMode(found.table.id, next);
		} catch (err) {
			billingError = friendlyError(err, 'Abrechnungsmodus konnte nicht geändert werden');
		} finally {
			billingPending = false;
		}
	}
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

	{#if currentTable}
		<div class="field">
			<span>Abrechnung · {currentTable.roomLabel} {currentTable.table.displayName}</span>
			<label class="toggle-row">
				<input
					type="checkbox"
					checked={currentTable.table.billingMode === 'sofort'}
					disabled={billingPending}
					onchange={toggleBillingMode}
				/>
				<span>
					Sofortabrechnung für diesen Tisch
					<span class="hint">Zahldialog poppt nach jeder Bestellung automatisch auf.</span>
				</span>
			</label>
			{#if billingError}
				<p class="field-error">{billingError}</p>
			{/if}
		</div>
	{/if}

	<!-- Standardmäßig aus (hands-on gemeldet, 2026-08-07, zur Checkbox "Gast
	     lässt das Rückgeld als Trinkgeld da" im Zahldialog): "das ist eine
	     Option, die auch nur angezeigt werden soll, wenn es konfiguriert
	     wurde. Default soll kein Rückgeld als Trinkgeld verbucht werden
	     können." -- ohne diese Einstellung bleibt ein Rückgeld im Zahldialog
	     immer schlicht Rückgeld, die Checkbox dafür ist dort erst gar nicht
	     sichtbar. -->
	<div class="field">
		<span>Bezahlen</span>
		<label class="toggle-row">
			<input
				type="checkbox"
				checked={billingSettings.tipAsChangeEnabled}
				onchange={(e) => billingSettings.setTipAsChangeEnabled(e.currentTarget.checked)}
			/>
			<span>
				Rückgeld darf als Trinkgeld verbucht werden
				<span class="hint">Blendet im Zahldialog die Option "Gast lässt das Rückgeld als Trinkgeld da" ein.</span>
			</span>
		</label>
	</div>

	<!-- Testweise, standardmäßig aus (hands-on gemeldet, 2026-08-06:
	     "optional wieder die Haltelogik konfigurierbar für die offenen
	     Bestellungen ausschalten, default aus") -- betrifft "Offene
	     Bestellungen" (StationOpenOrders), also nur relevant für die
	     Ausgabestellen-Rolle, wird hier aber wie "Darstellung" allgemein in
	     den Einstellungen angeboten statt an einer rollen-spezifischen
	     Stelle versteckt. -->
	<div class="field">
		<span>Offene Bestellungen</span>
		<label class="toggle-row">
			<input
				type="checkbox"
				checked={stationSettings.graceHoldEnabled}
				onchange={(e) => stationSettings.setGraceHoldEnabled(e.currentTarget.checked)}
			/>
			<span>
				Kurze Halte-Pause vor dem Nachrücken
				<span class="hint">Testweise -- verzögert, dass eine abgeschlossene Position sofort verschwindet, gegen Fehltipps beim schnellen Abarbeiten.</span>
			</span>
		</label>
		<label class="toggle-row">
			<input
				type="checkbox"
				checked={stationSettings.keepUnprintedVisible}
				onchange={(e) => stationSettings.setKeepUnprintedVisible(e.currentTarget.checked)}
			/>
			<span>
				Unbedruckte Positionen bleiben sichtbar
				<span class="hint">Eine abgeschlossene Position bleibt in "Offene Bestellungen" stehen, solange der Bon noch nicht wirklich gedruckt wurde -- in der Testphase ohne echten Druck bitte ausgeschaltet lassen, sonst wird die Liste nie leer.</span>
			</span>
		</label>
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

	.toggle-row {
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
		padding: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		cursor: pointer;
	}

	.toggle-row input {
		flex-shrink: 0;
		width: 1.3em;
		height: 1.3em;
		margin-top: 0.15em;
		accent-color: var(--color-accent);
	}

	.toggle-row .hint {
		display: block;
		margin-top: 0.2em;
		font-size: 0.8rem;
		font-weight: 400;
		color: var(--color-text-muted);
	}

	.field-error {
		margin: var(--space-2) 0 0;
		font-size: 0.82rem;
		font-weight: 600;
		color: var(--color-crit);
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
