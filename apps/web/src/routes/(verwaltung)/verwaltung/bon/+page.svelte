<script lang="ts">
	import FeldKopf from '$lib/components/admin/FeldKopf.svelte';
	import { SPRACHEN, SPRACHNAMEN, t } from '$lib/i18n/index.svelte';
	import type { TextSchluessel } from '$lib/i18n/de';
	import BonBlockEditor from '$lib/components/BonBlockEditor.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import SpeicherLeiste from '$lib/components/SpeicherLeiste.svelte';
	import { catalog } from '$lib/catalog.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import {
		fetchBonSettings,
		fetchBonVorlage,
		previewBonSettings,
		saveBonSettings,
		type BonBlock,
		type BonBlockTyp,
		type BonProfil,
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
		blocks: [],
		dvBlocks: [],
		receiptBlocks: [],
		dvTicketMode: 'je_position',
		language: 'de',
		tableTicketMode: 'je_position',
		knapperAbriss: false
	});

	/**
	 * Drei Zettel, drei Layouts (Migration 0048, hands-on: "der dv bon soll ein
	 * eigenes layout bekommen. ist auch ein ganz anderer bon typ" -- auf
	 * Rückfrage: Arbeitsbon UND Abholschein). Bewusst als Umschalter IN der
	 * Seite statt dreier eigener Reiter oben: Papierbreite, Schrift und
	 * Umlaute gelten für alle drei -- sie beschreiben den Drucker, nicht den
	 * Zettel -- und gehören deshalb auf eine gemeinsame Seite.
	 */
	const PROFILE: { id: BonProfil; label: TextSchluessel; erklaerung: TextSchluessel }[] = [
		{ id: 'tisch', label: 'bon.zettel.tisch', erklaerung: 'bon.zettel.tischErklaerung' },
		{ id: 'dv', label: 'bon.zettel.dv', erklaerung: 'bon.zettel.dvErklaerung' },
		{ id: 'abholschein', label: 'bon.zettel.abholschein', erklaerung: 'bon.zettel.abholscheinErklaerung' }
	];
	let profil = $state<BonProfil>('tisch');
	let profilInfo = $derived(PROFILE.find((p) => p.id === profil)!);

	/** Die Bausteinliste des gerade gewählten Zettels. */
	let aktuelleBloecke = $derived(
		profil === 'tisch' ? settings.blocks : profil === 'dv' ? settings.dvBlocks : settings.receiptBlocks
	);

	function bloeckeSetzen(neu: BonBlock[]) {
		if (profil === 'tisch') settings.blocks = neu;
		else if (profil === 'dv') settings.dvBlocks = neu;
		else settings.receiptBlocks = neu;
		onFieldChange();
	}

	/**
	 * Die DV-Zettel bekommen zusätzlich die Bausteine für mehrere Teile und die
	 * Abholstelle -- auf dem Tischbon steht immer genau ein Teil, dort wären
	 * sie nur Rauschen (der Editor bietet dann seine Standardauswahl an).
	 */
	const DV_ANGEBOT: BonBlockTyp[] = [
		'text',
		'tisch',
		'station',
		'artikel',
		'anmerkung',
		'anzahl',
		'positionen_preis',
		'summe',
		'preis',
		'kennung',
		'bedienung',
		'bestellzeit',
		'druckzeit',
		'qr',
		'barcode',
		'linie',
		'leerzeile'
	];

	/**
	 * Kompakt-Vorlage in den gerade gewählten Arbeitsbon laden (Migration
	 * 0053). Nur in den Editor, nicht gespeichert: Die Vorschau zeigt sofort,
	 * wie der Zettel würde, und "Speichern" bleibt die bewusste Entscheidung --
	 * die Speicherleiste meldet die ungespeicherte Änderung wie jede andere.
	 */
	async function vorlageLaden() {
		if (profil === 'abholschein') return;
		try {
			bloeckeSetzen(await fetchBonVorlage(profil));
		} catch (err) {
			error = friendlyError(err, t('bon.ladenFehler'));
		}
	}

	function profilWaehlen(neu: BonProfil) {
		if (neu === profil) return;
		profil = neu;
		// Sofort, nicht entprellt: die Vorschau soll mit dem Umschalten
		// wechseln, nicht eine Viertelsekunde lang den falschen Zettel zeigen.
		refreshPreview();
	}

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
	const groessen: { wert: 1 | 2 | 3; label: TextSchluessel }[] = [
		{ wert: 1, label: 'bon.normal' },
		{ wert: 2, label: 'bon.gross' },
		{ wert: 3, label: 'bon.sehrGross' }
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
			error = friendlyError(err, t('bon.ladenFehler'));
		} finally {
			loading = false;
		}
	}

	load();

	let previewTimer: ReturnType<typeof setTimeout> | null = null;
	async function refreshPreview() {
		// Das Profil VOR dem Abruf festhalten: kommt die Antwort erst nach einem
		// weiteren Umschalten, gehört sie zum alten Zettel und wird verworfen.
		const fuer = profil;
		try {
			const neu = await previewBonSettings(settings, fuer);
			if (fuer === profil) preview = neu;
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
			error = friendlyError(err, t('bon.speichernFehler'));
			saveState = 'error';
		}
	}
</script>

<svelte:head>
	<title>{t('bon.seitentitel')}</title>
</svelte:head>

{#if error}
	<p class="error">{error}</p>
{/if}

{#if loading}
	<Loading />
{:else}
	<div class="layout-rahmen">
	<div class="layout">
		<form class="fields" onsubmit={(e) => (e.preventDefault(), save())}>
			<div class="field">
				<span id="zettel-label">{t('bon.zettelWahl')}</span>
				<div class="profile" role="radiogroup" aria-labelledby="zettel-label">
					{#each PROFILE as p (p.id)}
						<button
							type="button"
							role="radio"
							aria-checked={profil === p.id}
							class:aktiv={profil === p.id}
							onclick={() => profilWaehlen(p.id)}>{t(p.label)}</button
						>
					{/each}
				</div>
				<p class="hint">{t(profilInfo.erklaerung)}</p>
				<!-- Ehrlich sagen, wenn ein Layout gerade gar nicht greift -- sonst
				     richtet jemand liebevoll einen Zettel ein, der nie gedruckt wird,
				     und sucht den Fehler dann am Drucker. -->
				{#if profil !== 'tisch' && !catalog.eventSettings.direktverkaufEnabled}
					<p class="hinweis">
						{t('bon.dvAus')}
					</p>
				{:else if profil === 'abholschein' && catalog.eventSettings.posKasseReceiptMode === 'aus'}
					<p class="hinweis">
						{t('bon.abholscheineAus')}
					</p>
				{/if}
			</div>

			{#if profil === 'tisch'}
				<!-- Migration 0053, hands-on 2026-12-04: Sammelzettel auch für
				     Tische, "konfigurierbar". Vorgabe bleibt je Teil. -->
				<div class="field">
					<FeldKopf hilfe={t('bon.tischSammelHinweis')}>{t('bon.aufteilung')}</FeldKopf>
					<div class="radio-row radio-spalte">
						<label>
							<input type="radio" value="je_position" bind:group={settings.tableTicketMode} onchange={refreshPreview} />
							{t('bon.jeTeil')}
						</label>
						<label>
							<input type="radio" value="sammel" bind:group={settings.tableTicketMode} onchange={refreshPreview} />
							{t('bon.tischSammelzettel')}
						</label>
					</div>
				</div>
			{/if}

			{#if profil === 'dv'}
				<div class="field">
					<FeldKopf hilfe={t('bon.sammelHinweis')}>{t('bon.aufteilung')}</FeldKopf>
					<div class="radio-row radio-spalte">
						<label>
							<input type="radio" value="je_position" bind:group={settings.dvTicketMode} onchange={refreshPreview} />
							{t('bon.jeTeil')}
						</label>
						<label>
							<input type="radio" value="sammel" bind:group={settings.dvTicketMode} onchange={refreshPreview} />
							{t('bon.sammelzettel')}
						</label>
					</div>
				</div>
			{/if}

			<div class="field">
				<FeldKopf hilfe={t('bon.bausteineHinweis')}>{t('bon.bausteine')}</FeldKopf>
				<!-- Neu aufgebaut je Zettel: sonst bliebe die Auswahl im
				     Hinzufügen-Menü vom vorigen Zettel stehen, auch wenn es den
				     Baustein dort gar nicht gibt. -->
				{#if profil !== 'abholschein'}
					<div class="vorlage">
						<FeldKopf hilfe={t('bon.vorlageHinweis')}>
							<button type="button" class="sekundaer" onclick={vorlageLaden}>{t('bon.vorlageKompakt')}</button>
						</FeldKopf>
					</div>
				{/if}
				{#key profil}
					<BonBlockEditor
						blocks={aktuelleBloecke}
						onChange={bloeckeSetzen}
						angebot={profil === 'tisch' ? undefined : DV_ANGEBOT}
					/>
				{/key}
			</div>

			<div class="field">
				<FeldKopf hilfe={t('bon.papierHinweis')}>{t('bon.papierbreite')}</FeldKopf>
				<div class="radio-row">
					<label><input type="radio" value={58} bind:group={settings.paperWidthMm} onchange={onFieldChange} /> 58 mm</label>
					<label><input type="radio" value={80} bind:group={settings.paperWidthMm} onchange={onFieldChange} /> 80 mm</label>
				</div>
			</div>

			<div class="field">
				<FeldKopf hilfe={t('bon.schmalHinweis')}>{t('bon.grundschrift')}</FeldKopf>
				<div class="radio-row">
					<label><input type="radio" value="a" bind:group={settings.font} onchange={onFieldChange} /> {t('bon.standard')}</label>
					<label><input type="radio" value="b" bind:group={settings.font} onchange={onFieldChange} /> {t('bon.schmal')}</label>
				</div>
			</div>

			<div class="field">
				<FeldKopf hilfe={t('bon.spracheHinweis')}>{t('bon.sprache')}</FeldKopf>
				<div class="radio-row">
					{#each SPRACHEN as sprache (sprache)}
						<label
							><input type="radio" value={sprache} bind:group={settings.language} onchange={onFieldChange} />
							{SPRACHNAMEN[sprache]}</label
						>
					{/each}
				</div>
			</div>

			<div class="field">
				<FeldKopf hilfe={t('bon.abrissHinweis')}>{t('bon.abriss')}</FeldKopf>
				<label class="checkbox">
					<input type="checkbox" bind:checked={settings.knapperAbriss} onchange={onFieldChange} />
					{t('bon.knapperAbriss')}
				</label>
			</div>

			<FeldKopf hilfe={t('bon.umlauteHinweis')}>
				<label class="checkbox">
					<input type="checkbox" bind:checked={settings.asciiOnly} onchange={onFieldChange} />
					{t('bon.umlaute')}
				</label>
			</FeldKopf>

			<!-- Der eigentliche Speichern-Knopf steckt in der Leiste unten: Sie
			     klebt am Rand und ist von jeder Scrollposition aus erreichbar.
			     Dieser hier bleibt für die Tastatur (Enter im Formular) und für
			     alle, die ihn an der gewohnten Stelle suchen. -->
			<button type="submit" disabled={saveState === 'saving'}>
				{#if saveState === 'saving'}
					{t('speichern.speichert')}
				{:else if saveState === 'saved'}
					{t('speichern.gespeichert')}
				{:else}
					{t('speichern.speichern')}
				{/if}
			</button>
		</form>

		<div class="preview-panel">
			<FeldKopf hilfe={t('bon.vorschauHinweis')}>
				<h2>{t('bon.vorschau', { zettel: t(profilInfo.label) })}</h2>
			</FeldKopf>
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
								<span class="code-art">{zeile.art === 'qr' ? t('bon.baustein.qr') : t('bon.baustein.barcode')}</span>
								<span class="code-inhalt">{zeile.text}</span>
							</span>
						</div>
					{:else}
						<div
							class="zeile"
							class:linie={zeile.art === 'linie'}
							class:fett={zeile.fett}
							class:gross={zeile.groesse === 2 && !zeile.nurHoch}
							class:sehr-gross={zeile.groesse === 3 && !zeile.nurHoch}
							class:hoch={zeile.groesse === 2 && zeile.nurHoch}
							class:sehr-hoch={zeile.groesse === 3 && zeile.nurHoch}
							class:unterstrichen={zeile.unterstrichen === 1}
							class:dick-unterstrichen={zeile.unterstrichen === 2}
							class:invers={zeile.invers}
							class:doppelt={zeile.doppelt}
							class:schmal={zeile.schrift === 'b'}
							style="text-align: {zeile.ausrichtung}"
						>
							{#if zeile.nurHoch}{#each zeile.text.split('\n') as teil, k (k)}<span class="streck">{teil}</span>{/each}{:else}{zeile.text}{/if}
						</div>
					{/if}
				{/each}
				<div class="abriss">✂ {'- '.repeat(8)}</div>
			</div>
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


	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.layout-rahmen {
		container-type: inline-size;
	}

	.layout {
		display: grid;
		grid-template-columns: 1fr;
		gap: var(--space-5);
	}

	/* Schmal (Handy): Vorschau oben und mitlaufend (gewünscht 2026-12-16).
	   Vorher stand sie unter allen Bausteinen, über 2000 px tiefer -- man
	   änderte etwas und sah das Ergebnis nicht. Höhe begrenzt, damit zum
	   Bearbeiten genug Platz bleibt; ein langer Bon scrollt in sich. */
	.preview-panel {
		order: -1;
		position: sticky;
		top: 0;
		z-index: 2;
		max-height: 38vh;
		overflow-y: auto;
		padding-bottom: var(--space-2);
		background: var(--color-bg);
		box-shadow: 0 6px 8px -6px rgb(0 0 0 / 25%);
	}

	/* Nach der Breite, die neben der Seitenleiste bleibt, nicht nach dem
	   Bildschirm: bei 800 px Fenster wären zwei Spalten à 260 px zu eng. */
	@container (min-width: 640px) {
		.layout {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			align-items: start;
		}

		/* Die Vorschau bleibt stehen, während man durch die Bausteine scrollt --
		   sonst klickt man unten etwas zusammen und sieht oben nicht, was
		   daraus wird. Genau darum geht es bei diesem Editor. */
		.preview-panel {
			order: 0;
			top: var(--space-3);
			max-height: none;
			overflow-y: visible;
			padding-bottom: 0;
			box-shadow: none;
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

	.vorlage {
		margin-bottom: var(--space-3);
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

	/*
	 * "Hoch" (Migration 0053): nur die Höhe wächst. Gestreckt statt größer
	 * gesetzt -- sonst passten in der Vorschau weniger Zeichen in die Zeile
	 * als auf dem Papier, und der Umbruch stimmte nicht. Die Zeilenhöhe wächst
	 * mit, damit nichts in die Nachbarzeile ragt.
	 */
	.zeile.hoch,
	.zeile.sehr-hoch {
		/* Eigener Formatierungskontext: der Abstand unter der gestreckten
		   Zeile zählt zur Zeile, statt aus ihr herauszufallen. */
		display: flow-root;
	}

	.zeile.hoch {
		--streckung: 2;
	}

	.zeile.sehr-hoch {
		--streckung: 3;
	}

	/* Je Zeile gestreckt: ein Artikel mit Zutaten sind mehrere Zeilen, und
	   jede braucht ihren eigenen Platz darunter. */
	.streck {
		display: block;
		line-height: 1.25em;
		transform: scaleY(var(--streckung));
		transform-origin: top left;
		margin-bottom: calc((var(--streckung) - 1) * 1.25em);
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

	/* Gestreckte Zeilen: der Balken muss mitwachsen -- auf der Zeile selbst
	   bliebe er einzeilig, und der gestreckte Text ragte darüber hinaus. */
	.zeile.invers:has(.streck) {
		background: none;
	}

	.zeile.invers .streck {
		background: #111;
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

	/* Umschalter zwischen den drei Zetteln: eine gemeinsame Fläche mit drei
	   gleich breiten Feldern, das gewählte gefüllt -- dieselbe Anmutung wie
	   Tischliste/Zahlenfeld in der Bedienung, damit es als "ein Zustand mit
	   drei Ausprägungen" gelesen wird und nicht als drei Aktionen. */
	.profile {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: var(--space-1);
		padding: var(--space-1);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
	}

	/* `[role='radio']` hebt die Spezifität über `.fields button` (der
	   Speichern-Knopf darüber, volle Akzentfarbe) -- bei gleicher Spezifität
	   entschiede sonst nur die Reihenfolge im Stylesheet, und die Umschalter
	   sähen alle wie Speichern-Knöpfe aus. */
	.profile button[role='radio'] {
		align-self: stretch;
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text);
		font: inherit;
		font-size: 0.9rem;
		font-weight: 600;
		line-height: 1.2;
		cursor: pointer;
	}

	.profile button[role='radio'].aktiv {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
	}

	.profile button[role='radio']:focus-visible {
		outline: 3px solid var(--color-accent);
		outline-offset: 2px;
	}

	.hinweis {
		margin: 0;
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-sm);
		background: var(--color-warn-bg);
		color: var(--color-text);
		font-size: 0.82rem;
		font-weight: 400;
	}

	.radio-spalte {
		flex-direction: column;
		gap: 0;
	}
</style>
