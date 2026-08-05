<script lang="ts">
	import ServerLineEditor from '$lib/components/ServerLineEditor.svelte';
	import StatusChip from '$lib/components/StatusChip.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { clockSync } from '$lib/clockSync.svelte';
	import { connectionStatus } from '$lib/connectionStatus.svelte';
	import {
		compareByUrgency,
		compareOrdersByNewest,
		isBeforeRelease,
		overallStatus,
		shortLineId,
		statusLabel,
		statusVariant,
		formatWaitTime,
		waitMinutes,
		type ServerLine,
		type ServerOrder
	} from '$lib/orderstate/orderStatus';
	import { session } from '$lib/session.svelte';

	let {
		orders,
		onCancel,
		onEdit,
		showFilter = true,
		showTable = false,
		emptyMessage = 'Für diesen Tisch ist noch nichts bestellt.',
		mayChangePrice = true
	}: {
		orders: ServerOrder[];
		onCancel: (lineId: string) => void;
		onEdit: (lineId: string, edit: { note: string | null; priceOverride: number | null }) => void;
		/** Aus/an je nach Kontext: in "Meine Bestellungen" sind ohnehin schon alle Bestellungen die eigenen — der Filter wäre dort ein wirkungsloses Bedienelement. */
		showFilter?: boolean;
		/** Tischname statt Kellnername in der Kopfzeile — in einer tischübergreifenden Ansicht ist der Tisch die relevante Zusatzinfo, nicht "ich selbst". */
		showTable?: boolean;
		emptyMessage?: string;
		/** TODO: aus Rolle/Berechtigung ableiten (OrderSprinter-Äquivalent `rightchangeprice`), siehe cart.ts. */
		mayChangePrice?: boolean;
	} = $props();

	// Sekündlich neu rendern, damit die Wartezeit-Anzeige und der
	// Änderungsfenster-Hinweis mitlaufen. clockSync.now() statt Date.now():
	// eine nachgehende Geräteuhr zeigte den "bearbeiten"-Button sonst länger
	// an, als das Fenster serverseitig tatsächlich noch offen war (echter
	// hands-on gemeldeter Fall, siehe clockSync.ts).
	let now = $state(clockSync.now());
	$effect(() => {
		const timer = setInterval(() => (now = clockSync.now()), 1000);
		return () => clearInterval(timer);
	});

	/** Ohne Sekunden — die Zeitleiste ist jetzt immer sichtbar und soll auf einen Blick lesbar bleiben, nicht wie eine Log-Zeile aussehen. */
	function formatTimeShort(ts: number) {
		return new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
	}

	function orderTime(order: ServerOrder) {
		return new Date(order.createdAt).toLocaleTimeString('de-DE', {
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	let filter = $state<'alle' | 'meine'>('alle');
	// Bestellungen: neueste zuerst, dann chronologisch absteigend (siehe
	// compareOrdersByNewest). Positionen innerhalb einer Bestellung bleiben
	// dringlichkeitssortiert (sortedLines) — das betrifft eine andere Frage
	// ("was zuerst tun") als "wo steht die Bestellung in der Liste".
	let visibleOrders = $derived(
		[...(filter === 'alle' || !showFilter ? orders : orders.filter((o) => o.waiterName === session.currentUser))].sort(
			compareOrdersByNewest
		)
	);

	/**
	 * Zusätzlicher Status-Filter (hands-on gemeldet, 2026-08-05): "in Arbeit"
	 * bündelt offen+in_arbeit (noch nicht abholbereit), "fertig" bündelt
	 * fertig+serviert+storniert (nicht mehr aktiv zu bearbeiten) -- dieselbe
	 * Zweiteilung, die `editHint()`/`.line.done` unten schon für "bearbeitbar
	 * vs. abgeschlossen" verwenden. Bewusst nur diese zwei Gruppen statt aller
	 * fünf Rohstati einzeln -- "ist es fertig oder nicht" ist die Frage, die
	 * die Bedienung am Tisch tatsächlich schnell beantwortet haben will.
	 * Filtert Zeilen aus, keine ganzen Bestellungen -- eine Bestellung mit
	 * gemischtem Status bleibt mit ihren passenden Zeilen sichtbar.
	 */
	let statusFilter = $state<'alle' | 'offen' | 'fertig'>('alle');
	function matchesStatusFilter(line: ServerLine): boolean {
		if (statusFilter === 'alle') return true;
		const isDone = line.status === 'fertig' || line.status === 'serviert' || line.status === 'storniert';
		return statusFilter === 'fertig' ? isDone : !isDone;
	}

	function sortedLines(order: ServerOrder) {
		return [...order.lines].filter(matchesStatusFilter).sort(compareByUrgency);
	}

	/** Bestellungen, die nach dem Status-Filter keine einzige passende Zeile mehr haben, verschwinden ganz -- kein leerer Kartenrahmen ohne Inhalt. */
	let filteredOrders = $derived(visibleOrders.filter((order) => order.lines.some(matchesStatusFilter)));

	// "Leer" und "gerade nicht ladbar" sehen für die Bedienung sonst gleich
	// aus (Backlog: Gast fragt nach Bestellstatus, Antwort könnte auf
	// veralteten Daten beruhen, ohne dass das sichtbar wäre). Betrifft nur
	// den Fall "gar keine Bestellungen bekannt" -- ein leeres Ergebnis vom
	// "Nur meine"-Filter bei vorhandenen Daten ist nicht ambig.
	let connectionUnstable = $derived(!connectionStatus.online || !connectionStatus.sseConnected);

	/**
	 * Geschätzte Zubereitungsdauer (Ebene 7, Modell in docs/architecture.md
	 * skizziert) -- bewusst nur der rohe gleitende Mittelwert je Produkt
	 * ("dauert normalerweise ~X Min"), keine warteschlangen-bewusste
	 * Hochrechnung ("noch X Min für dich") -- letzteres ist als Verfeinerung
	 * explizit zurückgestellt, siehe dortige Notiz. Nur für noch nicht
	 * fertige Positionen sinnvoll.
	 */
	function estimatedPrepText(line: ServerLine): string | null {
		if (line.status === 'fertig' || line.status === 'serviert' || line.status === 'storniert') return null;
		const seconds = catalog.productById(line.productId)?.avgPrepSeconds;
		if (seconds == null) return null;
		return `dauert normalerweise ~${Math.max(1, Math.round(seconds / 60))} Min`;
	}

	/**
	 * Sicherheitsabfrage vor jedem Stornieren (hands-on gemeldet, 2026-08-06:
	 * "das Stornieren soll immer eine Sicherheitsabfrage beinhalten") -- ein
	 * Storno gibt ggf. bereits reservierten Bestand zurück und ist an der
	 * Station sichtbar (Ebene 1: "ein Storno verschwindet nie kommentarlos"),
	 * ein Fehltipp soll das nicht ungefragt auslösen können.
	 */
	function confirmCancel(line: ServerLine) {
		if (confirm(`${line.qty}× "${line.name}" wirklich stornieren?`)) onCancel(line.lineId);
	}

	function editHint(line: ServerLine): string | null {
		// 'fertig' zählt hier schon als abgeschlossen: die Auslieferung läuft bei
		// uns über einen Zuträger ohne Gerät, die Bedienung quittiert sie nicht
		// im System (kein "serviert"-Schritt) — "noch änderbar"/"nur stornierbar"
		// wäre für eine bereits fertige Position irreführend.
		if (line.status === 'fertig' || line.status === 'serviert' || line.status === 'storniert') return null;
		return isBeforeRelease(line, now) ? 'noch änderbar' : 'schon an der Station · nur stornierbar';
	}

	// Bearbeiten-Sheet: über alle (nicht nur gefilterte) Bestellungen suchen,
	// damit ein Filterwechsel bei offenem Editor ihn nicht unerwartet schließt.
	let editingLineId = $state<string | null>(null);
	let editingLine = $derived(orders.flatMap((o) => o.lines).find((l) => l.lineId === editingLineId));

	const timelineSteps: { key: keyof ServerLine; label: string }[] = [
		{ key: 'orderedAt', label: 'bestellt' },
		{ key: 'startedAt', label: 'gestartet' },
		{ key: 'finishedAt', label: 'fertig' },
		{ key: 'servedAt', label: 'serviert' },
		{ key: 'cancelledAt', label: 'storniert' }
	];
</script>

{#if showFilter}
	<div class="filter-switch">
		<button class:active={filter === 'alle'} onclick={() => (filter = 'alle')}>Alle</button>
		<button class:active={filter === 'meine'} onclick={() => (filter = 'meine')}>Nur meine</button>
	</div>
{/if}

<div class="filter-switch status-filter">
	<button class:active={statusFilter === 'alle'} onclick={() => (statusFilter = 'alle')}>Jeder Status</button>
	<button class:active={statusFilter === 'offen'} onclick={() => (statusFilter = 'offen')}>In Arbeit</button>
	<button class:active={statusFilter === 'fertig'} onclick={() => (statusFilter = 'fertig')}>Fertig</button>
</div>

{#if filteredOrders.length === 0}
	<p class="empty">
		{#if orders.length === 0}
			{emptyMessage}
			{#if connectionUnstable}
				<br /><span class="stale-hint">
					Verbindung gerade instabil — dieser leere Stand ist evtl. nicht aktuell.
				</span>
			{/if}
		{:else if visibleOrders.length === 0}
			Keine eigenen Bestellungen an diesem Tisch.
		{:else}
			Nichts mit diesem Status.
		{/if}
	</p>
{:else}
	<div class="orders">
		{#each filteredOrders as order (order.id)}
			{@const overall = overallStatus(order.lines)}
			<section class="order">
				<header class="order-head">
					<span class="time">
						{orderTime(order)}
						{#if showTable}
							· {order.tableLabel}
						{:else if order.waiterName}
							· {order.waiterName}
						{/if}
					</span>
					<StatusChip variant={statusVariant[overall]} label={statusLabel[overall]} />
				</header>

				{#each sortedLines(order) as line (line.lineId)}
					<div
						class="line"
						class:done={line.status === 'fertig' || line.status === 'serviert'}
						class:cancelled={line.status === 'storniert'}
					>
						<div class="line-main">
							<span class="qty-name">{line.qty}× {line.name}</span>
							<span class="line-id" title="Kennung dieser Position">#{shortLineId(line.lineId)}</span>
							{#if line.note}
								<span class="note">{line.note}</span>
							{/if}
							<span class="timeline">
								{#each timelineSteps as step (step.key)}
									{@const ts = line[step.key]}
									{#if typeof ts === 'number'}
										<span class="timeline-step">{step.label} {formatTimeShort(ts)}</span>
									{/if}
								{/each}
							</span>
							<span class="meta">
								{catalog.stationLabel(line.stationId)} · wartet {formatWaitTime(waitMinutes(line, now))}
								{#if estimatedPrepText(line)}
									· {estimatedPrepText(line)}
								{/if}
								{#if editHint(line)}
									· {editHint(line)}
								{/if}
							</span>
						</div>
						<div class="line-right">
							<StatusChip variant={statusVariant[line.status]} label={statusLabel[line.status]} />
							{#if line.status === 'offen' && isBeforeRelease(line, now)}
								<button class="edit" onclick={() => (editingLineId = line.lineId)}>
								<svg
									viewBox="0 0 24 24"
									width="14"
									height="14"
									fill="none"
									stroke="currentColor"
									stroke-width="2"
									stroke-linecap="round"
									stroke-linejoin="round"
									aria-hidden="true"
								>
									<path d="M12 20h9" />
									<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
								</svg>
								bearbeiten
							</button>
							{/if}
							{#if line.status !== 'serviert' && line.status !== 'storniert'}
								<button class="cancel" onclick={() => confirmCancel(line)}>stornieren</button>
							{/if}
						</div>
					</div>
				{/each}
			</section>
		{/each}
	</div>
{/if}

{#if editingLine}
	<ServerLineEditor
		line={editingLine}
		{mayChangePrice}
		onApply={(edit) => onEdit(editingLine.lineId, edit)}
		onClose={() => (editingLineId = null)}
	/>
{/if}

<style>
	.filter-switch {
		display: flex;
		gap: var(--space-2);
		margin-bottom: var(--space-3);
	}

	.filter-switch button {
		flex: 1;
		min-height: 2.4em;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		font-size: 0.85rem;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.filter-switch button.active {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	.empty {
		color: var(--color-text-muted);
		margin: 0;
	}

	.stale-hint {
		display: inline-block;
		margin-top: var(--space-1);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-warn);
	}

	.orders {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.order {
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		overflow: hidden;
	}

	.order-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
		background: var(--color-bg);
		border-bottom: 1px solid var(--color-border);
	}

	.time {
		font-size: 0.85rem;
		color: var(--color-text-muted);
		font-weight: 600;
	}

	.line {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-3);
		border-bottom: 1px solid var(--color-border);
	}

	.line:last-child {
		border-bottom: none;
	}

	.line.done {
		opacity: 0.55;
	}

	.line.cancelled {
		opacity: 0.7;
		background: var(--color-crit-bg);
	}

	.line-main {
		display: flex;
		flex-direction: column;
		gap: 0.2em;
		min-width: 0;
		flex: 1;
	}

	.qty-name {
		font-weight: 600;
	}

	/* Kurzkennung (hands-on gemeldet, 2026-08-04): gleiche Positionen an
	   einem Tisch sehen sonst identisch aus, ohne sichtbare Unterscheidung
	   lässt sich ein gedruckter Bon keiner bestimmten Position zuordnen. */
	.line-id {
		font-size: 0.78em;
		font-family: monospace;
		color: var(--color-text-muted);
		opacity: 0.7;
	}

	.note {
		font-size: 0.82rem;
		font-style: italic;
		color: var(--color-text-muted);
	}

	.meta {
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.timeline {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin-top: var(--space-1);
	}

	.timeline-step {
		font-size: 0.78rem;
		color: var(--color-text-muted);
		background: var(--color-bg);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		padding: 0.1em 0.5em;
	}

	.line-right {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: var(--space-2);
		flex-shrink: 0;
	}

	.edit {
		display: inline-flex;
		align-items: center;
		gap: 0.3em;
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}

	.cancel {
		min-height: 2.2em;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: none;
		background: none;
		color: var(--color-crit);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}
</style>
