<script lang="ts">
	import { betrag, t } from '$lib/i18n/index.svelte';
	import { isLowStock, type Product } from '$lib/catalog.svelte';
	import { ALPHABET, QWERTZ_ROWS, UMLAUT_AUF, aktivePraefixe, segmente, vorkommendeBuchstaben, woerter } from '$lib/produktsuche';
	import { session } from '$lib/session.svelte';

	/**
	 * Buchstaben-Schnellsuche für die Produktauswahl (Migration 0045, hands-on
	 * gewünscht 2026-09-02: "du kannst mit der integration beginnen" nach
	 * mehreren Mockup-Runden zu "Produktsuche über verbleibende Buchstaben").
	 * Ersetzt in `tables/[id]/+page.svelte` (Bedienung) und `kasse/+page.svelte`
	 * (Kasse) wahlweise die Kategorie-Kachel-Ansicht -- beide liefern nur ihre
	 * eigene Produktliste und ihr eigenes `onSelect` (== ihr jeweiliges
	 * `addToCart`), keine eigene Warenkorb-Logik hier.
	 *
	 * Beim Tippen bleiben nur Buchstaben antippbar, die -- gegeben den bisher
	 * eingetippten Präfix -- noch zu einem passenden Artikelnamen führen
	 * können. Drei statt zwei Tastenzustände (aus dem Mockup übernommen,
	 * hands-on nachgeschärft: "kann man auch nur die buchstaben anzeigen die
	 * überhaupt infrage kommen"/"es sollen doch die buchstaben ... sichtbar
	 * sein ... sonst springt das zu viel"):
	 * - Kommt in KEINEM Artikelnamen je vor (z. B. Q auf einer Speisekarte
	 *   ohne Q) -- fehlt auf der Tastatur komplett, einmalig berechnet, nicht
	 *   pro Tastendruck (`vorkommendeBuchstaben`), damit die Tastatur beim
	 *   Tippen nicht dauernd Tasten ein-/ausblendet.
	 * - Kommt vor, aber nicht mit dem bisherigen Präfix -- bleibt an seinem
	 *   festen Platz sichtbar, nur ausgegraut/nicht antippbar.
	 * - Passt zum bisherigen Präfix -- normal antippbar.
	 */
	let {
		products,
		onSelect,
		cartQuantities
	}: {
		products: Product[];
		onSelect: (product: Product) => void;
		/** Menge je Produkt-ID, die schon im Warenkorb liegt -- Mengenzähler an der Kachel, wie in der Kategorie-Kacheln-Ansicht (hands-on gemeldet: "Der mengenzähler fehlt in der artikelliste dann noch"). */
		cartQuantities: Map<string, number>;
	} = $props();

	let produktWoerter = $derived(products.map((product) => ({ product, woerter: woerter(product.name) })));
	let woerterListen = $derived(produktWoerter.map(({ woerter }) => woerter));

	/** Einmalig aus der aktuellen Produktliste berechnet, nicht pro Tastendruck -- siehe produktsuche.ts. */
	let vorkommend = $derived(vorkommendeBuchstaben(woerterListen));

	let alphabetKeys = $derived(ALPHABET.filter((b) => vorkommend.has(b)));
	let qwertzRows = $derived(
		QWERTZ_ROWS.map((row) => row.filter((b) => vorkommend.has(b))).filter((row) => row.length > 0)
	);
	/** Spalten der QWERTZ-Tastatur: so viele wie die längste gezeigte Reihe, damit nichts umbricht. */
	let qwertzSpalten = $derived(Math.max(1, ...qwertzRows.map((row) => row.length)));

	/** Umlaute, die in den Artikelnamen wirklich vorkommen -- nur die stehen klein auf A, O, U. */
	let umlauteImAngebot = $derived(
		new Set(products.flatMap((product) => [...product.name.toLocaleUpperCase('de')].filter((z) => 'ÄÖÜ'.includes(z))))
	);

	let query = $state('');

	let aktiveBuchstaben = $derived(aktivePraefixe(woerterListen, query));

	let treffer = $derived(
		produktWoerter.filter(({ woerter }) => woerter.some((wort) => wort.startsWith(query))).map(({ product }) => product)
	);

	function onLetter(buchstabe: string) {
		query += buchstabe;
	}
	function onBackspace() {
		query = query.slice(0, -1);
	}
	function onReset() {
		query = '';
	}

	function auswaehlen(product: Product) {
		if (!product.available) return;
		onSelect(product);
		// Eingabe/Treffer bleiben bewusst stehen (hands-on korrigiert,
		// 2026-09-02: "nach einmaligem hinzufügen [soll] nicht die Suche
		// zurückgesetzt werden. Sonst geht keine Mehrfachauswahl") -- sonst
		// müsste für eine zweite Einheit desselben Artikels dieselbe Eingabe
		// erneut getippt werden. Wer wirklich einen ANDEREN Artikel sucht,
		// tippt einfach weiter oder nutzt Löschen/Neu-Knopf.
	}
</script>

<!-- EIN Wurzelelement (`.wrap`) statt mehrerer loser Geschwister (hands-on
     gemeldet 2026-09-03, per Desktop-Screenshots: "kannst du die tastatur
     nicht einfach sticky machen und die scrolliste nur zwischen der
     table-line und dem dock legen?") -- vorher waren Trefferzeilen UND Dock
     lose Geschwister im jeweiligen Elternelement (`.list` in der Bedienung,
     `.categories` in der Kasse), das erzwang die `margin-top:auto`+
     `position:sticky`-Klebe-Konstruktion unten UND hing an dessen
     Eigenheiten (z. B. `.list`s `min-height:60vh` fürs Wisch-Gesten-Feld der
     Kacheln-Ansicht, die hier gar nicht gilt). Jetzt trägt `.wrap` selbst die
     Aufteilung: `.results` (nur die Trefferliste) scrollt, `.dock` bleibt
     ein normales, NICHT scrollendes Geschwister danach -- wo ein Vorfahre
     eine bestimmte Höhe vorgibt (Startbildschirm-Modus, `.list` dort), füllt
     `.wrap` sie exakt aus und braucht gar kein `position:sticky` mehr fürs
     Andocken, nur noch Flex-Reihenfolge. Ohne bestimmte Vorfahren-Höhe (Kasse,
     Bedienung im Browser-Tab) bleibt `.wrap` bei `height:auto` (Prozent-Höhen
     ohne bestimmte Bezugsgröße wirken wie `auto`, kein Sonderfall nötig) --
     dort übernimmt weiterhin `position:sticky` unten. -->
<div class="wrap">
	<div class="results">
		{#each treffer as product (product.id)}
			{@const inCartQty = cartQuantities.get(product.id) ?? 0}
			<button
				class="tile"
				disabled={!product.available}
				aria-label={!product.available
					? `${product.name} ${t('produkt.aus')}`
					: isLowStock(product)
						? `${product.name} ${t('produkt.nurNoch', { anzahl: product.stock ?? 0 })}`
						: product.name}
				onclick={() => auswaehlen(product)}
			>
				<span class="main">
					<span class="name">
						{#each segmente(product.name, query) as teil, i (i)}
							{#if teil.treffer}<mark>{teil.text}</mark>{:else}{teil.text}{/if}
						{/each}
					</span>
					{#if !product.available}
						<span class="subtitle">{t('produkt.aus')}</span>
					{:else if isLowStock(product)}
						<span class="subtitle low-stock">{t('produkt.nurNoch', { anzahl: product.stock ?? 0 })}</span>
					{/if}
				</span>
				{#if inCartQty > 0}
					<span class="qty-badge">{inCartQty}</span>
				{/if}
				<span class="price">{betrag(product.price)}</span>
			</button>
		{/each}
		{#if treffer.length === 0}
			<p class="empty">{t('produkt.keinTreffer')}</p>
		{/if}
	</div>

	<!-- `position: sticky` statt `fixed` -- bewusst NACH einem echten Fund
	     gewählt: `fixed` (`left:0; right:0`) spannt sich über den GANZEN
	     Viewport, nicht nur über die Spalte, in der diese Komponente gerade
	     steckt. In der Kasse (zweispaltiges Desktop-Layout, Produkte links/Bon
	     rechts) legte sich die Tastatur dadurch über die komplette Breite,
	     Bon-Spalte inklusive (real per Screenshot gefunden). `sticky` respektiert
	     dagegen die normale Breite seines Elternelements UND bleibt trotzdem am
	     unteren Rand kleben, solange der umgebende scrollende Bereich (egal ob
	     Dokument oder `.scroll-region`, siehe Bedienung-Scroll-Architektur-
	     Notizen) höher ist als der sichtbare Ausschnitt -- kein separater
	     Platzhalter mehr nötig, ein sticky-Element bleibt Teil des normalen
	     Layoutflusses. Kein eigener Backdrop/`use:scrollLock` (anders als
	     LineEditor & Co.): Die Trefferliste dahinter bleibt bewusst sichtbar und
	     bedienbar. Kleiner eigener z-index, damit vorbeiscrollende Treffer nicht
	     durchscheinen, aber klar unter jedem echten Sheet (40 aufwärts, siehe
	     LineEditor/MixSheet/PaymentDialog/ErsatzSheet/Warenkorb) bleibt. -->
	<div class="dock">
		<div class="query-row">
			<div class="query-display">
				{#if query}
					<span>{query}</span>
				{:else}
					<span class="placeholder">{t('produkt.buchstabeAntippen')}</span>
				{/if}
			</div>
			<button class="icon-btn" onclick={onBackspace} disabled={!query} aria-label={t('tastatur.loeschen')}>
				<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z" />
					<line x1="18" y1="9" x2="12" y2="15" />
					<line x1="12" y1="9" x2="18" y2="15" />
				</svg>
			</button>
			<button class="icon-btn" onclick={onReset} disabled={!query} aria-label={t('produkt.neuAnfangen')}>
				<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
					<path d="M3 3v5h5" />
				</svg>
			</button>
		</div>

		<!-- Kein eigener Umschalter mehr hier (zog in die Einstellungen, hands-on
		     gewünscht 2026-09-02: "Den Alphabet Tastatur slider in die
		     Einstellungen verlagern" -- jede Wahl weniger direkt in der Suche
		     macht sie auf einem iPhone kompakter). `session.keyboardLayout` kommt
		     stattdessen direkt aus PreferencesSheet.svelte. -->
		{#if session.keyboardLayout === 'alphabet'}
			<div class="keys">
				{#each alphabetKeys as buchstabe (buchstabe)}
					<button class="key" disabled={!aktiveBuchstaben.has(buchstabe)} onclick={() => onLetter(buchstabe)}
						>{buchstabe}{#if UMLAUT_AUF[buchstabe] && umlauteImAngebot.has(UMLAUT_AUF[buchstabe])}<small class="umlaut">{UMLAUT_AUF[buchstabe]}</small>{/if}</button
					>
				{/each}
			</div>
		{:else}
			<div class="keyboard" style="--spalten: {qwertzSpalten}">
				{#each qwertzRows as row, i (i)}
					<div class="row">
						{#each row as buchstabe (buchstabe)}
							<button class="key" disabled={!aktiveBuchstaben.has(buchstabe)} onclick={() => onLetter(buchstabe)}
						>{buchstabe}{#if UMLAUT_AUF[buchstabe] && umlauteImAngebot.has(UMLAUT_AUF[buchstabe])}<small class="umlaut">{UMLAUT_AUF[buchstabe]}</small>{/if}</button
					>
						{/each}
					</div>
				{/each}
			</div>
		{/if}
	</div>
</div>

<style>
	/* Trägt jetzt selbst die Aufteilung Trefferliste/Tastatur (siehe
	   ausführlicher Markup-Kommentar oben) -- `width:100%`, weil `.wrap` in
	   der Kasse ein Flex-ITEM einer REIHE ist (`.categories`, kasse/+page.svelte)
	   und sonst auf seine Inhaltsbreite schrumpfen würde. */
	.wrap {
		display: flex;
		flex-direction: column;
		width: 100%;
	}
	/* Nur wirksam, wo ein Vorfahre eine BESTIMMTE Höhe vorgibt (Startbildschirm-
	   Modus: `.scroll-region` hat dort `flex:1`, `.list` erbt darüber eine
	   bestimmte Höhe, siehe tables/[id]/+page.svelte) -- ohne das verhält sich
	   eine Prozent-Höhe wie `auto` (kein eigener Sonderfall für Kasse/
	   Browser-Tab nötig, beide haben keine bestimmte Vorfahren-Höhe). */
	:global(html[data-standalone]) .wrap {
		height: 100%;
	}

	.results {
		display: flex;
		flex-direction: column;
	}
	/* Eigener scrollender Bereich NUR für die Trefferliste, `.dock` bleibt
	   außen vor -- genau der Vorschlag aus der Meldung ("die scrollliste nur
	   zwischen der table-line und dem dock legen"). Ersetzt die alte
	   `margin-top:auto`-Konstruktion auf `.dock` (die hing an `.list`s
	   `min-height:60vh`, einer Regel fürs Wisch-Gesten-Feld der
	   Kacheln-Ansicht, die hier gar nicht galt -- bei wenigen Treffern blieb
	   dadurch ein großer schwarzer Leerraum zwischen letzter Trefferzeile und
	   Tastatur stehen, real per Screenshot gefunden). Nur wirksam, wo `.wrap`
	   eine bestimmte Höhe hat (s. o.) -- sonst bliebe nichts zum Verteilen,
	   `flex:1` liefe ins Leere. */
	:global(html[data-standalone]) .results {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
	}

	.tile {
		width: 100%;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--tap-min);
		padding: var(--space-2) var(--space-4);
		border: none;
		border-bottom: 1px solid var(--color-border);
		background: none;
		text-align: left;
		font: inherit;
		color: inherit;
		cursor: pointer;
	}
	.tile:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 0.15em;
	}

	.name {
		font-size: 1.05rem;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.name mark {
		background: var(--color-accent-soft);
		color: var(--color-accent);
		border-radius: 3px;
		padding: 0 0.1em;
	}

	.subtitle {
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}
	.subtitle.low-stock {
		color: var(--color-warn);
		font-weight: 600;
	}

	/* Gleiche Optik wie der Mengenzähler an der Kategorie-Kachel
	   (tables/[id]/+page.svelte, kasse/+page.svelte) -- hier gefehlt (hands-on
	   gemeldet: "Der mengenzähler fehlt in der artikelliste dann noch"),
	   gerade jetzt wichtig: mehrfaches Antippen desselben Treffers (siehe
	   auswaehlen()) lässt sich sonst nicht mehr nachvollziehen. */
	.qty-badge {
		flex-shrink: 0;
		background: var(--color-ok);
		color: white;
		border-radius: 999px;
		min-width: 2em;
		height: 2em;
		padding: 0 0.5em;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.9rem;
		font-weight: 700;
	}

	.price {
		flex-shrink: 0;
		font-weight: 600;
	}

	.empty {
		padding: var(--space-5) var(--space-4);
		text-align: center;
		color: var(--color-text-muted);
	}

	.dock {
		/* Standardfall (Kasse, Bedienung im Browser-Tab): kein Vorfahre mit
		   bestimmter Höhe (Dokument scrollt), `.wrap` bleibt bei `height:auto`
		   -- hier bleibt `position:sticky` die einzige Möglichkeit, die
		   Tastatur beim Scrollen sichtbar zu halten. `margin-top:auto` schiebt
		   sie an den unteren Rand von `.wrap`, wenn dessen Inhalt (Trefferliste)
		   kürzer ist als der sichtbare Ausschnitt -- ohne erzwungene Mindesthöhe
		   an `.wrap` bleibt das bei kurzen Treffern ein reines No-op (nichts zu
		   verteilen), DAS war die Ursache der gemeldeten Lücke/des schwarzen
		   Leerraums (siehe `.results` oben) und ist jetzt behoben, ohne dass
		   `.dock` selbst sich ändern musste. */
		margin-top: auto;
		position: sticky;
		/* Dieser Abstand ist als MINDESTABSTAND zu verstehen, den `sticky`
		   IMMER einhält -- auch im Ruhezustand (kurze Liste, kein aktives
		   Scrollen), nicht nur während des Klebens selbst. Für ein
		   `position: fixed`-Sheet (LineEditor & Co.) ist das richtig: die
		   Bedienleiste liegt dort als eigenes `fixed`-Element DARÜBER, das
		   Sheet muss ihr ausweichen. Hier (Standalone-Modus) ist die
		   Bedienleiste aber ein ganz normales Flex-Geschwister NACH
		   `.scroll-region`, kein Overlay -- der Abstand wäre also reiner
		   Leerraum, real genau als die gemeldete Lücke gefunden. */
		bottom: var(--bottom-nav-total-height, calc(var(--tap-min) + var(--safe-bottom)));
		background: var(--color-surface);
		border-top: 1px solid var(--color-border);
		box-shadow: 0 -4px 16px rgb(0 0 0 / 12%);
		padding: var(--space-3) var(--space-4);
		z-index: 1;
	}
	/* Startbildschirm-Modus: `.wrap` hat jetzt eine bestimmte Höhe, `.results`
	   scrollt eigenständig darüber hinweg (s. o.) -- `.dock` ist dadurch
	   schon als normales, nicht scrollendes Flex-Geschwister IMMER exakt am
	   unteren Rand, `position:sticky` wird überflüssig (killt nebenbei den
	   Verdacht auf einen WebKit-Compositing-Lag beim Touch-Scrollen: ein
	   nicht-scrollendes Element kann gar nicht mehr hinterherhinken). Hands-on
	   gemeldet, 2026-09-03, per iPhone-Screenshot ("Die Liste der Gerichte
	   blitzt noch unterhalb der Tastatur durch") und per Desktop-Screenshots
	   ("kannst du die tastatur nicht einfach sticky machen und die
	   scrollliste nur zwischen der table-line und dem dock legen?"). */
	:global(html[data-standalone]) .dock {
		position: static;
		margin-top: 0;
		flex-shrink: 0;
	}

	.query-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-bottom: var(--space-3);
	}

	.query-display {
		flex: 1;
		min-height: var(--tap-min);
		display: flex;
		align-items: center;
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg);
		font-size: 1.3rem;
		font-weight: 700;
		letter-spacing: 0.02em;
		font-variant-numeric: tabular-nums;
	}
	.query-display .placeholder {
		color: var(--color-text-muted);
		font-weight: 400;
		font-size: 1rem;
	}

	.icon-btn {
		flex-shrink: 0;
		width: var(--tap-min);
		height: var(--tap-min);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.icon-btn:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.icon-btn:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
	}

	.keyboard {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	/* EINE feste, schmale Breite für JEDE Taste, in beiden Layouts (hands-on
	   gemeldet, per Screenshot: "die buchstaben und tastatur hat noch immer
	   unterschiedlich breite buttons. einfach immer die schmale breite für
	   alle annehmen"). Vorher wuchs jede Zeile auf ihre volle Breite --
	   Zeilen mit wenigen Tasten (die einzelne "Z" ganz unten, die
	   QWERTZ-Zeile mit nur fünf Buchstaben) bekamen dadurch spürbar breitere
	   Tasten als eine dichte Zeile. Die Bezugsgröße ist neun Spalten -- die
	   dichteste vorkommende Zeile (obere QWERTZ-Reihe) --, damit KEINE Zeile
	   in irgendeinem Layout je schrumpfen muss (das war der vorherige
	   Überlauf-Fund). `flex: 0 0 ...` statt `1 1 ...`: keine Taste wächst
	   mehr über diese Breite hinaus, kürzere Zeilen lassen einfach Platz
	   rechts frei, statt sich zu strecken. */
	.keys,
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.keys .key {
		flex: 0 0 calc((100% - 8 * var(--space-2)) / 9);
		min-width: 0;
	}
	/* QWERTZ: so viele Spalten wie die längste gezeigte Reihe (höchstens zehn,
	   QWERTZUIOP), und kein Umbruch -- früher fest neun Spalten, mit Umlauten
	   waren es aber bis zu elf Tasten und Ü/Ö/Ä rutschten in eine eigene Zeile. */
	.row {
		flex-wrap: nowrap;
	}
	.row .key {
		flex: 0 0 calc((100% - (var(--spalten) - 1) * var(--space-2)) / var(--spalten));
		min-width: 0;
	}

	.key .umlaut {
		margin-left: 0.1em;
		font-size: 0.6em;
		font-weight: 600;
		color: var(--color-text-muted);
		align-self: flex-start;
	}

	.key {
		min-height: var(--tap-min);
		min-width: 2.2rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 700;
		font-size: 1.05rem;
		cursor: pointer;
		transition: opacity 0.12s ease, border-color 0.12s ease;
	}
	.key:hover:not(:disabled) {
		border-color: var(--color-accent);
	}
	.key:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 1px;
	}
	.key:active:not(:disabled) {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}
	/* Kommt vor, aber nicht mit dem bisherigen Präfix -- bleibt an seinem
	   Platz (kein hidden/reflow, siehe Kommentar oben im Script), nur
	   ausgegraut. Anders als eine "Aus"-Kachel: das ist kein Fehlerzustand,
	   nur "gerade nicht die richtige Taste". */
	.key:disabled {
		opacity: 0.35;
		cursor: default;
	}
</style>
