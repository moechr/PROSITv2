<script lang="ts">
	import BonBlockEditor from '$lib/components/BonBlockEditor.svelte';
	import SpeicherLeiste from '$lib/components/SpeicherLeiste.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import {
		fetchBonSettings,
		previewBonSettings,
		saveBonSettings,
		type BonBlock,
		type BonSettings,
		type BonVorschau
	} from '$lib/admin/api';

	/**
	 * Bon-Layout zum Zusammenklicken (Ebene 8, hands-on gewünscht 2026-08-13:
	 * "ein fenster bei dem ich die einzelnen bausteine zusammenklicken kann
	 * und dann eine vorschau gezeigt wird, wie der fertige bon aussieht").
	 *
	 * Links die Bausteinliste, rechts die Vorschau -- und die kommt vom
	 * Server, aus exakt demselben Renderer wie der echte Druck
	 * (`renderTicket()`/`escposPreview.ts`). "Was du hier siehst, wird auch so
	 * gedruckt" ist damit keine Absichtserklärung, sondern derselbe Code.
	 *
	 * Die früheren Einzelschalter (Preis anzeigen, Schriftgröße Artikel …)
	 * sind in den Bausteinen aufgegangen. Geblieben sind die Angaben zum
	 * GERÄT: Papierbreite, Grundschrift, Umlaut-Umschreibung -- die
	 * beschreiben den Drucker, nicht den Zettel.
	 */
	let settings = $state<BonSettings>({
		headerText: '',
		footerText: '',
		showPrices: true,
		showWaiter: true,
		asciiOnly: true,
		paperWidthMm: 58,
		font: 'a',
		titleSize: 2,
		productSize: 1,
		showOrderedAt: true,
		showPrintedAt: true,
		blocks: []
	});

	/**
	 * Was die Geräte hergeben, in der Sprache der Bedienung (hands-on
	 * gewünscht, 2026-08-13: "es soll auch möglich sein können, die font size
	 * zu variieren. was auch immer die bondrucker zulassen").
	 *
	 * ESC/POS kann Zeichengrößen bis Faktor 8 -- hier endet die Auswahl bei 3.
	 * Ab 4 passen auf 58 mm keine acht Zeichen mehr in eine Zeile; eine
	 * Einstellung, mit der man sich den Bon unbrauchbar macht, gehört nicht ins
	 * Menü.
	 */
	const groessen: { wert: 1 | 2 | 3; label: string }[] = [
		{ wert: 1, label: 'Normal' },
		{ wert: 2, label: 'Groß' },
		{ wert: 3, label: 'Sehr groß' }
	];
	let preview = $state<BonVorschau>({ zeilen: [], zeilenbreite: 32 });

	let loading = $state(true);
	let saveState = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
	let error = $state<string | null>(null);

	/**
	 * Der zuletzt gespeicherte Stand als Zeichenkette -- Vergleichsgrundlage
	 * für "gibt es ungespeicherte Änderungen?" (siehe SpeicherLeiste.svelte).
	 *
	 * Ein Vergleich statt eines "wurde etwas angefasst"-Schalters: Wer eine
	 * Größe ändert und wieder zurückstellt, hat nichts geändert -- eine
	 * Warnung dafür wäre falsch und würde die echten Warnungen entwerten.
	 */
	let gespeicherterStand = $state('');
	let dirty = $derived(!loading && JSON.stringify(settings) !== gespeicherterStand);

	async function load() {
		loading = true;
		try {
			settings = await fetchBonSettings();
			gespeicherterStand = JSON.stringify(settings);
			error = null;
			await refreshPreview();
		} catch (err) {
			error = friendlyError(err, 'Einstellungen konnten nicht geladen werden');
		} finally {
			loading = false;
		}
	}

	load();

	let previewTimer: ReturnType<typeof setTimeout> | null = null;
	async function refreshPreview() {
		try {
			preview = await previewBonSettings(settings);
		} catch {
			// Vorschau ist eine Nebensache -- ein Fehlschlag hier soll das
			// eigentliche Bearbeiten/Speichern nicht blockieren oder verbergen.
		}
	}

	/** Live-Vorschau bei jeder Änderung, leicht entprellt gegen einen Tastenanschlag-pro-Request. */
	function onFieldChange() {
		if (previewTimer) clearTimeout(previewTimer);
		previewTimer = setTimeout(refreshPreview, 250);
	}

	async function save() {
		saveState = 'saving';
		try {
			await saveBonSettings(settings);
			gespeicherterStand = JSON.stringify(settings);
			saveState = 'saved';
			setTimeout(() => {
				if (saveState === 'saved') saveState = 'idle';
			}, 2000);
		} catch (err) {
			error = friendlyError(err, 'Einstellungen konnten nicht gespeichert werden');
			saveState = 'error';
		}
	}
</script>

<svelte:head>
	<title>Verwaltung · Bon-Layout</title>
</svelte:head>

{#if error}
	<p class="error">{error}</p>
{/if}

{#if loading}
	<p class="muted">Lädt…</p>
{:else}
	<div class="layout">
		<form class="fields" onsubmit={(e) => (e.preventDefault(), save())}>
			<div class="field">
				<span>Bausteine</span>
				<p class="hint">
					Reihenfolge von oben nach unten — genau so kommt der Bon aus dem Drucker. Jeder Baustein trägt seine eigene
					Größe, Ausrichtung und Auszeichnung: fett, unterstrichen, invers, Doppeldruck, Schriftart.
				</p>
				<BonBlockEditor
					blocks={settings.blocks}
					onChange={(neu: BonBlock[]) => {
						settings.blocks = neu;
						onFieldChange();
					}}
				/>
			</div>

			<div class="field">
				<span>Papierbreite</span>
				<div class="radio-row">
					<label><input type="radio" value={58} bind:group={settings.paperWidthMm} onchange={onFieldChange} /> 58 mm</label>
					<label><input type="radio" value={80} bind:group={settings.paperWidthMm} onchange={onFieldChange} /> 80 mm</label>
				</div>
				<p class="hint">
					Gerät, nicht Layout: bestimmt, wie viele Zeichen in eine Zeile passen und wie lang die Trennlinien werden.
				</p>
			</div>

			<div class="field">
				<span>Grundschrift</span>
				<div class="radio-row">
					<label><input type="radio" value="a" bind:group={settings.font} onchange={onFieldChange} /> Standard</label>
					<label><input type="radio" value="b" bind:group={settings.font} onchange={onFieldChange} /> Schmal</label>
				</div>
				<p class="hint">
					Schmal ist die zweite Schrift des Druckers: rund ein Drittel mehr Zeichen je Zeile, dafür kleiner.
				</p>
			</div>

			<label class="checkbox">
				<input type="checkbox" bind:checked={settings.asciiOnly} onchange={onFieldChange} />
				Umlaute umschreiben (ae/oe/ue/ss)
			</label>
			<p class="hint ascii-hint">
				Sicher auf jedem Drucker, weil dann nur einfache Zeichen gesendet werden. Ausschalten, wenn das Gerät Umlaute
				korrekt darstellt — dann steht „Grüße“ statt „Gruesse“ auf dem Bon. Emoji und typografische Zeichen werden in
				beiden Fällen ersetzt, die kann kein Bondrucker.
			</p>

			<!-- Der eigentliche Speichern-Knopf steckt in der Leiste unten: Sie
			     klebt am Rand und ist von jeder Scrollposition aus erreichbar.
			     Dieser hier bleibt für die Tastatur (Enter im Formular) und für
			     alle, die ihn an der gewohnten Stelle suchen. -->
			<button type="submit" disabled={saveState === 'saving'}>
				{#if saveState === 'saving'}
					Speichert…
				{:else if saveState === 'saved'}
					Gespeichert ✓
				{:else}
					Speichern
				{/if}
			</button>
		</form>

		<div class="preview-panel">
			<h2>Vorschau</h2>
			<p class="hint">
				Mit Beispieldaten, exakt derselbe Renderer wie beim echten Druck — Größen, Fettschrift und Ausrichtung so, wie
				der Drucker sie setzt. Die Breite entspricht dem eingestellten Papier.
			</p>
			<div class="preview" style="--zeichen: {preview.zeilenbreite}">
				{#each preview.zeilen as zeile, i (i)}
					{#if zeile.art === 'leer'}
						<div class="zeile leer">&nbsp;</div>
					{:else if zeile.art === 'qr' || zeile.art === 'barcode'}
						<!--
							Kein echtes Codebild: die Vorschau zeigt, DASS dort ein Code
							steht, wie viel Platz er nimmt und was er verschlüsselt. Ein
							gezeichneter QR-Code würde eine Genauigkeit vortäuschen, die
							erst der Drucker liefern kann.
						-->
						<div class="zeile code" style="text-align: {zeile.ausrichtung}">
							<span
								class="code-feld"
								class:strich={zeile.art === 'barcode'}
								style="--kante: {zeile.groesse}"
							>
								<span class="code-art">{zeile.art === 'qr' ? 'QR-Code' : 'Strichcode'}</span>
								<span class="code-inhalt">{zeile.text}</span>
							</span>
						</div>
					{:else}
						<div
							class="zeile"
							class:linie={zeile.art === 'linie'}
							class:fett={zeile.fett}
							class:gross={zeile.groesse === 2}
							class:sehr-gross={zeile.groesse === 3}
							class:unterstrichen={zeile.unterstrichen === 1}
							class:dick-unterstrichen={zeile.unterstrichen === 2}
							class:invers={zeile.invers}
							class:doppelt={zeile.doppelt}
							class:schmal={zeile.schrift === 'b'}
							style="text-align: {zeile.ausrichtung}"
						>
							{zeile.text}
						</div>
					{/if}
				{/each}
				<div class="abriss">✂ {'- '.repeat(8)}</div>
			</div>
		</div>
	</div>

	<SpeicherLeiste
		{dirty}
		saving={saveState === 'saving'}
		gespeichert={saveState === 'saved'}
		onSave={save}
	/>
{/if}

<style>
	/* Radiogruppen und Auswahlfelder in derselben Anmutung wie die
	   Textfelder darüber -- der Editor soll wie ein Formular wirken, nicht wie
	   drei verschiedene. */
	.radio-row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2) var(--space-4);
	}

	.radio-row label {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--tap-min);
		font-weight: 400;
	}


	.muted {
		color: var(--color-text-muted);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.layout {
		display: grid;
		grid-template-columns: 1fr;
		gap: var(--space-5);
	}

	@media (min-width: 700px) {
		.layout {
			grid-template-columns: 1fr 1fr;
			align-items: start;
		}

		/* Die Vorschau bleibt stehen, während man durch die Bausteine scrollt --
		   sonst klickt man unten etwas zusammen und sieht oben nicht, was
		   daraus wird. Genau darum geht es bei diesem Editor. */
		.preview-panel {
			position: sticky;
			top: var(--space-3);
		}
	}

	.fields {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}


	.checkbox {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-weight: 600;
		cursor: pointer;
	}

	.checkbox input {
		width: 1.3rem;
		height: 1.3rem;
	}

	.fields button {
		align-self: flex-start;
		min-height: var(--tap-min);
		padding: 0 var(--space-5);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 700;
		cursor: pointer;
	}

	.fields button:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.preview-panel h2 {
		font-size: 1.05rem;
		margin: 0 0 var(--space-1);
	}

	.hint {
		margin: 0 0 var(--space-2);
		font-size: 0.82rem;
		color: var(--color-text-muted);
	}

	/* Bon-Optik: schmale, monospace "Papierrolle" -- visuell erkennbar als
	   Beleg-Vorschau, nicht als beliebiger Textblock. */
	/*
	 * Papierstreifen statt Textblock: die Breite ergibt sich aus der Anzahl
	 * Zeichen, die der Drucker in eine Zeile bekommt (`--zeichen`), die
	 * Zeilen tragen ihre echte Größe, Fettschrift und Ausrichtung. Immer
	 * heller Grund mit dunkler Schrift, unabhängig vom Farbschema der App --
	 * es ist Papier.
	 */
	.preview {
		margin: 0;
		padding: var(--space-4) var(--space-3);
		background: #fff;
		color: #111;
		border-radius: var(--radius-sm);
		box-shadow: 0 2px 10px rgb(0 0 0 / 15%);
		font-family: 'Courier New', monospace;
		font-size: 0.8rem;
		line-height: 1.35;
		/* `ch` ist im Monospace exakt eine Zeichenbreite -- so ist der Streifen
		   genau so breit wie das Papier Zeichen fasst. */
		width: calc(var(--zeichen) * 1ch + 2 * var(--space-3));
		max-width: 100%;
		overflow-x: auto;
	}

	.zeile {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.zeile.fett {
		font-weight: 700;
	}

	/* Der Drucker vervielfacht die Zeichenbreite -- dieselbe Wirkung wie hier
	   die Schriftgröße, und dieselbe Folge: weniger Zeichen je Zeile. */
	.zeile.gross {
		font-size: 1.6rem;
		line-height: 1.15;
	}

	.zeile.sehr-gross {
		font-size: 2.4rem;
		line-height: 1.1;
	}

	.zeile.unterstrichen {
		text-decoration: underline;
		text-decoration-thickness: 1px;
	}

	.zeile.dick-unterstrichen {
		text-decoration: underline;
		text-decoration-thickness: 3px;
	}

	/* Weiß auf Schwarz -- der Papierstreifen bleibt weiß, die Zeile kehrt um.
	   `inline-block` über einen inneren Rahmen wäre genauer, aber der Drucker
	   schwärzt tatsächlich die ganze Zeilenbreite. */
	.zeile.invers {
		background: #111;
		color: #fff;
	}

	/* Doppelanschlag ist kräftiger als fett, aber nicht breiter. */
	.zeile.doppelt {
		-webkit-text-stroke: 0.4px currentColor;
	}

	/* Schrift B ist schmaler -- mehr Zeichen je Zeile, kleinere Punkte. */
	.zeile.schmal {
		font-size: 0.78em;
	}

	.zeile.linie {
		color: #555;
	}

	.zeile.code {
		margin: var(--space-1) 0;
	}

	.code-feld {
		display: inline-flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		padding: var(--space-2);
		border: 2px dashed #555;
		color: #333;
		/* Kantenlänge wächst mit der eingestellten Größe -- genau das, was die
		   Modulgröße auf dem Papier bewirkt. */
		min-width: calc(var(--kante) * 3.5em);
		min-height: calc(var(--kante) * 3.5em);
		justify-content: center;
	}

	/* Ein Strichcode ist breit und flach, kein Quadrat. */
	.code-feld.strich {
		min-height: calc(var(--kante) * 1.4em);
		min-width: calc(var(--kante) * 8em);
	}

	.code-art {
		font-size: 0.7em;
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}

	.code-inhalt {
		font-weight: 700;
		overflow-wrap: anywhere;
	}

	.zeile.leer {
		height: 1.2em;
	}

	.abriss {
		margin-top: var(--space-3);
		color: #999;
		letter-spacing: 0.1em;
	}
</style>
