<script lang="ts">
	import { betrag, t } from '$lib/i18n/index.svelte';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';
	import { noteMemory } from '$lib/noteMemory.svelte';
	import type { MixChoice, Product } from '$lib/catalog.svelte';

	/**
	 * Zusammenstellen eines gemischten Getränks (Migration 0037, hands-on
	 * gewünscht 2026-08-27: "für gemischte schnäpse oder cocktails bei dem der
	 * bediener die zutaten aus einer vordefinierten liste und auch einem
	 * freitextfeld zusammenstellen kann").
	 *
	 * Eigenes Sheet statt eines Umbaus von LineEditor.svelte: Der dortige
	 * Editor bearbeitet eine BESTEHENDE Warenkorbzeile (Menge/Sonderwunsch/
	 * Preis). Hier entsteht die Zeile erst -- anderer Zeitpunkt, anderer Zweck.
	 * Gleiche Sheet-Optik wie LineEditor/ErsatzSheet, damit es sich trotzdem
	 * wie derselbe Baukasten anfühlt.
	 *
	 * Der Freitext nutzt denselben `noteMemory` wie der Sonderwunsch an jeder
	 * anderen Position -- "wenig Eis" tippt man einmal pro Abend, nicht einmal
	 * pro Getränk.
	 */
	let {
		product,
		vorbelegung,
		onConfirm,
		onClose
	}: {
		product: Product;
		/** Zusammenstellung einer Warenkorbzeile, die geändert wird -- dann "Übernehmen" statt "In den Warenkorb". */
		vorbelegung?: { components: { ingredientId: string; qty: number }[]; note?: string };
		onConfirm: (components: { ingredientId: string; name: string; qty: number }[], note: string) => void;
		onClose: () => void;
	} = $props();

	/** Menge je Zutat; 0 = nicht gewählt. Kein Set, weil "doppelter Wodka" dazugehört. */
	// Bewusst nur der Startwert: Danach gehört die Auswahl dem Sheet.
	// svelte-ignore state_referenced_locally
	let mengen = $state<Record<string, number>>(
		Object.fromEntries((vorbelegung?.components ?? []).map((c) => [c.ingredientId, c.qty]))
	);
	// svelte-ignore state_referenced_locally
	let note = $state(vorbelegung?.note ?? '');

	let choices = $derived<MixChoice[]>(product.choices ?? []);
	let gewaehlt = $derived(
		choices
			.filter((c) => (mengen[c.id] ?? 0) > 0)
			.map((c) => ({ ingredientId: c.id, name: c.name, qty: mengen[c.id] }))
	);

	/**
	 * Ein Getränk ohne jede Zutat ergibt keinen Sinn -- der Ausschank bekäme
	 * einen Bon, auf dem nur der Produktname steht. Ein reiner Freitext reicht
	 * bewusst NICHT: dafür ist das normale Produkt mit Sonderwunsch der
	 * richtige Weg, nicht dieses Sheet.
	 */
	let darfBestaetigen = $derived(gewaehlt.length > 0);

	function schritt(choice: MixChoice, delta: number) {
		if (delta > 0 && !choice.available) return;
		// Nur eine Auswahl: antippen ersetzt die bisherige, nochmal antippen
		// bleibt bei einfach.
		if (product.mixSingle) {
			mengen = delta > 0 ? { [choice.id]: 1 } : {};
			return;
		}
		const neu = Math.max(0, Math.min(9, (mengen[choice.id] ?? 0) + delta));
		mengen = { ...mengen, [choice.id]: neu };
	}

	function bestaetigen() {
		if (!darfBestaetigen) return;
		const sauber = note.trim();
		if (sauber !== '') noteMemory.remember(sauber, product.id);
		onConfirm(gewaehlt, sauber);
	}
</script>

<div class="modal-root" use:modal={{ onClose: onClose }}>
<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<!-- Nur die Zutatenliste scrollt, Titel oben und Zusatz/Bestätigen unten
     docken fest an (hands-on gewünscht, 2026-09-03: "zB beim alkoholfreien
     coktail sollen nur die zutaten gescrollt werden. den rest sticky oben
     und unten andocken") -- vorher scrollte das ganze Sheet als ein Stück
     (`.sheet` selbst mit `overflow-y:auto`), bei vielen Zutaten wanderten
     Titel UND die Bestätigen/Abbrechen-Knöpfe mit aus dem Bild. Jetzt trägt
     `.sheet` nur noch die Flex-Aufteilung, `.sheet-scroll` (bzw. die
     Zutatenliste darin) allein das Scrollen -- `.scroll-shadows` zieht
     deshalb mit dorthin, sonst griffe der Verlaufs-Trick ins Leere (die
     Klasse braucht denselben Element, das auch tatsächlich scrollt). -->
<div class="sheet">
	<div class="sheet-head">
		<h2>{t('mix.titel', { name: product.name })}</h2>
		{#if choices.length > 0}
			<p class="hint">{t(product.mixSingle ? 'mix.hinweisEine' : 'mix.hinweis')}</p>
		{/if}
	</div>

	<div class="sheet-scroll scroll-shadows">
		{#if choices.length === 0}
			<!-- Kann nur passieren, wenn in der Verwaltung noch keine Zutaten
			     hinterlegt sind. Ehrlich sagen, statt ein leeres Sheet zu zeigen. -->
			<p class="hint">
				{t('mix.keineZutaten')}
			</p>
		{:else}
			<ul class="choices">
				{#each choices as choice (choice.id)}
					{@const menge = mengen[choice.id] ?? 0}
					<li class:gewaehlt={menge > 0} class:ausverkauft={!choice.available}>
						<button class="choice-main" onclick={() => schritt(choice, 1)} disabled={!choice.available}>
							<span class="choice-name">{choice.name}</span>
							{#if !choice.available}
								<span class="tag">{t('restmengen.aus')}</span>
							{:else if choice.stock !== null && choice.stock <= 3}
								<!-- Gleiche Schwelle wie die Kachel-Warnung in der Bestellliste
								     (LOW_STOCK_THRESHOLD) -- knapp ist knapp, egal wo. -->
								<span class="tag knapp">{t('produkt.noch', { anzahl: choice.stock })}</span>
							{/if}
						</button>
						{#if menge > 0}
							<span class="menge">
								<button class="step" onclick={() => schritt(choice, -1)} aria-label={t('mix.weniger', { name: choice.name })}>−</button>
								<span class="menge-zahl">{menge}×</span>
							</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</div>

	<div class="sheet-foot">
		<label class="field">
			<span>{t('mix.zusatz')}</span>
			<input bind:value={note} placeholder={t('mix.zusatzBeispiel')} />
		</label>
		{#if noteMemory.recentFor(product.id).length > 0}
			<div class="suggestions">
				{#each noteMemory.recentFor(product.id) as vorschlag (vorschlag)}
					<button class="suggestion" onclick={() => (note = vorschlag)}>{vorschlag}</button>
				{/each}
			</div>
		{/if}

		{#if gewaehlt.length > 0}
			<p class="zusammenfassung">
				{gewaehlt.map((g) => (g.qty > 1 ? g.qty + '× ' : '') + g.name).join(', ')}
			</p>
		{/if}

		<button class="primary" onclick={bestaetigen} disabled={!darfBestaetigen}>
			{vorbelegung ? t('allgemein.uebernehmen') : t('mix.inDenWarenkorb', { preis: betrag(product.price) })}
		</button>
		<button class="close" onclick={onClose}>{t('allgemein.abbrechen')}</button>
	</div>
</div>
</div>

<style>
	/* z-index 46/47 statt der bisherigen 40/41 (hands-on gemeldet 2026-09-03,
	   beim Nachmessen des neuen Kopf/Fuß-Andockens real gefunden: die Kopfzeile
	   "... zusammenstellen" lag unsichtbar HINTER `.sticky-head` in
	   tables/[id]/+page.svelte, das seit dem 2026-09-02er Fix -- Warenkorb-
	   Knopf bei offenem Warenkorb klickbar halten -- auf z-index 45 sitzt.
	   Dieses Sheet (wie LineEditor/PaymentDialog/ErsatzSheet/ServerLineEditor/
	   GroupCancelSheet, dieselbe Ursache, gleich behoben) ist ein echter
	   Vollbild-Dialog, der die Kopfzeile bewusst überdecken soll -- anders als
	   der Warenkorb, der absichtlich UNTER der Kopfzeile bleibt, damit deren
	   eigener Umschalt-Knopf ihn wieder schließen kann. */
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
		bottom: 0;
		max-height: 85vh;
		display: flex;
		flex-direction: column;
		/* Trägt jetzt selbst den Hintergrund -- vorher kam er allein von
		   `.scroll-shadows` (dessen Hintergrund-Regel), das saß bisher direkt
		   auf `.sheet`. Jetzt sitzt `.scroll-shadows` nur noch auf
		   `.sheet-scroll`, Kopf/Fuß brauchen ihre eigene, deckende Fläche. */
		background: var(--color-surface);
		border-radius: var(--radius) var(--radius) 0 0;
		box-shadow: 0 -4px 20px rgb(0 0 0 / 15%);
		z-index: 47;
	}

	.sheet-head {
		flex-shrink: 0;
		padding: var(--space-5) var(--space-4) 0;
	}

	.sheet-scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 0 var(--space-4);
	}

	.sheet-foot {
		flex-shrink: 0;
		padding: var(--space-3) var(--space-4) 0;
		/* Wie alle Sheets: nicht hinter dem Home-Indicator enden. */
		padding-bottom: calc(var(--space-5) + var(--safe-bottom));
	}

	h2 {
		margin: 0 0 var(--space-2);
		font-size: 1.15rem;
	}

	.hint {
		margin: 0 0 var(--space-3);
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.choices {
		list-style: none;
		margin: 0 0 var(--space-2);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.choices li {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		overflow: hidden;
	}

	.choices li.gewaehlt {
		border-color: var(--color-accent);
		background: var(--color-accent-soft);
	}

	.choices li.ausverkauft {
		opacity: 0.55;
	}

	.choice-main {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
	}

	.choice-name {
		flex: 1;
		min-width: 0;
	}

	.tag {
		flex-shrink: 0;
		font-size: 0.72rem;
		font-weight: 700;
		text-transform: uppercase;
		color: var(--color-crit);
	}

	.tag.knapp {
		color: var(--color-warn);
	}

	.menge {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		padding-right: var(--space-2);
		flex-shrink: 0;
	}

	/* 44px Mindestgröße (HIG-Abgleich 2026-11-17, vorher 32px). */
	.step {
		width: 2.75rem;
		height: 2.75rem;
		border-radius: 999px;
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: 1.1rem;
		line-height: 1;
		cursor: pointer;
	}

	.menge-zahl {
		min-width: 2ch;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin-bottom: var(--space-3);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.suggestions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin-bottom: var(--space-3);
	}

	.suggestion {
		padding: 0.3em 0.7em;
		border-radius: 999px;
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text-muted);
		font: inherit;
		font-size: 0.8rem;
		cursor: pointer;
	}

	.zusammenfassung {
		margin: 0 0 var(--space-3);
		font-size: 0.9rem;
		font-weight: 600;
	}

	.primary,
	.close {
		width: 100%;
		min-height: var(--tap-min);
		border-radius: var(--radius);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
		margin-bottom: var(--space-2);
	}

	.primary {
		border: 1px solid transparent;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.primary:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.close {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
	}
</style>
