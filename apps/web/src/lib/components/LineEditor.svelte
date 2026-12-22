<script lang="ts">
	import { betrag, t } from '$lib/i18n/index.svelte';
	import type { CartLine } from '$lib/cart';
	import { noteMemory } from '$lib/noteMemory.svelte';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';

	let {
		line,
		mayChangePrice = false,
		onApply,
		onRemove,
		onZutaten,
		onClose
	}: {
		line: CartLine;
		/** Preis-Override ist ein eigenes Recht, nicht jeder Kellner darf das. */
		mayChangePrice?: boolean;
		/** scope 'one' wirkt nur auf eine Einheit der Zeile, 'all' auf alle. */
		onApply: (changes: { qty: number; note: string; priceOverride: number | null }, scope: 'one' | 'all') => void;
		onRemove: () => void;
		/** Nur bei zusammengestellten Artikeln: öffnet die Zusammenstellung zum Ändern. */
		onZutaten?: (scope: 'one' | 'all') => void;
		onClose: () => void;
	} = $props();

	// Lokale Arbeitskopie; die Komponente wird pro geöffneter Zeile frisch gemountet.
	// svelte-ignore state_referenced_locally
	let qty = $state(line.qty);
	// svelte-ignore state_referenced_locally
	let note = $state(line.note ?? '');
	// svelte-ignore state_referenced_locally
	let priceText = $state(line.priceOverride != null ? line.priceOverride.toFixed(2) : '');

	let priceError = $state('');

	/**
	 * Frühere Version hatte zwei gleichwertig aussehende Buttons ("Für 1
	 * übernehmen" / "Für alle N übernehmen"), deren Bedeutung sich je nach
	 * Absicht verschob -- beim reinen Korrigieren einer falschen Stückzahl
	 * musste man wissen, dass dafür "Für alle" der richtige Button ist, nicht
	 * "Für 1" (Nutzerfeedback, dazu ein eigener Bug: die Beschriftung zeigte
	 * die *ursprüngliche* Menge, nicht den aktuellen Stepper-Wert). Danach: ein
	 * einziger Bestätigen-Button, der standardmäßig auf die ganze Zeile wirkte.
	 *
	 * Default umgedreht (hands-on gemeldet, 2026-08-28: "sollte bei der
	 * Sonderwunscheingabe default nur ein Artikel abgeändert werden") -- der
	 * häufigere Fall ist ein Sonderwunsch/Preis für EINE der mehreren
	 * gleichen Einheiten (z. B. eine von drei Portionen ohne Zwiebeln), nicht
	 * eine nachträgliche Änderung für alle. Bei qty === 1 wirkt sich das
	 * nicht aus (Abspalten "1 von 1" trifft ohnehin die einzige Einheit) --
	 * die Checkbox bleibt dort verborgen (guard qty > 1 weiter unten), nur
	 * der Hinweistext/Stepper-Umschalter im Markup braucht denselben Guard,
	 * sonst zeigt eine Zeile mit qty === 1 fälschlich den Abspalt-Hinweis
	 * statt des normalen Mengen-Steppers.
	 */
	let splitOne = $state(true);

	/**
	 * Bei genau 1 Einheit gibt es nichts abzuspalten -- die Anzeige soll dann
	 * wie eine normale Einzel-Bearbeitung aussehen (Stepper statt Abspalt-
	 * Hinweis, "Übernehmen" statt "Für 1 übernehmen"), obwohl `splitOne`
	 * selbst (der neue Default) weiter `true` ist. `apply()` selbst braucht
	 * diesen Guard NICHT: scope 'one' mit qty === 1 trifft ohnehin die
	 * einzige vorhandene Einheit, exakt wie scope 'all' -- rein kosmetisch.
	 */
	let showSplitUi = $derived(splitOne && qty > 1);

	let effectiveUnitPrice = $derived.by(() => {
		const parsed = parseFloat(priceText.replace(',', '.'));
		return Number.isFinite(parsed) ? parsed : line.basePrice;
	});

	function step(delta: number) {
		qty = Math.max(0, qty + delta);
	}

	function parsePriceOverride(): number | null | 'error' {
		const raw = priceText.trim().replace(',', '.');
		if (raw === '') return null;
		const parsed = parseFloat(raw);
		if (!Number.isFinite(parsed) || parsed < 0) return 'error';
		if (parsed > 9999.99) return 'error';
		return Math.round(parsed * 100) / 100;
	}

	function apply() {
		const parsed = parsePriceOverride();
		if (parsed === 'error') {
			priceError = t('allgemein.ungueltigerPreis');
			return;
		}
		priceError = '';
		// scope 'one': qty ist jetzt die gewünschte GESAMTMENGE der Zeile
		// (kann größer als die ursprüngliche line.qty sein -- Nutzerfall: mit
		// + von 1 auf 2 erhöhen und dabei abspalten), nicht mehr nur "wie
		// viele werden abgespalten" (siehe cart.ts).
		const scope = splitOne ? 'one' : 'all';
		noteMemory.remember(note, line.productId);
		onApply({ qty, note: note.trim(), priceOverride: parsed }, scope);
		onClose();
	}
</script>

<div class="modal-root" use:modal={{ onClose: onClose }}>
<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<div class="sheet scroll-shadows">
	<div class="header">
		<h2>{line.name}</h2>
		<button class="close" onclick={onClose}>
			<span aria-hidden="true">&times;</span> {t('allgemein.abbrechen')}
		</button>
	</div>
	{#if line.components && line.components.length > 0 && onZutaten}
		<div class="zutaten">
			<span class="zutaten-liste">{line.components.map((c) => (c.qty > 1 ? c.qty + '× ' + c.name : c.name)).join(', ')}</span>
			<button class="zutaten-aendern" onclick={() => onZutaten(splitOne && line.qty > 1 ? 'one' : 'all')}>{t('position.zutatenAendern')}</button>
		</div>
	{/if}
	<p class="unit-price">
		{t('position.proStueck', { preis: betrag(effectiveUnitPrice) })}
		{#if line.priceOverride != null || priceText.trim() !== ''}
			<span class="original">{t('position.statt', { preis: betrag(line.basePrice) })}</span>
		{/if}
	</p>

	<!-- Stepper bleibt IMMER sichtbar, auch während des Abspaltens (hands-on
	     gemeldet, 2026-09-01: "wenn ich einen artikel editiere und dann von 1
	     mit + auf 2 umschalten will, verschwindet der plus minus button ganz,
	     da dann das abspalten angezeigt wird. die mengen editierung soll
	     bleiben nach möglichkeit") -- vorher schloss `showSplitUi` den
	     Stepper komplett aus (`{#if}...{:else}`), sodass ein Tap auf "+" bei
	     qty===1 die eigenen Bedienelemente unter sich wegzog: die neue
	     Zeilensumme (qty 2) löste sofort den Abspalt-Hinweis aus, der
	     Stepper verschwand im selben Moment. Jetzt ergänzt der Hinweis den
	     Stepper nur noch, ersetzt ihn nicht mehr -- weitere Änderungen der
	     Gesamtmenge (auch mehrfaches +/-) bleiben jederzeit möglich. -->
	<div class="stepper">
		<button class="step" onclick={() => step(-1)} disabled={qty === 0} aria-label={t('position.weniger')}>
			&minus;
		</button>
		<span class="value">{qty}</span>
		<button class="step" onclick={() => step(1)} aria-label={t('position.mehr')}>+</button>
	</div>

	{#if showSplitUi}
		<p class="split-hint">
			{t('position.abspaltenHinweis', { rest: qty - 1 })}
		</p>
	{/if}

	<!-- Weiter nach oben geholt (hands-on gemeldet, 2026-08-17): steht jetzt
	     direkt unter der Menge, VOR den Feldern, die sie betrifft -- wer zuerst
	     Sonderwunsch/Preis einträgt und erst danach unten auf den Haken stößt,
	     hat den Umfang der eigenen Änderung bis dahin gar nicht gesehen. -->
	{#if qty > 1}
		<!-- Als Schalter statt nacktem Checkbox-Kästchen gestaltet (Nutzerwunsch,
		     "ggfs mit einem Slider umschaltbar") -- bleibt technisch eine echte
		     Checkbox (Tastatur/Screenreader unverändert bedienbar), nur die
		     Optik ist ein Ein/Aus-Schalter, passend zur binären Bedeutung
		     (eine Einheit VS. alle). -->
		<label class="split-toggle">
			<span class="switch">
				<input type="checkbox" bind:checked={splitOne} />
				<span class="track"><span class="thumb"></span></span>
			</span>
			<span>{t('position.abspaltenSchalter')}</span>
		</label>
		{#if !splitOne}
			<!-- Ohne Haken UND mehr als 1 Einheit: die folgenden Angaben wirken
			     auf die ganze Zeile, nicht nur auf die eine, die man vielleicht im
			     Kopf hat (hands-on gemeldet, 2026-08-17: "soll der bedienung auch
			     mitgeteilt werden, dass dies dann alle artikel ändert"). -->
			<p class="all-hint">{t('position.aendertAlle', { anzahl: qty })}</p>
		{/if}
	{/if}

	<label class="field">
		<span>{t('position.sonderwunsch')}</span>
		<input type="text" bind:value={note} placeholder={t('position.sonderwunschPlatzhalter')} />
	</label>

	{#if noteMemory.recentFor(line.productId).length > 0}
		<div class="note-chips">
			{#each noteMemory.recentFor(line.productId) as suggestion (suggestion)}
				<button class="note-chip" onclick={() => (note = suggestion)}>{suggestion}</button>
			{/each}
		</div>
	{/if}

	{#if mayChangePrice}
		<label class="field">
			<span>{t('position.preisAbweichend')}</span>
			<input
				type="text"
				inputmode="decimal"
				bind:value={priceText}
				placeholder={line.basePrice.toFixed(2)}
			/>
		</label>
		{#if priceError}
			<p class="error">{priceError}</p>
		{/if}
	{/if}

	<p class="line-total">
		{#if showSplitUi}
			{t('position.preisEineEinheit', { preis: betrag(effectiveUnitPrice) })}
		{:else}
			{betrag(qty * effectiveUnitPrice)}
		{/if}
	</p>

	<div class="actions">
		<button class="remove" onclick={onRemove}>{t('allgemein.entfernen')}</button>
		<button class="apply" onclick={apply}>{showSplitUi ? t('position.fuerEinenUebernehmen') : t('allgemein.uebernehmen')}</button>
	</div>
</div>
</div>

<style>
	/* z-index 46/47 statt der bisherigen 40/41 -- sonst läge dieses Sheet bei
	   genügend Inhalt unsichtbar hinter `.sticky-head` in
	   tables/[id]/+page.svelte (z-index 45 seit dem 2026-09-02er
	   Warenkorb-Fix). Gleicher Fund/gleiche Lösung wie in MixSheet.svelte,
	   dort ausführlicher begründet. */
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 40%);
		z-index: 46;
	}

	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		/* Muss auf der Bottom-Nav aufsitzen -- in (bedienung) via
		   --bottom-nav-total-height ((bedienung)/+layout.svelte), das
		   automatisch mitwächst, egal wie hoch die Nav gerade ist (echter Bug,
		   hands-on gemeldet 2026-08-29: die Leiste "Bestellung senden"
		   verschwand unter der Nav, weil hier noch mit der alten, zu kurzen
		   --tap-min gerechnet wurde). Der Fallback greift in der Kasse
		   (LineEditor läuft auch dort, siehe kasse/+page.svelte) -- dort gibt
		   es keine Bottom-Nav und damit auch keine --bottom-nav-total-height. */
		bottom: var(--bottom-nav-total-height, calc(var(--tap-min) + var(--safe-bottom)));
		max-height: calc(90vh - var(--bottom-nav-total-height, calc(var(--tap-min) + var(--safe-bottom))));
		overflow-y: auto;
		/* Hintergrund kommt von .scroll-shadows (tokens.css). */
		border-radius: var(--radius) var(--radius) 0 0;
		padding: var(--space-5) var(--space-4);
		box-shadow: 0 -4px 20px rgb(0 0 0 / 15%);
		z-index: 47;
		text-align: center;
	}

	.header {
		display: flex;
		align-items: flex-start;
		justify-content: center;
		position: relative;
		margin: 0 0 var(--space-1);
	}

	h2 {
		margin: 0;
		font-size: 1.2rem;
	}

	/* Kleiner, eigener Schließen-Button -- ohne den gab es keinen Weg, den
	   Dialog bei versehentlichem Öffnen ohne Nebenwirkung (Entfernen/
	   Übernehmen) wieder zu verlassen (Nutzerfeedback). Mit sichtbarem
	   "Abbrechen"-Text statt eines bloßen Symbols, damit die Bedeutung auch
	   ohne Icon-Konvention klar ist. */
	.close {
		position: absolute;
		right: 0;
		top: -0.25em;
		display: inline-flex;
		align-items: center;
		gap: 0.25em;
		min-height: 2.2em;
		padding: 0 var(--space-2);
		border: none;
		background: none;
		color: var(--color-text-muted);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}

	.zutaten {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		margin-bottom: var(--space-3);
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-sm);
		background: var(--color-bg);
	}

	.zutaten-liste {
		flex: 1;
		min-width: 0;
		text-align: left;
		font-size: 0.9rem;
	}

	.zutaten-aendern {
		flex-shrink: 0;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-accent);
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.unit-price {
		margin: 0 0 var(--space-4);
		color: var(--color-text-muted);
	}

	.original {
		text-decoration: line-through;
		margin-left: 0.4em;
		opacity: 0.7;
	}

	.stepper {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-5);
		margin-bottom: var(--space-4);
	}

	.step {
		width: var(--tap-min);
		height: var(--tap-min);
		border-radius: 999px;
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		font-size: 1.6rem;
		font-weight: 700;
		cursor: pointer;
	}

	.step:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.value {
		min-width: 2.5ch;
		font-size: 2rem;
		font-weight: 700;
	}

	.split-hint {
		margin: 0 0 var(--space-4);
		padding: var(--space-3);
		border-radius: var(--radius-sm);
		background: var(--color-accent-soft);
		color: var(--color-text);
		font-size: 0.9rem;
	}

	/* Rein informativ (das ist die normale, erwartete Wirkung ohne Haken) --
	   deshalb kein Kasten wie .split-hint, nur ein gedämpfter Hinweistext. */
	.all-hint {
		margin: calc(-1 * var(--space-2)) 0 var(--space-4);
		text-align: left;
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		text-align: left;
		margin-bottom: var(--space-3);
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

	.note-chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin: calc(-1 * var(--space-2)) 0 var(--space-3);
	}

	.note-chip {
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text-muted);
		border-radius: 999px;
		padding: 0.3em 0.9em;
		font-size: 0.85rem;
		font-weight: 500;
		cursor: pointer;
	}

	.error {
		margin: 0 0 var(--space-3);
		color: var(--color-crit);
		font-weight: 600;
	}

	.split-toggle {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-bottom: var(--space-3);
		text-align: left;
		font-size: 0.85rem;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.switch {
		position: relative;
		flex-shrink: 0;
		display: inline-block;
		width: 2.6em;
		height: 1.5em;
	}

	.switch input {
		position: absolute;
		inset: 0;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}

	.track {
		position: absolute;
		inset: 0;
		border-radius: 999px;
		background: var(--color-border);
		transition: background-color 0.15s ease;
		/* Rein optisch -- ohne das fängt die Track/Thumb-Optik (liegt im DOM NACH
		   dem <input>, also standardmäßig obendrauf) den Klick/Tap ab, statt ihn
		   an das tatsächliche Steuerelement durchzureichen (beim Testen aufgefallen). */
		pointer-events: none;
	}

	.thumb {
		position: absolute;
		top: 0.15em;
		left: 0.15em;
		width: 1.2em;
		height: 1.2em;
		border-radius: 50%;
		background: var(--color-surface);
		box-shadow: 0 1px 2px rgb(0 0 0 / 25%);
		transition: transform 0.15s ease;
	}

	.switch input:checked ~ .track {
		background: var(--color-accent);
	}

	.switch input:checked ~ .track .thumb {
		transform: translateX(1.1em);
	}

	.switch input:focus-visible ~ .track {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
	}

	.line-total {
		margin: 0 0 var(--space-4);
		font-weight: 700;
		font-size: 1.1rem;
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

	.remove {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-crit);
	}

	.apply {
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}
</style>
