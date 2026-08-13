<script lang="ts">
	import { goto } from '$app/navigation';
	import CategoryTabs from '$lib/components/CategoryTabs.svelte';
	import MessagesButton from '$lib/components/MessagesButton.svelte';
	import NumericKeypad from '$lib/components/NumericKeypad.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { fetchTableOverview, POLL_INTERVAL_MS, type TableOverview } from '$lib/orderstate/api';
	import { startPolling } from '$lib/poll';
	import { subscribeToEvents } from '$lib/sse';
	import { swipeTabs } from '$lib/swipeTabs';

	let activeRoomId = $state('');
	let quickJumpError = $state('');

	/**
	 * Womit die Tischauswahl aufgeht -- Liste oder Zahlenfeld (Migration 0026,
	 * hands-on gewünscht 2026-08-13). Beides gab es schon, nur war die Liste
	 * immer der Normalfall: bei vielen durchnummerierten Zelttischen tippt man
	 * die Nummer aber schneller, als man sie in einer Liste findet.
	 *
	 * `catalog.eventSettings` steht beim ersten Rendern evtl. noch nicht (der
	 * Abruf läuft im Root-Layout), deshalb nachgezogen -- aber nur, solange
	 * niemand selbst umgeschaltet hat: eine nachlaufende Antwort darf einem
	 * nicht das gerade geöffnete Zahlenfeld wieder zuklappen.
	 */
	let quickJumpOpen = $state(catalog.eventSettings.tableEntryMode === 'nummer');
	let selbstUmgeschaltet = $state(false);
	$effect(() => {
		const modus = catalog.eventSettings.tableEntryMode;
		if (!selbstUmgeschaltet) quickJumpOpen = modus === 'nummer';
	});

	// Auf-einen-Blick-Übersicht pro Tisch (Ebene 1): offener Betrag als Chip
	// (Bassist-Vorbild S.20, ein Tap springt direkt in den Zahldialog statt
	// erst über Status öffnen -> Bezahlen) und eine Positionszahl-Badge für
	// noch in Bearbeitung befindliche Bestellungen, damit die Bedienung nicht
	// jeden Tisch einzeln öffnen muss, um zu sehen, wo noch was los ist.
	let overview = $state<Record<string, TableOverview>>({});
	async function reloadOverview() {
		try {
			overview = await fetchTableOverview();
		} catch {
			// Verbindung kurz weg — bleibt einfach beim letzten bekannten Stand.
		}
	}
	$effect(() => startPolling(reloadOverview, POLL_INTERVAL_MS));
	$effect(() =>
		subscribeToEvents((event) => {
			if (event.type === 'orders') reloadOverview();
		})
	);

	// catalog.rooms ist beim ersten Render evtl. noch leer (Fetch läuft im
	// Root-Layout) — activeRoomId zieht nach, sobald Daten da sind.
	$effect(() => {
		if (!activeRoomId && catalog.rooms.length > 0) {
			activeRoomId = catalog.rooms[0].id;
		}
	});

	const roomTabs = $derived(catalog.rooms.map((r) => ({ id: r.id, label: r.label })));
	let activeRoom = $derived(catalog.rooms.find((r) => r.id === activeRoomId));

	// Tischnummern sind eventweit eindeutig (Ebene 1/11), daher reicht die Nummer
	// allein, um raumübergreifend direkt zum Tisch zu springen. Die Schnellsuche
	// vergleicht hier gegen die Tischnummer, nicht die (UUID-)Tisch-ID.
	function jumpToTable(number: string) {
		const match = catalog.rooms
			.flatMap((r) => r.tables)
			.find((t) => String(t.tableNumber) === number);
		if (match) {
			quickJumpError = '';
			goto(`/tables/${match.id}`);
		} else {
			quickJumpError = `Tisch ${number} nicht gefunden`;
		}
	}
</script>

<header class="topbar">
	<MessagesButton />
	<h1>Tische</h1>
</header>

<!-- Vollflächiger Umschalter statt des früheren schmalen "# Tischnummer"-
     Knopfes in der Ecke (hands-on gewünscht, 2026-08-13: "bei der tischauswahl
     soll vollflächig zwischen dem Zahlenfeld und der Scroll-Auswahl hin und
     her gewechselt werden können"). Zwei gleich große Hälften über die ganze
     Breite: mit einer Hand, im Gehen, ohne Zielen zu treffen.

     Die beiden Wege schließen einander jetzt aus, statt übereinander zu
     liegen -- auf einem Handy ist der Platz für beides zusammen zu knapp,
     und wer die Nummer tippt, sucht nicht gleichzeitig in der Liste. -->
<div class="modus" role="tablist" aria-label="Art der Tischauswahl">
	<button
		role="tab"
		aria-selected={!quickJumpOpen}
		class:active={!quickJumpOpen}
		onclick={() => {
			selbstUmgeschaltet = true;
			quickJumpOpen = false;
		}}
	>
		Tischliste
	</button>
	<button
		role="tab"
		aria-selected={quickJumpOpen}
		class:active={quickJumpOpen}
		onclick={() => {
			selbstUmgeschaltet = true;
			quickJumpOpen = true;
		}}
	>
		# Zahlenfeld
	</button>
</div>

{#if quickJumpOpen}
	<div class="quick-jump">
		<NumericKeypad label="Tischnummer" maxLength={3} onConfirm={jumpToTable} />
		{#if quickJumpError}
			<p class="error">{quickJumpError}</p>
		{/if}
	</div>
{:else}
<CategoryTabs tabs={roomTabs} activeId={activeRoomId} onSelect={(id) => (activeRoomId = id)} />

<div
	class="list"
	use:swipeTabs={{ tabs: roomTabs, activeId: activeRoomId, onSelect: (id) => (activeRoomId = id) }}
>
	{#if !catalog.loaded && catalog.error}
		<!-- Kein endloses "Lädt…" mehr (am Handy gemeldet, 2026-08-13: "wenn die
		     app offline gestartet wird, dann sehe ich immer noch das lädt bei den
		     tischen"). Ein Ladezustand ohne Ende sagt nicht, was los ist, und
		     bietet nichts an. Die App versucht es im Hintergrund weiter; der
		     Knopf ist für den Fall, dass jemand nicht warten will. -->
		<p class="empty">Der Sitzplan konnte nicht geladen werden — {catalog.error}</p>
		<div class="ausweg">
			<button onclick={() => catalog.retryNow()}>Erneut versuchen</button>
		</div>
	{:else if !catalog.loaded}
		<p class="empty">Lädt…</p>
	{:else if activeRoom}
		{#each activeRoom.tables as table (table.id)}
			{@const openTotal = overview[table.id]?.openTotal ?? 0}
			{@const activeCount = overview[table.id]?.activeCount ?? 0}
			<div class="table-row">
				<button class="table-main" onclick={() => goto(`/tables/${table.id}`)}>
					<span class="label">{table.displayName}</span>
				</button>
				<!-- Aufgeräumt (am Handy gemeldet, 2026-08-13: "die Übersicht bzgl.
				     bezahlen und was noch offen in Arbeit ist, soll etwas aufgeräumter
				     und klarer werden. klickbar muss das euro symbol nicht sein"):
				     * Der offene Betrag steht jetzt als ZAHL da. Vorher war er nur im
				       Tooltip versteckt, sichtbar war ein €-Symbol -- man musste den
				       Tisch öffnen, um zu erfahren, worum es überhaupt geht.
				     * Kein eigener Knopf mehr: die ganze Zeile öffnet ohnehin den
				       Tisch, und der Zahldialog liegt dort einen Tipp entfernt. Zwei
				       Tippziele nebeneinander, von denen eines fast die ganze Zeile
				       ist, sind auf einem Handy eine Fehlerquelle.
				     * `visibility: hidden` statt Weglassen haelt die Spalten ueber alle
				       Zeilen hinweg an derselben Stelle. -->
				<div class="indicators">
					<span
						class="active-badge"
						class:invisible={activeCount === 0}
						title="{activeCount} Position(en) noch in Arbeit"
					>
						{activeCount} in Arbeit
					</span>
					<span class="open-total" class:invisible={openTotal <= 0} title="Noch offen">
						{openTotal.toFixed(2)}&nbsp;€
					</span>
				</div>
			</div>
		{/each}
	{/if}
</div>
{/if}

<style>
	.topbar {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-4);
	}

	h1 {
		flex: 1;
		min-width: 0;
		margin: 0;
		font-size: 1.4rem;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	/* Zwei gleich große Hälften über die volle Breite -- kein Zielen nötig. */
	.modus {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--space-2);
		padding: 0 var(--space-4) var(--space-3);
	}

	.modus button {
		min-height: 3rem;
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}

	/* Deutlich gefüllt statt nur umrandet: welcher Weg gerade offen ist, muss
	   im Vorbeigehen erkennbar sein. */
	.modus button.active {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	.quick-jump {
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: var(--space-4);
		gap: var(--space-2);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	/* min-height, damit die Wischgeste (`use:swipeTabs`) im ganzen Bereich
	   unterhalb der Reiter funktioniert, nicht nur dort, wo tatsächlich Text
	   steht (hands-on gemeldet, 2026-08-06, zum wiederholten Mal) -- ohne das
	   zieht sich `.list` nur so hoch wie die tatsächlichen Zeilen (bei wenigen
	   Tischen deutlich weniger als der Bildschirm), ein Touch-Start außerhalb
	   dieser Box löst den `touchstart`-Listener gar nicht erst aus. */
	.list {
		border-top: 1px solid var(--color-border);
		min-height: 60vh;
	}

	/* Bewusst kein ListRow: zwei unabhängige Tap-Ziele (Tisch öffnen,
	   Bezahlen-Chip) nebeneinander lassen sich nicht als verschachtelte
	   Buttons bauen (ungültiges HTML), deshalb zwei Geschwister-Buttons statt
	   ListRows eigenem, die ganze Zeile umschließendem Button. */
	.table-row {
		display: flex;
		align-items: stretch;
		border-bottom: 1px solid var(--color-border);
	}

	.table-main {
		flex: 1;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--tap-min);
		padding: var(--space-3) var(--space-4);
		border: none;
		background: var(--color-surface);
		text-align: left;
		font-size: 1.05rem;
		font-weight: 600;
		color: var(--color-text);
		cursor: pointer;
	}

	.label {
		flex: 1;
	}

	/* Gemeinsamer Container für beide Chips (siehe Template-Kommentar) --
	   feste Breite über `min-width` statt einer variablen, damit der rechte
	   Zeilenrand nie davon abhängt, wie viele Chips diese Zeile gerade zeigt. */
	.indicators {
		display: flex;
		flex-shrink: 0;
		align-items: center;
		gap: var(--space-2);
		min-width: 5.4rem;
		justify-content: flex-end;
		padding: 0 var(--space-3);
	}

	/* Reserviert weiterhin den Platz (Layout bleibt stabil), aber unsichtbar
	   und nicht antippbar -- statt das Element ganz wegzulassen. */
	.invisible {
		visibility: hidden;
	}

	/* Beide Chips jetzt im selben Pill-Format vereinheitlicht (hands-on
	   gemeldet, 2026-08-07: "die Chips sollen im Layout auch vereinheitlicht
	   werden") -- gleiche Höhe/Radius/Symbolgröße, nur Farbe und Inhalt
	   (Zeit vs. Betrag) unterscheiden sie noch. Auf-einen-Blick-Indikator für
	   noch in Bearbeitung befindliche Positionen -- unabhängig vom
	   Bezahlen-Chip, eine Sofortabrechnung kann z. B. schon bezahlt, aber
	   noch nicht fertig sein. */
	.active-badge {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.25em;
		height: 1.8rem;
		padding: 0 0.55em;
		border-radius: 999px;
		background: var(--color-warn-bg);
		color: var(--color-warn);
		font-size: 0.8rem;
		font-weight: 700;
	}

	.ausweg {
		padding: 0 var(--space-4) var(--space-4);
	}

	.ausweg button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.empty {
		padding: var(--space-4);
		color: var(--color-text-muted);
	}
</style>
