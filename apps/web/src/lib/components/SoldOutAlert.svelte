<script lang="ts">
	import { scrollLock } from '$lib/scrollLock';
	import { outbox } from '$lib/outbox/outbox.svelte';

	/**
	 * Backlog-Idee, hands-on gemeldet (2026-08-08): "wenn beim bestellen etwas
	 * ausgeht oder ein fehler auftritt könnte man auch ein popup zeigen." Eine
	 * `abgelehnt`-Bestellung (mind. eine Position `ausverkauft`, siehe
	 * outbox.svelte.ts) war bisher nur über den passiven Badge/die Chip in
	 * "Meine Bestellungen"/der Tischansicht sichtbar -- an einer belebten
	 * Festtheke leicht zu übersehen. Dieses Popup ergänzt das um eine aktive,
	 * nicht ignorierbare Unterbrechung im Moment der Ablehnung, OHNE die
	 * bestehende passive Anzeige/das bestehende `outbox.dismiss()` zu
	 * ersetzen -- "OK" bestätigt hier nur das Popup selbst (rein lokal, nicht
	 * persistiert), die Bestellung bleibt bis zur bewussten Entscheidung in
	 * der Liste stehen, genau wie vorher.
	 */
	let acknowledged = $state(new Set<string>());

	let pending = $derived(outbox.orders.filter((o) => o.state === 'abgelehnt' && !acknowledged.has(o.id)));
	let current = $derived(pending[0] ?? null);
	let soldOutLines = $derived(current?.lines.filter((l) => l.result === 'ausverkauft') ?? []);

	function acknowledge() {
		if (!current) return;
		acknowledged = new Set(acknowledged).add(current.id);
	}

	async function remove() {
		if (!current) return;
		await outbox.dismiss(current.id);
	}
</script>

{#if current}
	<div class="backdrop" use:scrollLock onclick={acknowledge} role="presentation"></div>
	<div class="alert" role="alertdialog" aria-labelledby="sold-out-title">
		<h2 id="sold-out-title">Leider ausverkauft</h2>
		<p class="table">{current.tableLabel}</p>
		<ul class="lines">
			{#each soldOutLines as line (line.lineId)}
				<li>{line.qty}× {line.name}</li>
			{/each}
		</ul>
		<div class="actions">
			<button class="remove" onclick={remove}>Entfernen</button>
			<button class="ack" onclick={acknowledge}>OK</button>
		</div>
	</div>
{/if}

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.5);
		z-index: 60;
	}

	.alert {
		position: fixed;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		z-index: 61;
		width: min(22rem, calc(100vw - var(--space-6)));
		background: var(--color-surface);
		border-radius: var(--radius);
		padding: var(--space-4);
		box-shadow: 0 12px 32px rgba(0, 0, 0, 0.3);
	}

	h2 {
		margin: 0 0 var(--space-2);
		font-size: 1.1rem;
		color: var(--color-crit);
	}

	.table {
		margin: 0 0 var(--space-3);
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.lines {
		list-style: none;
		margin: 0 0 var(--space-4);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		font-weight: 600;
	}

	.actions {
		display: flex;
		gap: var(--space-2);
	}

	.actions button {
		flex: 1;
		min-height: var(--tap-min);
		border-radius: var(--radius-sm);
		font-weight: 600;
		cursor: pointer;
	}

	.remove {
		border: 1px solid var(--color-border);
		background: none;
		color: var(--color-text-muted);
	}

	.ack {
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}
</style>
