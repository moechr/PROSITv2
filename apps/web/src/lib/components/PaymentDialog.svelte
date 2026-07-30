<script lang="ts">
	import { fetchTableBill, payTable, type TableBill } from '$lib/orderstate/api';
	import { session } from '$lib/session.svelte';
	import { subscribeToEvents } from '$lib/sse';

	/**
	 * Zahldialog (Ebene 1), überarbeitet nach dem Bassist-Vorbild (Manual
	 * S.20-25) für Tempo: Positionen antippen wählt Mengen aus. Standard ist
	 * bewusst **nichts** vorausgewählt (0,00 € pro Zeile) — ein vorausgefüllter
	 * Betrag, der auch längst liegengebliebene fremde Positionen mitzählt,
	 * wäre ein unerklärter Eurobetrag über dem Bestätigen-Button. Für den
	 * häufigsten Fall (ganze Rechnung auf einmal) reicht trotzdem ein Tap: auf
	 * die Summenzeile ("Alles auswählen") statt auf jede Position einzeln.
	 * Wer nur einen Teilbetrag kassiert (getrennt zahlende Gäste am selben
	 * Tisch), tippt stattdessen einzelne Positionen hoch; der Dialog bleibt
	 * danach offen für die nächste Runde, bis nichts mehr offen ist.
	 * Trinkgeld optional über "erhalten" (Differenz zum ausgewählten Betrag).
	 * Weiterhin kein Kassenbuch, keine Zahlungsarten-Matrix (siehe
	 * docs/architecture.md).
	 * Zwei Aufrufstellen teilen sich diese eine Komponente: manuell aus der
	 * Bestellstatus-Ansicht heraus (Standard-Tab-Modus) und automatisch direkt
	 * nach dem Senden bei Tischen mit `billingMode = 'sofort'`
	 * (`tables/[id]/+page.svelte`).
	 */
	let { tableId, onClose, onPaid }: { tableId: string; onClose: () => void; onPaid: () => void } = $props();

	let bill = $state<TableBill | null>(null);
	/** Ausgewählte Menge je Zeile, die jetzt kassiert werden soll. */
	let selected = $state<Record<string, number>>({});
	let givenText = $state('');
	let loading = $state(true);
	let paying = $state(false);
	let error = $state('');

	// `loading` blendet nur den allerersten Ladevorgang ein — ein SSE-getriebenes
	// Nachladen (siehe unten) soll die schon sichtbare Rechnung nicht jedes Mal
	// kurz durch "Lade Rechnung …" ersetzen, das würde bei Sofortabrechnung
	// (häufige Refreshes direkt nach dem Öffnen) nur flackern.
	async function load() {
		if (!bill) loading = true;
		error = '';
		try {
			const fresh = await fetchTableBill(tableId);
			bill = fresh;
			// Standard: nichts vorausgewählt -- s. Kommentar oben.
			selected = Object.fromEntries(fresh.lines.map((l) => [l.lineId, 0]));
			givenText = '';
		} catch (err) {
			error = err instanceof Error ? err.message : 'Rechnung konnte nicht geladen werden.';
		} finally {
			loading = false;
		}
	}
	load();

	// Bei Sofortabrechnung poppt dieser Dialog direkt nach dem Senden auf, oft
	// bevor die outbox-first gebuchte Position überhaupt serverseitig gelandet
	// ist (Ebene 1: nicht-blockierend). Statt darauf zu warten, aktualisiert
	// sich die Rechnung einfach automatisch, sobald das zugehörige
	// "orders"-Event eintrifft — normalerweise nur der Bruchteil einer
	// Sekunde, den die Bedienung ohnehin bräuchte, um überhaupt hinzusehen.
	$effect(() =>
		subscribeToEvents((event) => {
			if (event.type === 'orders' && !paying) load();
		})
	);

	/** Tippen zyklisch: 0 -> 1 -> ... -> openQty -> 0 (Bassist-Vorbild S.21: "einfach weiter tippen"). */
	function cycleLine(lineId: string, openQty: number) {
		const current = selected[lineId] ?? 0;
		selected = { ...selected, [lineId]: (current + 1) % (openQty + 1) };
	}

	let selectedTotal = $derived(
		bill ? bill.lines.reduce((sum, l) => sum + (selected[l.lineId] ?? 0) * l.unitPrice, 0) : 0
	);
	let isFullSelection = $derived(bill ? bill.lines.every((l) => (selected[l.lineId] ?? 0) === l.openQty) : false);
	let hasSelection = $derived(selectedTotal > 0);

	/** Ein Tap auf die Summenzeile wählt alles aus (schnellster Weg zur ganzen Rechnung) bzw. wieder ab. */
	function toggleAll() {
		if (!bill) return;
		selected = Object.fromEntries(bill.lines.map((l) => [l.lineId, isFullSelection ? 0 : l.openQty]));
	}

	/** Rundungsvorschläge fürs "erhalten"-Feld — ein Tap füllt es, statt tippen zu müssen. */
	function roundSuggestions(total: number): number[] {
		if (total <= 0) return [];
		const next = (step: number) => Math.ceil(total / step) * step;
		return [...new Set([next(1), next(5), next(10)])].filter((v) => v > total);
	}

	let givenAmount = $derived.by(() => {
		const parsed = parseFloat(givenText.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : null;
	});
	let tip = $derived(givenAmount !== null ? Math.max(0, Math.round((givenAmount - selectedTotal) * 100) / 100) : 0);
	let givenTooLow = $derived(givenAmount !== null && givenAmount < selectedTotal);

	async function confirm() {
		if (!bill || !hasSelection || givenTooLow) return;
		const lines = bill.lines
			.filter((l) => (selected[l.lineId] ?? 0) > 0)
			.map((l) => ({ lineId: l.lineId, qty: selected[l.lineId] }));
		paying = true;
		error = '';
		try {
			await payTable(tableId, lines, tip, session.currentUser);
			onPaid();
			await load();
			// Alles bezahlt -> wie im Vorbild automatisch zurück zum Sitzplan
			// (hier: Dialog schließen). Zahlt nur ein Gast seinen Teil, bleibt der
			// Dialog für die nächste Runde offen (Rest ist noch da).
			if (!bill || bill.lines.length === 0) onClose();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Bezahlen fehlgeschlagen.';
		} finally {
			paying = false;
		}
	}
</script>

<div class="backdrop" onclick={onClose} role="presentation"></div>
<div class="sheet">
	<h2>Bezahlen</h2>

	{#if loading}
		<p class="hint">Lade Rechnung …</p>
	{:else if error}
		<p class="error">{error}</p>
	{/if}

	{#if bill}
		{#if bill.lines.length === 0}
			<p class="hint">Keine offenen, unbezahlten Positionen an diesem Tisch.</p>
		{:else}
			<p class="tap-hint">Position oder Summenzeile antippen, um auszuwählen, was jetzt kassiert wird.</p>
			<ul class="lines">
				{#each bill.lines as line (line.lineId)}
					{@const count = selected[line.lineId] ?? 0}
					<li>
						<button
							class="line-tap"
							class:none={count === 0}
							onclick={() => cycleLine(line.lineId, line.openQty)}
						>
							<span class="qty-name">
								{#if count > 0 && count < line.openQty}
									{count}/{line.openQty}×
								{:else}
									{line.openQty}×
								{/if}
								{line.name}
							</span>
							<span class="amount">{(count * line.unitPrice).toFixed(2)}&nbsp;€</span>
						</button>
					</li>
				{/each}
			</ul>

			<button class="total" onclick={toggleAll}>
				<span>{isFullSelection ? 'Alles abwählen' : hasSelection ? 'Teilbetrag · alles auswählen' : 'Alles auswählen'}</span>
				<span>{selectedTotal.toFixed(2)}&nbsp;€</span>
			</button>

			<label class="field">
				<span>Erhalten (für Trinkgeld, optional)</span>
				<input type="text" inputmode="decimal" bind:value={givenText} placeholder={selectedTotal.toFixed(2)} />
			</label>
			{#if roundSuggestions(selectedTotal).length > 0}
				<div class="suggestions">
					{#each roundSuggestions(selectedTotal) as amount (amount)}
						<button class="chip" onclick={() => (givenText = amount.toFixed(2))}>{amount.toFixed(2)}&nbsp;€</button>
					{/each}
				</div>
			{/if}
			{#if givenTooLow}
				<p class="error">Erhaltener Betrag ist niedriger als {isFullSelection ? 'die Gesamtsumme' : 'der Teilbetrag'}.</p>
			{:else if tip > 0}
				<p class="tip">Trinkgeld: {tip.toFixed(2)}&nbsp;€</p>
			{/if}
		{/if}
	{/if}

	<div class="actions">
		<button class="cancel" onclick={onClose} disabled={paying}>Schließen</button>
		{#if bill && bill.lines.length > 0}
			<button class="confirm" onclick={confirm} disabled={paying || !hasSelection || givenTooLow}>
				{paying ? 'Wird gebucht …' : 'Als bezahlt markieren'}
			</button>
		{/if}
	</div>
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
		max-height: 85vh;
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

	.hint {
		color: var(--color-text-muted);
	}

	.tap-hint {
		margin: 0 0 var(--space-2);
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.lines {
		list-style: none;
		margin: 0 0 var(--space-3);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.line-tap {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: var(--space-3);
		width: 100%;
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-accent-soft);
		font-size: 0.95rem;
		text-align: left;
		cursor: pointer;
	}

	.line-tap.none {
		background: var(--color-surface);
		color: var(--color-text-muted);
	}

	.total {
		display: flex;
		justify-content: space-between;
		align-items: center;
		width: 100%;
		margin: 0 0 var(--space-3);
		padding: var(--space-2) 0 var(--space-3);
		border: none;
		border-top: 1px solid var(--color-border);
		border-radius: 0;
		background: none;
		color: inherit;
		font-weight: 700;
		font-size: 1.3rem;
		cursor: pointer;
	}

	.total span:first-child {
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		text-align: left;
		margin-bottom: var(--space-2);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.field input {
		min-height: var(--tap-min);
		font-size: 1.05rem;
		font-weight: 500;
		color: var(--color-text);
		text-transform: none;
		letter-spacing: normal;
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
	}

	.suggestions {
		display: flex;
		gap: var(--space-2);
		margin-bottom: var(--space-3);
	}

	.chip {
		flex: 1;
		text-align: center;
		padding: var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font-weight: 600;
		font-size: 0.9rem;
		cursor: pointer;
	}

	.tip {
		margin: 0 0 var(--space-3);
		font-weight: 600;
		color: var(--color-ok);
	}

	.actions {
		display: flex;
		gap: var(--space-2);
	}

	.actions button {
		flex: 1;
		min-height: var(--tap-min);
		border-radius: var(--radius);
		font-weight: 600;
		font-size: 0.95rem;
		cursor: pointer;
		padding: 0 var(--space-2);
	}

	.actions button:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.cancel {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
	}

	.confirm {
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}
</style>
