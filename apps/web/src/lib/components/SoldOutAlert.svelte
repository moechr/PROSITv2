<script lang="ts">
	import { t, tischName } from '$lib/i18n/index.svelte';
	import ErsatzSheet from './ErsatzSheet.svelte';
	import type { Product } from '$lib/catalog.svelte';
	import { bucheErsatz } from '$lib/ersatz';
	import { friendlyError } from '$lib/friendlyError';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import type { OrderLine } from '$lib/outbox/types';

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

	/**
	 * "Entfernen" und "OK" räumten bisher nur die Meldung weg -- das eigentliche
	 * Problem stand danach weiter am Tisch (hands-on gemeldet, 2026-08-13: "die
	 * ausverkauft meldung sollte anstelle entfernen und ok noch eine bessere
	 * option der resolution des problems haben"). Der Ersatz gehört genau
	 * hierhin: im Moment der Ablehnung steht die Bedienung noch beim Gast und
	 * kann ihn fragen.
	 */
	let ersatzFuer = $state<{ orderId: string; line: OrderLine } | null>(null);
	let ersatzBusy = $state(false);
	let hinweis = $state<string | null>(null);

	async function waehleErsatz(product: Product) {
		if (!ersatzFuer) return;
		ersatzBusy = true;
		hinweis = null;
		const ergebnis = await bucheErsatz(ersatzFuer.orderId, ersatzFuer.line, product);
		ersatzBusy = false;
		if (ergebnis.ok) {
			ersatzFuer = null;
			return;
		}
		hinweis =
			ergebnis.grund === 'ausverkauft'
				? t('tisch.ebenfallsAusverkauft', { name: ergebnis.produktName })
				: friendlyError(ergebnis.fehler, t('ausverkauft.ersatzFehler'));
	}
</script>

<!-- Während der Ersatz gewählt wird, tritt die Meldung beiseite: zwei
     übereinanderliegende Ebenen mit eigenem Hintergrund sind auf einem Handy
     nicht mehr bedienbar (die obere lag im Test hinter der unteren). Die
     Meldung kommt von selbst zurück, wenn die Auswahl abgebrochen wird --
     erledigt ist sie erst mit einer Entscheidung. -->
{#if current && !ersatzFuer}
	<div class="modal-root" use:modal={{ onClose: acknowledge }}>
	<div class="backdrop" use:scrollLock onclick={acknowledge} role="presentation"></div>
	<div class="alert" role="alertdialog" aria-labelledby="sold-out-title">
		<h2 id="sold-out-title">{t('ausverkauft.titel')}</h2>
		<p class="table">{tischName(current.tableLabel)}</p>
		<ul class="lines">
			{#each soldOutLines as line (line.lineId)}
				<li>
					<span>{line.qty}× {line.name}</span>
					<button
						class="ersatz"
						disabled={ersatzBusy}
						onclick={() => ((ersatzFuer = { orderId: current!.id, line }), (hinweis = null))}
					>
						{t('ausverkauft.ersatzWaehlen')}
					</button>
				</li>
			{/each}
		</ul>
		{#if hinweis}
			<p class="hinweis">{hinweis}</p>
		{/if}
		<div class="actions">
			<button class="remove" onclick={remove}>{t('ausverkauft.ersatzlos')}</button>
			<!-- Nicht "OK": es ist nichts in Ordnung. Die Bestellung bleibt mit
			     Warnung in "Meine Bestellungen" stehen, bis jemand entscheidet. -->
			<button class="ack" onclick={acknowledge}>{t('ausverkauft.spaeter')}</button>
		</div>
		<p class="footnote">{t('ausverkauft.fussnote')}</p>
	</div>
	</div>
{/if}

{#if ersatzFuer}
	<ErsatzSheet
		ersetzt={{ name: ersatzFuer.line.name, productId: ersatzFuer.line.productId }}
		busy={ersatzBusy}
		onPick={waehleErsatz}
		onClose={() => (ersatzFuer = null)}
	/>
{/if}

<style>
	/* Der Ersatz steht bei der Position, nicht unten bei den Knöpfen: bei
	   mehreren ausverkauften Positionen muss klar sein, für welche man
	   gerade etwas anderes wählt. */
	.lines li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.ersatz {
		flex-shrink: 0;
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid transparent;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font: inherit;
		font-size: 0.82rem;
		font-weight: 700;
		cursor: pointer;
	}

	.hinweis {
		margin: 0 0 var(--space-3);
		color: var(--color-crit);
		font-size: 0.85rem;
		font-weight: 600;
	}

	.footnote {
		margin: var(--space-3) 0 0;
		font-size: 0.75rem;
		color: var(--color-text-muted);
	}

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
		margin: 0 0 var(--space-3);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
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
