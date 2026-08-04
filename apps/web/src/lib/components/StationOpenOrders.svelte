<script lang="ts">
	import { fade } from 'svelte/transition';
	import type { PrintScope, StationLine } from '$lib/orderstate/api';
	import { formatWaitTime, shortLineId, waitMinutes, type ServerLine } from '$lib/orderstate/orderStatus';

	let {
		open,
		now,
		onPrint,
		onPrintBatch
	}: {
		open: StationLine[];
		now: number;
		/** "Bon drucken" schließt die Position direkt ab (Festzelt-Modus/Ebene 7) — kein separater "gestartet"-Zwischenschritt mehr. */
		onPrint: (lineId: string, scope: PrintScope) => void;
		/** Für "Alle Bons drucken" (mehrere Zeilen auf einmal) -- eine Transaktion, damit sie sich für das gruppierte Zurückholen als zusammengehörig erkennen lassen. */
		onPrintBatch: (lineIds: string[], scope: PrintScope) => void;
	} = $props();

	/**
	 * Deutlicherer Scroll-Hinweis (hands-on gemeldet, 2026-08-04): die reine
	 * CSS-Verlaufsschatten-Andeutung (`.scroll-shadows`, tokens.css) war zu
	 * subtil, damit man wirklich bemerkt, dass oben noch etwas wartet. Statt
	 * die Scroll-Fläche selbst zu übernehmen (die gehört weiter der
	 * Elternseite, `(station)/station/[id]/+page.svelte`), wird hier per
	 * `.closest()` auf deren scrollenden Container zugegriffen -- kein
	 * Umbau der bestehenden, schon funktionierenden Layout-Struktur nötig,
	 * nur ein zusätzlicher, eingeblendeter Hinweistext obendrauf.
	 */
	let anchorEl: HTMLElement | null = $state(null);
	let scrolledAway = $state(false);

	$effect(() => {
		const scrollContainer = anchorEl?.closest('.scroll-shadows');
		if (!scrollContainer) return;
		const onScroll = () => {
			scrolledAway = scrollContainer.scrollTop > 40;
		};
		scrollContainer.addEventListener('scroll', onScroll);
		return () => scrollContainer.removeEventListener('scroll', onScroll);
	});

	interface GroupedLine {
		line: ServerLine;
		waiterName: string | null;
	}

	/**
	 * Ein Balken pro echter Zeile, kein Zusammenfassen gleicher Artikel über
	 * mehrere Bestellungen hinweg (probeweise gebaut, wieder verworfen: pro
	 * Bestellung einzeln aufgelistet ist für die Küche klarer). Seit
	 * `bookOrder.ts` jede bestellte Einheit als eigene Zeile mit qty=1
	 * anlegt (2026-08-04), zeigt jeder Balken damit ohnehin schon genau
	 * einen Artikel -- keine client-seitige Aufspaltung nach Menge mehr
	 * nötig. Der Haken ruft immer `scope: 'all'` auf: bei den jetzt
	 * üblichen qty=1-Zeilen identisch zu `'one'`, bei einer alten,
	 * vor-migrierten qty>1-Zeile (Abwärtskompatibilität) schließt er sie
	 * komplett ab, statt nur eine Einheit abzuspalten -- für diesen seltenen
	 * Altfall bewusst einfach gehalten, keine 1×/alle-Auswahl mehr hier.
	 *
	 * Nach Tisch gruppiert, die Tisch-Reihenfolge richtet sich nach der am
	 * längsten wartenden Position darin — der dringendste Tisch steht oben.
	 * Die Kellner-Zuordnung hängt an jeder Zeile, nicht am Tisch: Haben zwei
	 * Bedienungen gleichzeitig offene Bestellungen an demselben Tisch,
	 * gehören die Zeilen zu unterschiedlichen `order`-Objekten mit
	 * unterschiedlichem `waiterName`.
	 */
	let groups = $derived.by(() => {
		const byTable = new Map<string, { tableLabel: string; lines: GroupedLine[] }>();
		for (const { order, line } of open) {
			const entry: GroupedLine = { line, waiterName: order.waiterName };
			const existing = byTable.get(order.tableId);
			if (existing) {
				existing.lines.push(entry);
			} else {
				byTable.set(order.tableId, { tableLabel: order.tableLabel, lines: [entry] });
			}
		}
		return [...byTable.entries()]
			.map(([tableId, { tableLabel, lines }]) => ({ tableId, tableLabel, lines }))
			.sort((a, b) => {
				const oldestA = Math.min(...a.lines.map(({ line }) => line.orderedAt));
				const oldestB = Math.min(...b.lines.map(({ line }) => line.orderedAt));
				return oldestA - oldestB;
			});
	});

	/** "Alle Bons drucken" (ganzer Tisch): druckt/schließt jede Zeile des Tisches in einer Aktion ab. */
	function printAllInTable(lines: GroupedLine[]) {
		onPrintBatch(
			lines.map(({ line }) => line.lineId),
			'all'
		);
	}
</script>

<h2 bind:this={anchorEl}>Offene Bestellungen</h2>

{#if scrolledAway}
	<div class="scroll-hint" transition:fade={{ duration: 150 }}>
		<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M12 19V5M5 12l7-7 7 7" />
		</svg>
		weitere Tische oberhalb
	</div>
{/if}

{#if groups.length === 0}
	<p class="empty">Nichts offen.</p>
{:else}
	{#each groups as group (group.tableId)}
		<div class="table-group">
			<div class="lines">
				{#each group.lines as { line, waiterName } (line.lineId)}
					<div class="line">
						<div class="line-info">
							<span class="wait">{formatWaitTime(waitMinutes(line, now))}</span>
							<span class="line-id" title="Kennung dieser Position">#{shortLineId(line.lineId)}</span>
							<span class="name">
								{#if line.qty > 1}{line.qty}× {/if}{line.name}
								{#if line.note}
									<span class="note">{line.note}</span>
								{/if}
								{#if waiterName}
									<span class="waiter">{waiterName}</span>
								{/if}
							</span>
						</div>
						<button
							class="print-one"
							onclick={() => onPrint(line.lineId, 'all')}
							aria-label="Bon drucken und abschließen"
							title="Bon drucken und abschließen"
						>
							<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
								<path d="M20 6 9 17l-5-5" />
							</svg>
						</button>
					</div>
				{/each}
			</div>
			<!-- Eigene rechte Spalte statt Kopfzeile über den Positionen — bei vielen
			     Bestellungen für einen Tisch wird die Positionsliste lang, ein "Tisch
			     fertig" oben würde beim Scrollen aus dem Blick geraten. `sticky` hält
			     ihn zusätzlich sichtbar. -->
			<div class="table-side">
				<span class="table-name">{group.tableLabel}</span>
				<button class="print-all" onclick={() => printAllInTable(group.lines)}>
					<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M20 6 9 17l-5-5" />
					</svg>
					Alle Bons drucken
				</button>
			</div>
		</div>
	{/each}
{/if}

<style>
	h2 {
		font-size: 1.05rem;
		margin: 0 0 var(--space-3);
	}

	.empty {
		color: var(--color-text-muted);
	}

	/* Deutlicherer Scroll-Hinweis, zusätzlich zum subtilen Verlaufsschatten
	   (`.scroll-shadows`) -- `sticky` hält ihn oben am Rand der Scrollfläche
	   fest, solange man nicht ganz oben ist, statt nur einmal kurz
	   einzublenden und wieder zu verschwinden. */
	.scroll-hint {
		position: sticky;
		top: 0;
		z-index: 6;
		display: inline-flex;
		align-items: center;
		gap: 0.4em;
		margin-bottom: var(--space-3);
		padding: 0.4em var(--space-3);
		border-radius: 999px;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-size: 0.8rem;
		font-weight: 700;
		box-shadow: 0 2px 8px rgb(0 0 0 / 20%);
	}

	/* Deutlicher eigener Rahmen pro Tisch statt nur eines Abstands — in der
	   Küche auf einen Blick über den Raum hinweg sonst schwer zu erkennen, wo
	   ein Tisch endet und der nächste anfängt. */
	.table-group {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: start;
		gap: var(--space-3);
		margin-bottom: var(--space-5);
		padding: var(--space-3);
		border: 2px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-bg);
	}

	.lines {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
	}

	.table-side {
		position: sticky;
		top: var(--space-2);
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		flex-shrink: 0;
		min-width: 8rem;
	}

	.table-name {
		font-size: 0.9rem;
		font-weight: 700;
		color: var(--color-text-muted);
		text-align: right;
	}

	.print-all {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.4em;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		/* Drucken ist der primäre "damit ist die Position fertig"-Weg -- optisch
		   hervorgehoben (Akzentfarbe) statt neutral wie ein reiner Status-Button. */
		border: 1px solid var(--color-accent);
		background: var(--color-surface);
		color: var(--color-accent);
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
	}

	.line {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: var(--tap-min);
		padding: var(--space-2) var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}

	.line-info {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		flex: 1;
		min-width: 0;
	}

	.print-one {
		flex-shrink: 0;
		width: var(--tap-min);
		min-height: var(--tap-min);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-accent);
		background: var(--color-surface);
		color: var(--color-accent);
		cursor: pointer;
	}

	.wait {
		/* Feste statt Mindestbreite -- bei "seit 118:12 h" u. Ä. ist der Inhalt
		   ohnehin breiter als jeder sinnvolle Mindestwert, dann hat
		   text-align:right ohne echte Spaltenbreite keine Wirkung mehr (siehe
		   StationSummary.svelte, gleicher Fix). */
		flex: 0 0 auto;
		width: 5em;
		white-space: nowrap;
		text-align: right;
		font-size: 0.85rem;
		font-weight: 700;
		color: var(--color-text-muted);
	}

	/* Kurzkennung (hands-on gemeldet, 2026-08-04): gleiche Positionen an
	   einem Tisch sehen sonst identisch aus, ohne sichtbare Unterscheidung
	   lässt sich ein gedruckter Bon keiner bestimmten Position zuordnen. */
	.line-id {
		flex-shrink: 0;
		font-size: 0.72rem;
		font-family: monospace;
		color: var(--color-text-muted);
		opacity: 0.7;
	}

	.name {
		flex: 1;
		font-size: 1.05rem;
		font-weight: 600;
		min-width: 0;
	}

	.note {
		display: block;
		font-size: 0.8rem;
		font-style: italic;
		font-weight: 400;
		color: var(--color-text-muted);
	}

	.waiter {
		display: block;
		font-size: 0.78rem;
		font-weight: 600;
		color: var(--color-accent);
	}
</style>
