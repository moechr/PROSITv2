<script lang="ts">
	import { page } from '$app/stores';
	// Nicht auf das Root-Layout verlassen (das könnte selbst die Ursache des
	// Fehlers sein) -- die Tokens direkt hier importieren, damit diese Seite
	// auch dann korrekt aussieht, wenn der Fehler ganz oben passiert ist.
	// Doppelter Import ist unschädlich (CSS-Module werden von Vite dedupliziert).
	import '$lib/styles/tokens.css';

	/**
	 * Bisher gab es diese Datei nicht -- JEDER unabgefangene Fehler (404,
	 * ein Absturz während der Hydration, ein Netzwerkfehler mitten in einem
	 * Seitenwechsel) fiel auf SvelteKits eigene, komplett unformatierte
	 * Standardseite zurück: nur "500" und "Internal Error" als nackter Text,
	 * ohne App-Gestaltung, ohne Erklärung, kein Weg zurück (hands-on
	 * gemeldet mit Screenshot, 2026-08-26: "wenn ich in der verwaltungsseite
	 * einen refresh mache und offline gehe, dann bekomme ich einen 500").
	 *
	 * Verifiziert (2026-08-26): eine unbekannte Route liefert exakt dasselbe
	 * nackte "404 / Not Found" -- kein Sonderfall der Verwaltung oder des
	 * Offline-Falls, sondern eine App-weit fehlende Fehlerseite.
	 *
	 * Bewusst ein **voller Neuladen** (`location.reload()`) statt eines
	 * SvelteKit-`goto()`: Ein Fehler an dieser Stelle bedeutet oft, dass der
	 * Routen-/Modul-Zustand im Browser bereits beschädigt ist (genau der
	 * gemeldete Fall: eine während der Navigation abgebrochene Anfrage) --
	 * ein client-seitiger Sprung reicht dann nicht, es muss wirklich von
	 * vorne geladen werden. Kein Zugriff auf `session`/`catalog` o. Ä. hier:
	 * die könnten selbst Teil des kaputten Zustands sein, diese Seite muss
	 * unabhängig von allem sonst funktionieren.
	 */
	let status = $derived($page.status);
	let message = $derived($page.error?.message ?? '');

	let istNichtGefunden = $derived(status === 404);

	function neuLaden() {
		location.reload();
	}

	function zurZurAnmeldung() {
		location.href = '/';
	}
</script>

<svelte:head>
	<title>PROSIT · {istNichtGefunden ? 'Nicht gefunden' : 'Fehler'}</title>
</svelte:head>

<div class="error-screen">
	<p class="status">{status}</p>
	{#if istNichtGefunden}
		<h1>Seite nicht gefunden</h1>
		<p class="hint">Diese Adresse gibt es nicht (mehr). Vielleicht ein alter Link oder ein Tippfehler.</p>
	{:else}
		<h1>Etwas ist schiefgelaufen</h1>
		<p class="hint">
			Meist reicht ein erneuter Versuch -- v. a. wenn gerade das WLAN geschwächelt hat, während die
			Seite geladen wurde.
		</p>
	{/if}

	<div class="actions">
		<button class="primary" onclick={neuLaden}>Erneut versuchen</button>
		<button class="secondary" onclick={zurZurAnmeldung}>Zurück zur Anmeldung</button>
	</div>

	{#if message}
		<p class="technical">{message}</p>
	{/if}
</div>

<style>
	/* Gleiches Muster wie der Sperrbildschirm in AnsichtSperre.svelte --
	   zentriert, unabhängig von jeder Route/jedem Zustand darstellbar. */
	.error-screen {
		min-height: 100vh;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-3);
		padding: var(--space-4);
		text-align: center;
	}

	.status {
		margin: 0;
		font-size: 3rem;
		font-weight: 800;
		color: var(--color-text-muted);
	}

	h1 {
		margin: 0;
		font-size: 1.3rem;
	}

	.hint {
		margin: 0;
		max-width: 24rem;
		color: var(--color-text-muted);
	}

	.actions {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		width: 100%;
		max-width: 16rem;
		margin-top: var(--space-3);
	}

	.actions button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}

	.primary {
		border: 1px solid transparent;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.secondary {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
	}

	.technical {
		margin: var(--space-4) 0 0;
		max-width: 24rem;
		font-size: 0.78rem;
		color: var(--color-text-muted);
		word-break: break-word;
	}
</style>
