<script lang="ts">
	import { page } from '$app/stores';
	import { catalog } from '$lib/catalog.svelte';
	import { connectionStatus, STUCK_ORDER_WARNING_MS } from '$lib/connectionStatus.svelte';
	import { erklaerungFuer } from '$lib/offlineErklaerung';
	import { outbox } from '$lib/outbox/outbox.svelte';

	// Minütlich reicht — hier geht es um Minuten, nicht Sekunden.
	let now = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 15000);
		return () => clearInterval(timer);
	});

	// navigator.onLine erkennt "WLAN weg" zuverlässig, aber nicht "WLAN da,
	// Server tot" (auf iOS praktisch nie zuverlässig) — der SSE-Kanal ist die
	// echte, eigene Verbindung zum Server und greift sofort, unabhängig davon,
	// ob gerade überhaupt eine Bestellung unterwegs ist. Ein Outbox-Eintrag
	// mit echten fehlgeschlagenen Versuchen bleibt als zusätzliches Signal.
	let hasFailedAttempt = $derived(outbox.orders.some((o) => o.state === 'wartend' && o.attempts > 0));
	let subtle = $derived(!connectionStatus.online || !connectionStatus.sseConnected || hasFailedAttempt);
	let severe = $derived(connectionStatus.hasSevereWarning(STUCK_ORDER_WARNING_MS, now));

	let stuckOrderMinutes = $derived.by(() => {
		const age = connectionStatus.oldestStuckOrderAgeMs(now);
		return age === null ? null : Math.floor(age / 60000);
	});
	let sseDownMinutes = $derived.by(() => {
		const age = connectionStatus.sseDownAgeMs(now);
		return age === null ? null : Math.floor(age / 60000);
	});

	/**
	 * Was der Ausfall in DIESER Ansicht bedeutet (hands-on gewünscht,
	 * 2026-08-13). Vorher stand hier nur "Verbindung instabil" -- das sagt,
	 * was kaputt ist, aber nicht das Entscheidende: dass Weiterarbeiten
	 * vorgesehen ist und welchen Zahlen man gerade nicht glauben darf.
	 *
	 * Zugeklappt, aber die Kurzfassung steht immer da: ein aufgeklappter
	 * Textblock über der Artikelliste wäre am Festabend nach dem dritten Mal
	 * nur noch im Weg.
	 */
	let erklaerung = $derived(erklaerungFuer($page.url.pathname));
	let detailsOffen = $state(false);
</script>

{#if severe}
	<div class="banner severe" role="alert">
		{#if stuckOrderMinutes !== null}
			⚠ Eine Bestellung hängt seit {stuckOrderMinutes}&nbsp;Min. fest und ist noch nicht raus — Verbindung prüfen.
		{:else}
			⚠ Verbindung seit {sseDownMinutes}&nbsp;Min. gestört — Verbindung prüfen.
		{/if}
	</div>
{:else if subtle}
	<div class="banner subtle" title="Verbindung gerade instabil, wird automatisch weiterversucht">
		! Verbindung instabil — {erklaerung.kurz}
	</div>
{/if}

{#if severe || subtle}
	<button
		class="erklaerung-toggle"
		aria-expanded={detailsOffen}
		onclick={() => (detailsOffen = !detailsOffen)}
	>
		{detailsOffen ? 'Erklärung ausblenden' : 'Was heißt das gerade?'}
	</button>

	{#if detailsOffen}
		<div class="erklaerung">
			{#if erklaerung.laeuftWeiter.length > 0}
				<p class="rubrik weiter">Läuft weiter</p>
				<ul>
					{#each erklaerung.laeuftWeiter as satz (satz)}
						<li>{satz}</li>
					{/each}
				</ul>
			{/if}
			{#if erklaerung.evtlVeraltet.length > 0}
				<p class="rubrik alt">Kann veraltet sein</p>
				<ul>
					{#each erklaerung.evtlVeraltet as satz (satz)}
						<li>{satz}</li>
					{/each}
				</ul>
			{/if}
			{#if erklaerung.brauchtVerbindung.length > 0}
				<p class="rubrik wartet">Geht erst wieder mit Verbindung</p>
				<ul>
					{#each erklaerung.brauchtVerbindung as satz (satz)}
						<li>{satz}</li>
					{/each}
				</ul>
			{/if}
			<p class="schluss">Sobald die Verbindung wieder steht, holt sich die App den aktuellen Stand von selbst.</p>
		</div>
	{/if}
{/if}

{#if catalog.stale}
	<div class="banner subtle" title="Speisekarte/Sitzplan konnten beim Start nicht neu geladen werden, letzter bekannter Stand wird angezeigt">
		! Speisekarte evtl. veraltet — wird automatisch aktualisiert
	</div>
{/if}

<style>
	.banner {
		text-align: center;
		font-weight: 600;
		font-size: 0.85rem;
		padding: var(--space-1) var(--space-3);
	}

	.banner.subtle {
		background: var(--color-warn-bg);
		color: var(--color-warn);
	}

	.banner.severe {
		background: var(--color-crit-bg);
		color: var(--color-crit);
		font-size: 0.95rem;
	}

	/* Schmal und unauffällig -- der Weg zur Erklärung, nicht die Erklärung
	   selbst. Volle Breite, damit er auf einem Handy sicher zu treffen ist. */
	.erklaerung-toggle {
		display: block;
		width: 100%;
		padding: var(--space-1) var(--space-3);
		border: none;
		border-bottom: 1px solid var(--color-border);
		background: var(--color-warn-bg);
		color: var(--color-warn);
		font: inherit;
		font-size: 0.8rem;
		font-weight: 600;
		text-decoration: underline;
		cursor: pointer;
	}

	.erklaerung {
		padding: var(--space-3) var(--space-4);
		background: var(--color-surface);
		border-bottom: 1px solid var(--color-border);
		font-size: 0.85rem;
	}

	.rubrik {
		margin: 0 0 var(--space-1);
		font-weight: 700;
	}

	.rubrik:not(:first-child) {
		margin-top: var(--space-3);
	}

	/* Farbe trägt hier Bedeutung, deshalb zusätzlich als Wort ausgeschrieben --
	   im Zelt bei Sonne ist die Farbe allein nicht verlässlich. */
	.rubrik.weiter {
		color: var(--color-ok);
	}

	.rubrik.alt {
		color: var(--color-warn);
	}

	.rubrik.wartet {
		color: var(--color-crit);
	}

	.erklaerung ul {
		margin: 0;
		padding-left: var(--space-4);
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}

	.schluss {
		margin: var(--space-3) 0 0;
		color: var(--color-text-muted);
	}
</style>
