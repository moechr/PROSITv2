<script lang="ts">
	import { t } from '$lib/i18n/index.svelte';
	import { broadcast } from '$lib/broadcast.svelte';
	import BroadcastSheet from './BroadcastSheet.svelte';

	/**
	 * Direkter Zugriff auf die Nachrichten-Inbox, immer ganz links im Header
	 * (Ebene 11, hands-on gemeldet, 2026-08-08: "in der bedienansicht bei der
	 * tischauwahl und bei den ausgewählten tischen ein icon anzeigen immer
	 * ganz links (ähnlich zum warenkorb icon)... das dann die nachrichten
	 * öffnet") -- bisher nur über den Umweg "Menü" -> "Nachrichten" erreichbar
	 * (SettingsSheet.svelte), was den Ungelesen-Punkt/das Toast weniger
	 * auffällig macht, wenn man gerade mitten in einer Bestellung ist. Gleiches
	 * `.icon-toggle`+Badge-Aussehen wie der Warenkorb-Button in
	 * tables/[id]/+page.svelte, aber als eigene Komponente (statt dupliziertem
	 * Markup), weil sie auf zwei verschiedenen Seiten (Tischauswahl UND
	 * Tisch-Detail) an derselben Stelle sitzen soll. Ersetzt NICHT den
	 * "Nachrichten"-Eintrag im Menü (der bleibt für die Stationen-/
	 * Verwaltungs-Rollen ohne diesen Header der einzige Weg), ergänzt ihn nur
	 * für die Bedienung um einen schnelleren Direktzugriff.
	 */
	let sheetOpen = $state(false);
</script>

<!-- Eigener aria-label statt schlicht "Nachrichten" (hands-on-Regression
     gefunden, 2026-08-08): kollidiert sonst mit SettingsSheet.svelte's
     gleichnamigem "Nachrichten"-Menüeintrag, sobald beide gleichzeitig
     sichtbar sind (dieser Button UNTER dem geöffneten Menü-Sheet) --
     `getByRole('button', {name:'Nachrichten'})` traf dann zwei Elemente
     gleichzeitig, echte a11y-Mehrdeutigkeit, kein reines Test-Problem. -->
<button class="icon-toggle" onclick={() => (sheetOpen = true)} aria-label={t('nachrichten.anzeigen')}>
	<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
	</svg>
	{#if broadcast.unreadCount > 0}
		<span class="badge">{broadcast.unreadCount}</span>
	{/if}
</button>

{#if sheetOpen}
	<BroadcastSheet onClose={() => (sheetOpen = false)} />
{/if}

<style>
	.icon-toggle {
		flex-shrink: 0;
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: var(--tap-min);
		min-width: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid transparent;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-size: 1.1rem;
		font-weight: 600;
		cursor: pointer;
	}

	.badge {
		position: absolute;
		top: -0.35em;
		right: -0.35em;
		background: var(--color-warn);
		color: white;
		border-radius: 999px;
		min-width: 1.5em;
		height: 1.5em;
		padding: 0 0.3em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.72rem;
		font-weight: 700;
		border: 2px solid var(--color-bg);
	}
</style>
