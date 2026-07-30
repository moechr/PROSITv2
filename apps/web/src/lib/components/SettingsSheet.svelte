<script lang="ts">
	import { goto } from '$app/navigation';
	import { session } from '$lib/session.svelte';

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
</script>

<div class="backdrop" onclick={onClose} role="presentation"></div>
<div class="sheet">
	<h2>Einstellungen</h2>
	<p class="user">Angemeldet als <strong>{session.currentUser ?? '–'}</strong></p>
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
		background: var(--color-surface);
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
