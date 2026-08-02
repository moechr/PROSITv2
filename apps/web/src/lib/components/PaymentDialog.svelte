<script lang="ts">
	import { fetchTableBill, payTable, type TableBill } from '$lib/orderstate/api';
	import { scrollLock } from '$lib/scrollLock';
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
			keepAsTip = false;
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

	/**
	 * Gleiche Artikel (Name + Preis) zu einer Zeile zusammengefasst -- welche
	 * konkrete `order_lines`-Zeile das ist, ist für die Abrechnung irrelevant
	 * (Nutzerfeedback: "hat ja nichts mit der Bestellung zu tun"). Die
	 * Auswahl selbst bleibt weiterhin pro `lineId` gespeichert (das braucht
	 * die API so), Antippen einer Gruppe befüllt/leert einfach die
	 * zugehörigen Zeilen der Reihe nach (FIFO beim Erhöhen, in umgekehrter
	 * Reihenfolge beim Verringern, damit ein Antippen-Fehler sich einfach
	 * rückgängig machen lässt).
	 */
	interface BillGroup {
		key: string;
		name: string;
		unitPrice: number;
		lineIds: string[];
		totalOpenQty: number;
	}
	let groups = $derived.by((): BillGroup[] => {
		if (!bill) return [];
		const byKey = new Map<string, BillGroup>();
		for (const line of bill.lines) {
			const key = `${line.name}__${line.unitPrice}`;
			let group = byKey.get(key);
			if (!group) {
				group = { key, name: line.name, unitPrice: line.unitPrice, lineIds: [], totalOpenQty: 0 };
				byKey.set(key, group);
			}
			group.lineIds.push(line.lineId);
			group.totalOpenQty += line.openQty;
		}
		return [...byKey.values()];
	});
	let openQtyByLine = $derived.by(() => new Map(bill?.lines.map((l) => [l.lineId, l.openQty]) ?? []));

	function groupSelectedCount(group: BillGroup): number {
		return group.lineIds.reduce((sum, id) => sum + (selected[id] ?? 0), 0);
	}

	function incrementGroup(group: BillGroup) {
		for (const lineId of group.lineIds) {
			const openQty = openQtyByLine.get(lineId) ?? 0;
			const current = selected[lineId] ?? 0;
			if (current < openQty) {
				selected = { ...selected, [lineId]: current + 1 };
				return;
			}
		}
	}

	function decrementGroup(group: BillGroup) {
		for (let i = group.lineIds.length - 1; i >= 0; i--) {
			const lineId = group.lineIds[i];
			const current = selected[lineId] ?? 0;
			if (current > 0) {
				selected = { ...selected, [lineId]: current - 1 };
				return;
			}
		}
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

	/**
	 * Schnellvorschläge fürs "erhalten"-Feld — echte Scheinwerte (Bassist-
	 * Vorbild S.23: dort eine eigene Barzahlungs-Ansicht mit Schein-Buttons,
	 * hier bewusst dieselbe eine "Erhalten"-Eingabe wie beim Trinkgeld
	 * weiterverwendet, kein separater Kassenmodus). Erste Version rundete
	 * stattdessen nur auf den nächsten 1/5/10er — ergab Vorschläge wie
	 * "195 €", die kein Gast je tatsächlich in der Hand hätte.
	 */
	const BANKNOTES = [5, 10, 20, 50, 100, 200, 500];
	function billSuggestions(total: number): number[] {
		if (total <= 0) return [];
		const notes = BANKNOTES.filter((n) => n >= total);
		if (notes.length > 0) return notes.slice(0, 3);
		// Größer als der größte Schein (500 €) -- fällt zurück auf den nächsten Hunderter.
		return [Math.ceil(total / 100) * 100];
	}

	/** Angelehnt an die echten Euro-Scheinfarben — auf einen Blick als "das ist ein Schein" erkennbar, nicht nur eine Zahl. */
	const NOTE_COLORS: Record<number, string> = {
		5: '#8c8c8c',
		10: '#b3352b',
		20: '#1c5aa8',
		50: '#e07b1e',
		100: '#2e7d46',
		200: '#c9a520',
		500: '#7b3fa0'
	};
	function noteColor(amount: number): string {
		return NOTE_COLORS[amount] ?? '#4a5568';
	}

	let givenAmount = $derived.by(() => {
		const parsed = parseFloat(givenText.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : null;
	});
	/**
	 * Die Differenz "erhalten minus Rechnung" ist in erster Linie Rückgeld,
	 * das an den Gast zurückgeht -- nicht automatisch Trinkgeld (Nutzerkorrektur:
	 * die ursprüngliche Version hat das immer als Trinkgeld gebucht). Nur wenn
	 * die Bedienung explizit ankreuzt, dass der Gast das Rückgeld dagelassen
	 * hat, wird daraus tatsächlich gebuchtes Trinkgeld.
	 */
	let keepAsTip = $state(false);
	let difference = $derived(
		givenAmount !== null ? Math.max(0, Math.round((givenAmount - selectedTotal) * 100) / 100) : 0
	);
	let givenTooLow = $derived(givenAmount !== null && givenAmount < selectedTotal);

	async function confirm() {
		if (!bill || !hasSelection || givenTooLow) return;
		const lines = bill.lines
			.filter((l) => (selected[l.lineId] ?? 0) > 0)
			.map((l) => ({ lineId: l.lineId, qty: selected[l.lineId] }));
		paying = true;
		error = '';
		try {
			await payTable(tableId, lines, keepAsTip ? difference : 0, session.currentUser);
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

<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<div class="sheet">
	<div class="scroll-area scroll-shadows">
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
				<p class="tap-hint">Position antippen, um sie zur Abrechnung hinzuzufügen.</p>
				<ul class="lines">
					{#each groups as group (group.key)}
						{@const count = groupSelectedCount(group)}
						<li class="line" class:selected={count > 0}>
							<button class="line-tap" onclick={() => incrementGroup(group)}>
								<span class="check" aria-hidden="true">
									{#if count > 0}
										<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
											<path d="M4 12l5 5L20 6" />
										</svg>
									{/if}
								</span>
								<span class="qty-name">
									{#if count > 0 && count < group.totalOpenQty}
										{count}/{group.totalOpenQty}×
									{:else}
										{group.totalOpenQty}×
									{/if}
									{group.name}
								</span>
								<span class="amount">
									{(count > 0 ? count * group.unitPrice : group.totalOpenQty * group.unitPrice).toFixed(2)}&nbsp;€
								</span>
							</button>
							{#if count > 0}
								<button
									class="line-minus"
									onclick={() => decrementGroup(group)}
									aria-label="Eine Einheit von {group.name} aus der Abrechnung entfernen"
								>
									&minus;
								</button>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
	</div>

	<!-- Bewusst außerhalb von .scroll-area: Summe, Erhalten-Eingabe und der
	     Bestätigen-Button sollen beim Scrollen durch eine lange Positionsliste
	     immer sichtbar bleiben (Nutzerfeedback), damit der ausgewählte Betrag
	     nie aus dem Blick gerät. -->
	{#if bill && bill.lines.length > 0}
		<div class="footer">
			<button class="total" onclick={toggleAll}>
				<span>{isFullSelection ? 'Alles abwählen' : hasSelection ? 'Teilbetrag · alles auswählen' : 'Alles auswählen'}</span>
				<span>{selectedTotal.toFixed(2)}&nbsp;€</span>
			</button>

			<!-- Eingabe und Scheinauswahl in einer Zeile statt zwei (Nutzerfeedback:
			     Platz sparen) -- das Feld nimmt den Rest der Breite, die Scheine
			     bleiben klein und fest daneben. -->
			<div class="erhalten-row">
				<input
					type="text"
					inputmode="decimal"
					bind:value={givenText}
					placeholder={selectedTotal.toFixed(2)}
					aria-label="Erhalten"
				/>
				{#if billSuggestions(selectedTotal).length > 0}
					<div class="suggestions">
						{#each billSuggestions(selectedTotal) as amount (amount)}
							<button
								class="note-chip"
								style="--note-color: {noteColor(amount)}"
								onclick={() => (givenText = amount.toFixed(2))}
							>
								<span class="note-value">{amount}</span>
								<span class="note-currency">€</span>
							</button>
						{/each}
					</div>
				{/if}
			</div>
			<!-- Fester Platzhalter, immer gerendert (auch leer): ohne das hier
			     reservierte Mindesthöhe sprang der Bestätigen-Button beim Tippen im
			     "Erhalten"-Feld ständig auf/ab, sobald der Rückgeldbereich erschien
			     oder verschwand -- störend im produktiven Einsatz (Nutzerfeedback). -->
			<div class="change-area">
				{#if givenTooLow}
					<p class="error">Erhaltener Betrag ist niedriger als {isFullSelection ? 'die Gesamtsumme' : 'der Teilbetrag'}.</p>
				{:else if difference > 0}
					<p class="change" class:tip={keepAsTip}>
						{keepAsTip ? 'Trinkgeld' : 'Rückgeld'}: {difference.toFixed(2)}&nbsp;€
					</p>
					<label class="tip-toggle">
						<input type="checkbox" bind:checked={keepAsTip} />
						Gast lässt das Rückgeld als Trinkgeld da
					</label>
				{/if}
			</div>
		</div>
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

	/* Flex-Spalte statt eines einzigen scrollenden Blocks: nur .scroll-area
	   (die Positionsliste) scrollt, Summe/Erhalten/Bestätigen-Button bleiben
	   immer sichtbar (Nutzerfeedback) -- der ausgewählte Betrag soll beim
	   Durchscrollen einer langen Liste nie aus dem Blick geraten. */
	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		max-height: 85vh;
		display: flex;
		flex-direction: column;
		background: var(--color-surface);
		border-radius: var(--radius) var(--radius) 0 0;
		padding: var(--space-5) var(--space-4) var(--space-4);
		box-shadow: 0 -4px 20px rgb(0 0 0 / 15%);
		z-index: 41;
	}

	.scroll-area {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
	}

	.footer {
		flex-shrink: 0;
		padding-top: var(--space-3);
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

	/* Zeile = Tap-Fläche (Menge erhöhen) + eigener Minus-Button (Menge
	   verringern) -- getrennte Tap-Ziele statt einer einzigen Fläche, die
	   zyklisch durchschaltet, war Nutzerfeedback: "ganz klar sichtbar werden,
	   welcher Artikel zur Abrechnung dazu kommt" ließ sich damit eindeutiger
	   lösen als mit reiner Farbgebung. */
	.line {
		display: flex;
		align-items: stretch;
		gap: var(--space-2);
	}

	.line-tap {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex: 1;
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		font-size: 0.95rem;
		text-align: left;
		cursor: pointer;
	}

	/* Deutlich sichtbarer Unterschied ausgewählt/nicht: Rahmen, Hintergrund,
	   Fettung UND ein Häkchen -- nicht nur ein Farbton, der leicht übersehen
	   werden kann. */
	.line.selected .line-tap {
		border: 2px solid var(--color-accent);
		background: var(--color-accent-soft);
		color: var(--color-text);
		font-weight: 600;
	}

	.check {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 1.2em;
		height: 1.2em;
		border-radius: 999px;
		border: 2px solid var(--color-border);
		color: var(--color-accent-contrast);
	}

	.line.selected .check {
		border-color: var(--color-accent);
		background: var(--color-accent);
	}

	.qty-name {
		flex: 1;
	}

	.amount {
		flex-shrink: 0;
		font-weight: 600;
	}

	/* Hervorhebung erst bei Auswahl -- der Preis selbst ist immer sichtbar
	   (auch unausgewählt, s. Template), nur die Betonung ändert sich. */
	.line.selected .amount {
		color: var(--color-accent);
		font-size: 1.05rem;
	}

	.line-minus {
		flex-shrink: 0;
		width: var(--tap-min);
		min-height: var(--tap-min);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-crit);
		background: var(--color-crit-bg);
		color: var(--color-crit);
		font-size: 1.3rem;
		font-weight: 700;
		line-height: 1;
		cursor: pointer;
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

	.erhalten-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-bottom: var(--space-2);
	}

	.erhalten-row input {
		flex: 1;
		min-width: 0;
		min-height: var(--tap-min);
		font-size: 1.05rem;
		font-weight: 500;
		color: var(--color-text);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
	}

	.suggestions {
		flex-shrink: 0;
		display: flex;
		gap: var(--space-2);
	}

	/* Klein abgebildeter Schein statt einer reinen Textschaltfläche (Nutzer-
	   feedback) -- Seitenverhältnis/Farbe lehnen sich an echte Euro-Scheine
	   an, damit auf einen Blick klar ist "das ist ein Geldschein", nicht nur
	   eine beliebige Zahl. */
	.note-chip {
		flex-shrink: 0;
		width: 3rem;
		aspect-ratio: 2 / 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		border-radius: 4px;
		border: 1px solid rgb(0 0 0 / 20%);
		background: var(--note-color);
		color: white;
		cursor: pointer;
	}

	.note-value {
		font-weight: 700;
		font-size: 0.8rem;
		line-height: 1.1;
	}

	.note-currency {
		font-size: 0.55rem;
		opacity: 0.85;
	}

	/* Feste Mindesthöhe für zwei Zeilen (Rückgeld/Trinkgeld-Text + Checkbox-
	   Zeile) -- bleibt leer, aber gleich hoch, wenn (noch) nichts einzutragen
	   ist, damit der Bestätigen-Button darunter nicht ständig springt. */
	.change-area {
		min-height: 3.4em;
	}

	.change {
		margin: 0 0 var(--space-1);
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.change.tip {
		color: var(--color-ok);
	}

	.tip-toggle {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: 0.85rem;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.tip-toggle input {
		flex-shrink: 0;
		width: 1.2em;
		height: 1.2em;
	}

	.actions {
		flex-shrink: 0;
		display: flex;
		gap: var(--space-2);
		padding-top: var(--space-2);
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
