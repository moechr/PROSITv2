<script lang="ts">
	import { apiBase } from '$lib/api';
	import { BUILD_KENNUNG } from '$lib/appUpdate';
	import { catalog } from '$lib/catalog.svelte';
	import { persistStaffPreferences } from '$lib/auth';
	import { scrollLock } from '$lib/scrollLock';
	import { modal } from '$lib/modal';
	import { SPRACHEN, SPRACHNAMEN, i18n, t, type Sprache } from '$lib/i18n/index.svelte';
	import type { TextSchluessel } from '$lib/i18n/de';
	import {
		session,
		type FontScale,
		type TableEntryMode,
		type ProductPickerMode,
		type KeyboardLayout
	} from '$lib/session.svelte';
	import { theme, type Theme } from '$lib/theme.svelte';

	let { onClose }: { onClose: () => void } = $props();

	/** Wie in SettingsSheet.svelte begründet (Wortlaut dort): nur Host+Port, robust gegen einen ungewöhnlichen `apiBase`-Wert. */
	let serverAdresse = $derived.by(() => {
		try {
			return new URL(apiBase, window.location.origin).host;
		} catch {
			return apiBase;
		}
	});

	/**
	 * Persönliche Einstellungen (Ebene 11, hands-on gewünscht 2026-09-01):
	 * "es wäre gut, wenn es noch eine anpassbare Schriftgröße pro user
	 * gespeichert gibt ... ebenfalls per user einstellbar werden soll:
	 * bestätigung vor dem kassieren, tischauswahl öffnet mit ... dies nach
	 * Möglichkeit in einem aufrufbaren Einstellfenster unterbekommen. dort
	 * dann auch den Stand der App ablegen und den Darstellungsmodus. damit
	 * das Menü selbst wieder schlank wird."
	 *
	 * Eigenes Sheet statt eines Ausbaus von SettingsSheet.svelte -- genau der
	 * Grund, warum es das überhaupt gibt: Das Menü selbst soll schlank
	 * bleiben (Ansichtswechsel, Nachrichten, Restmengen, Abmelden), reine
	 * persönliche Vorlieben ziehen hierher um. "Darstellung" und "Stand
	 * dieser App" waren bislang direkt im Menü -- beide ziehen mit um, aus
	 * genau demselben Grund.
	 *
	 * Schriftgröße ist eine reine Geräte-Darstellungsfrage OHNE event-weites
	 * Gegenstück und wird deshalb immer als fester Wert gespeichert
	 * (session.svelte.ts, Standard "normal"). Bestätigung vor dem Kassieren
	 * und die Tischauswahl-Voreinstellung haben dagegen schon eine
	 * event-weite Vorgabe (catalog.eventSettings, Verwaltung → Event) -- hier
	 * geht es nur um eine PERSÖNLICHE Übersteuerung dieser Vorgabe, deshalb
	 * je ein dreistufiger Umschalter statt eines einfachen Ein/Aus:
	 * "Automatisch" (= kein Override, `null`) muss als dritte, eigene Option
	 * wählbar bleiben, sonst ließe sich eine einmal gesetzte Übersteuerung
	 * nie wieder zurücknehmen.
	 */
	/**
	 * Als Schieberegler statt Knopfreihe (hands-on gewünscht, 2026-09-01,
	 * nach dem ersten Blick aufs laufende Ergebnis: "kannst die die
	 * schriftgrößeneinstellung auch als font size slider anlegen?"). Der
	 * Wertebereich bleibt trotzdem die immer gleichen vier festen Stufen aus
	 * `session.svelte.ts`/`tokens.css` (keine stufenlose Größe) -- ein
	 * `<input type="range">` über den INDEX dieser Liste, nicht über die
	 * Schriftgröße selbst. Die eigentliche Vorschau ist die Seite dahinter:
	 * `session.fontScale` wirkt sofort aufs ganze Sheet, ein Ziehen am Regler
	 * zeigt live, wie es aussieht -- kein eigenes Vorschau-Element nötig.
	 */
	// Beschriftungen als Schlüssel -- übersetzt wird erst beim Anzeigen.
	const fontScaleOptions: { value: FontScale; label: TextSchluessel }[] = [
		{ value: 'klein', label: 'einstellungen.schrift.klein' },
		{ value: 'normal', label: 'einstellungen.schrift.normal' },
		{ value: 'gross', label: 'einstellungen.schrift.gross' },
		{ value: 'sehr-gross', label: 'einstellungen.schrift.sehrGross' }
	];
	let fontScaleIndex = $derived(Math.max(0, fontScaleOptions.findIndex((o) => o.value === session.fontScale)));

	function fontScaleIndexWaehlen(index: number) {
		fontScaleWaehlen(fontScaleOptions[index].value);
	}

	const themeOptions: { value: Theme; label: TextSchluessel }[] = [
		{ value: 'system', label: 'einstellungen.theme.system' },
		{ value: 'light', label: 'einstellungen.theme.hell' },
		{ value: 'dark', label: 'einstellungen.theme.dunkel' }
	];

	/** Alle vier Felder auf einmal, siehe routes/auth.ts PATCH /staff/me/preferences und lib/auth.ts's persistStaffPreferences(). */
	function speichern() {
		persistStaffPreferences();
	}

	function fontScaleWaehlen(wert: FontScale) {
		session.fontScale = wert;
		speichern();
	}

	function confirmBeforePaymentWaehlen(wert: boolean | null) {
		session.confirmBeforePayment = wert;
		speichern();
	}

	function tableEntryModeWaehlen(wert: TableEntryMode | null) {
		session.tableEntryMode = wert;
		speichern();
	}

	function productPickerModeWaehlen(wert: ProductPickerMode | null) {
		session.productPickerMode = wert;
		speichern();
	}

	/**
	 * Zog aus der Schnellsuche selbst hierher (hands-on gewünscht, 2026-09-02:
	 * "Den Alphabet Tastatur slider in die Einstellungen verlagern" -- die
	 * Suche sollte auf einem iPhone kompakter werden, jede Wahl weniger direkt
	 * darin hilft dabei). Wie Schriftgröße OHNE event-weites Gegenstück
	 * (reine Geschmacksfrage), deshalb ein einfacher Zwei-Wege-Umschalter statt
	 * eines dreistufigen mit "Automatisch".
	 */
	const keyboardLayoutOptions: { value: KeyboardLayout; label: TextSchluessel }[] = [
		{ value: 'alphabet', label: 'einstellungen.alphabet' },
		{ value: 'qwertz', label: 'einstellungen.tastatur' }
	];

	function keyboardLayoutWaehlen(wert: KeyboardLayout) {
		session.keyboardLayout = wert;
		speichern();
	}

	/**
	 * Sprache der Oberfläche (Migration 0049) -- persönlich, also am Konto
	 * gespeichert und auf jedem Gerät wieder da, auf dem sich die Person
	 * anmeldet. Die Schaltfläche zeigt die GERADE gültige Sprache als aktiv,
	 * auch wenn sie nur von Gerät oder Browser kommt: So sieht jemand, was
	 * gilt, und ein Tipp darauf macht es zur eigenen Wahl.
	 */
	function spracheWaehlen(wert: Sprache) {
		session.language = wert;
		speichern();
	}
</script>

<div class="modal-root" use:modal={{ onClose: onClose }}>
<div class="backdrop" use:scrollLock onclick={onClose} role="presentation"></div>
<div class="sheet scroll-shadows">
	<h2>{t('einstellungen.titel')}</h2>

	<!-- Ganz oben: Wer kein Deutsch liest, muss seine Sprache finden, ohne
	     den Rest dieses Blatts verstehen zu müssen. Die Sprachnamen stehen
	     deshalb in ihrer eigenen Schreibweise ("English", nicht "Englisch"). -->
	<div class="field">
		<span>{t('allgemein.sprache')}</span>
		<div class="switch">
			{#each SPRACHEN as sprache (sprache)}
				<button class:active={i18n.sprache === sprache} lang={sprache} onclick={() => spracheWaehlen(sprache)}>
					{SPRACHNAMEN[sprache]}
				</button>
			{/each}
		</div>
		<p class="hint">{t('einstellungen.sprache.hinweis')}</p>
	</div>

	<div class="field">
		<span>{t('einstellungen.schriftgroesse')}</span>
		<input
			type="range"
			class="font-scale-slider"
			min="0"
			max={fontScaleOptions.length - 1}
			step="1"
			value={fontScaleIndex}
			oninput={(e) => fontScaleIndexWaehlen(Number(e.currentTarget.value))}
			aria-label={t('einstellungen.schriftgroesse')}
			aria-valuetext={t(fontScaleOptions[fontScaleIndex].label)}
		/>
		<div class="font-scale-ticks" aria-hidden="true">
			{#each fontScaleOptions as option, i (option.value)}
				<span class:active={i === fontScaleIndex}>{t(option.label)}</span>
			{/each}
		</div>
	</div>

	<div class="field">
		<span>{t('einstellungen.darstellung')}</span>
		<div class="switch">
			{#each themeOptions as option (option.value)}
				<button class:active={theme.current === option.value} onclick={() => theme.set(option.value)}>
					{t(option.label)}
				</button>
			{/each}
		</div>
	</div>

	<div class="field">
		<span>{t('einstellungen.bestaetigung')}</span>
		<div class="switch">
			<button class:active={session.confirmBeforePayment === null} onclick={() => confirmBeforePaymentWaehlen(null)}>
				{t('einstellungen.automatisch', { wert: catalog.eventSettings.confirmBeforePayment ? t('allgemein.an') : t('allgemein.aus') })}
			</button>
			<button class:active={session.confirmBeforePayment === true} onclick={() => confirmBeforePaymentWaehlen(true)}>
				{t('einstellungen.immer')}
			</button>
			<button class:active={session.confirmBeforePayment === false} onclick={() => confirmBeforePaymentWaehlen(false)}>
				{t('einstellungen.nie')}
			</button>
		</div>
		<p class="hint">{t('einstellungen.uebersteuert')}</p>
	</div>

	<div class="field">
		<span>{t('einstellungen.tischauswahl')}</span>
		<div class="switch">
			<button class:active={session.tableEntryMode === null} onclick={() => tableEntryModeWaehlen(null)}>
				{t('einstellungen.automatisch', { wert: catalog.eventSettings.tableEntryMode === 'nummer' ? t('einstellungen.zahlenfeld') : t('einstellungen.liste') })}
			</button>
			<button class:active={session.tableEntryMode === 'liste'} onclick={() => tableEntryModeWaehlen('liste')}>
				{t('einstellungen.liste')}
			</button>
			<button class:active={session.tableEntryMode === 'nummer'} onclick={() => tableEntryModeWaehlen('nummer')}>
				{t('einstellungen.zahlenfeld')}
			</button>
		</div>
		<p class="hint">{t('einstellungen.uebersteuert')}</p>
	</div>

	<!-- Der schnelle Wechsel läuft über den Umschalter im Kopf der
	     Bestellansicht/Kasse (hands-on gewünscht, 2026-09-02: "ein eigener
	     slider ... oben in den kopf rein") -- hier v. a. der Rückweg zu
	     "Automatisch", den ein reiner Zwei-Zustand-Umschalter im Kopf nicht
	     ausdrücken kann. -->
	<div class="field">
		<span>{t('einstellungen.produktauswahl')}</span>
		<div class="switch">
			<button class:active={session.productPickerMode === null} onclick={() => productPickerModeWaehlen(null)}>
				{t('einstellungen.automatisch', { wert: catalog.eventSettings.productPickerMode === 'suche' ? t('einstellungen.suche') : t('einstellungen.kacheln') })}
			</button>
			<button class:active={session.productPickerMode === 'kacheln'} onclick={() => productPickerModeWaehlen('kacheln')}>
				{t('einstellungen.kacheln')}
			</button>
			<button class:active={session.productPickerMode === 'suche'} onclick={() => productPickerModeWaehlen('suche')}>
				{t('einstellungen.suche')}
			</button>
		</div>
		<p class="hint">{t('einstellungen.uebersteuert')}</p>
	</div>

	<!-- Zog aus der Schnellsuche selbst hierher (hands-on gewünscht,
	     2026-09-02: "Den Alphabet Tastatur slider in die Einstellungen
	     verlagern"). Kein "Automatisch"-Zustand nötig (anders als oben) --
	     reine Geschmacksfrage ohne Vorgabe aus der Verwaltung. -->
	<div class="field">
		<span>{t('einstellungen.suchtastatur')}</span>
		<div class="switch">
			{#each keyboardLayoutOptions as option (option.value)}
				<button class:active={session.keyboardLayout === option.value} onclick={() => keyboardLayoutWaehlen(option.value)}>
					{t(option.label)}
				</button>
			{/each}
		</div>
	</div>

	<!-- Nur noch der Stand, keine Knöpfe (hands-on gemeldet, 2026-08-14: "der
	     button zum app neu laden und update checken stört mich"). Die App hält
	     sich selbst aktuell (siehe appUpdate.ts); die Kennung bleibt sichtbar,
	     weil man am Gerät ablesen können muss, welcher Stand läuft. -->
	<div class="field">
		<span>{t('einstellungen.stand')}</span>
		<p class="build">{BUILD_KENNUNG}</p>
		<p class="build server-line">
			<span class="build-label">{t('anmeldung.server')}</span>
			{serverAdresse}
		</p>
	</div>

	<button class="close" onclick={onClose}>{t('allgemein.schliessen')}</button>
</div>
</div>

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 40%);
		z-index: 42;
	}

	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		max-height: 80vh;
		overflow-y: auto;
		border-radius: var(--radius) var(--radius) 0 0;
		padding: var(--space-5) var(--space-4);
		padding-bottom: calc(var(--space-5) + var(--safe-bottom));
		box-shadow: 0 -4px 20px rgb(0 0 0 / 15%);
		z-index: 43;
	}

	h2 {
		margin: 0 0 var(--space-4);
		font-size: 1.2rem;
	}

	.field {
		margin-bottom: var(--space-4);
	}

	.field > span {
		display: block;
		margin-bottom: var(--space-2);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.hint {
		margin: var(--space-1) 0 0;
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.font-scale-slider {
		width: 100%;
		/* Eigene Höhe statt der dünnen Standardspur -- leichter mit dem
		   Finger zu treffen, passend zu den großen Tippzielen sonst in der
		   App (--tap-min). `accent-color` reicht für Spur UND Griff in allen
		   aktuellen Browsern, kein eigenes Thumb-Styling nötig. */
		height: var(--tap-min);
		accent-color: var(--color-accent);
		cursor: pointer;
	}

	.font-scale-ticks {
		display: flex;
		justify-content: space-between;
		margin-top: calc(-1 * var(--space-2));
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.font-scale-ticks .active {
		color: var(--color-accent);
		font-weight: 600;
	}

	.switch {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.switch button {
		flex: 1;
		min-width: 6rem;
		min-height: var(--tap-min);
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		font-weight: 600;
		font-size: 0.9rem;
		color: var(--color-text-muted);
		text-align: center;
		cursor: pointer;
		padding: 0 var(--space-2);
	}

	.switch button.active {
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		border-color: transparent;
	}

	.build {
		margin: var(--space-1) 0 var(--space-2);
		font-family: ui-monospace, monospace;
		font-size: 0.8rem;
		color: var(--color-text-muted);
		user-select: text;
	}

	.server-line {
		margin-top: calc(-1 * var(--space-1));
		word-break: break-all;
	}

	.build-label {
		font-family: inherit;
		opacity: 0.75;
	}

	.close {
		width: 100%;
		min-height: var(--tap-min);
		border-radius: var(--radius);
		font-weight: 600;
		font-size: 0.95rem;
		cursor: pointer;
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
	}
</style>
