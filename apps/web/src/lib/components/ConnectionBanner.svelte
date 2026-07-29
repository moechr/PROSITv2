<script lang="ts">
	import { catalog } from '$lib/catalog.svelte';
	import { connectionStatus, STUCK_ORDER_WARNING_MS } from '$lib/connectionStatus.svelte';
	import { outbox } from '$lib/outbox/outbox.svelte';

	// Minütlich reicht — hier geht es um Minuten, nicht Sekunden.
	let now = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 15000);
		return () => clearInterval(timer);
	});

	// navigator.onLine erkennt "WLAN weg" zuverlässig, aber nicht "WLAN da, Server tot" —
	// ein Outbox-Eintrag mit echten fehlgeschlagenen Versuchen deckt den zweiten Fall ab.
	let hasFailedAttempt = $derived(outbox.orders.some((o) => o.state === 'wartend' && o.attempts > 0));
	let subtle = $derived(!connectionStatus.online || hasFailedAttempt);
	let severe = $derived(connectionStatus.hasSevereWarning(STUCK_ORDER_WARNING_MS, now));

	let stuckMinutes = $derived.by(() => {
		const age = connectionStatus.oldestStuckOrderAgeMs(now);
		return age === null ? 0 : Math.floor(age / 60000);
	});
</script>

{#if severe}
	<div class="banner severe" role="alert">
		⚠ Eine Bestellung hängt seit {stuckMinutes}&nbsp;Min. fest und ist noch nicht raus — Verbindung prüfen.
	</div>
{:else if subtle}
	<div class="banner subtle" title="Verbindung gerade instabil, wird automatisch weiterversucht">
		! Verbindung instabil
	</div>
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
</style>
