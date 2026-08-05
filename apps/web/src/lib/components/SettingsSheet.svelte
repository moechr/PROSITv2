<script lang="ts">
	import { goto } from '$app/navigation';
	import { scrollLock } from '$lib/scrollLock';
	import { session } from '$lib/session.svelte';
	import { stationSettings } from '$lib/stationSettings.svelte';
	import { theme, type Theme } from '$lib/theme.svelte';

	let { onClose }: { onClose: () => void } = $props();

	/**
	 * Ersetzt die vorherige dauerhaft sichtbare SessionBar (nahm auf jeder
	 * Seite permanent Platz weg) — dasselbe "Abmelden" jetzt hinter einem
	 * kompakten Einstellungs-Icon, als Sheet wie LineEditor/ServerLineEditor.
	 * Bewusst als "Einstellungen" statt nur "Abmelden" betitelt: hier ist der
	 * vorgesehene Sammelplatz für künftige Pro-Kellner-Einstellungen, nicht
	 * nur für diese eine Aktion.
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
</script>

<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<div class="sheet scroll-shadows">
	<h2>Einstellungen</h2>
	<p class="user">Angemeldet als <strong>{session.currentUser ?? '–'}</strong></p>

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

	.field > span {
		display: block;
		margin-bottom: var(--space-2);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.theme-switch {
		display: flex;
		gap: var(--space-2);
	}

	.theme-switch button {
		flex: 1;
		min-height: var(--tap-min);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		font-size: 0.9rem;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.theme-switch button.active {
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
