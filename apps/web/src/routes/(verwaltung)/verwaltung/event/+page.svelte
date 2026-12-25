<script lang="ts">
	import Seitenkopf from '$lib/components/admin/Seitenkopf.svelte';
	import KlappHinweis from '$lib/components/admin/KlappHinweis.svelte';
	import { t } from '$lib/i18n/index.svelte';
	import { friendlyError } from '$lib/friendlyError';
	import Loading from '$lib/components/Loading.svelte';
	import SpeicherLeiste from '$lib/components/SpeicherLeiste.svelte';
	import { fetchEvent, saveEvent, type AdminEvent } from '$lib/admin/api';

	/**
	 * Event-Profil (Ebene 11) -- die Betriebseinstellungen des Fests,
	 * bewusst minimal gehalten (kein Kassenbon-Impressum-Feld
	 * nötig, das deckt bon_settings/bon.ts bereits frei ab). Ein deployter
	 * Server bedient genau ein laufendes Fest, deshalb kein Auswahl-Dropdown,
	 * nur ein einzelnes Formular für "das aktuelle Event".
	 *
	 * Die vier Schalter unten (Sofortabrechnung/Rückgeld als Trinkgeld/
	 * Halte-Pause/Unbedruckte Positionen) zogen hierher aus dem geräte-lokalen
	 * Einstellmenü bzw. (Sofortabrechnung) vom Tisch-Umschalter (hands-on
	 * gemeldet, 2026-08-08: "das sind alles einstellungen die in die
	 * verwaltung sollen... die direktabrechnug soll global eingestellt werden
	 * können und nicht tischweise") -- gelten jetzt für alle Geräte/Tische
	 * gleichzeitig statt pro Gerät bzw. pro Tisch einzeln, siehe
	 * catalog.svelte.ts (`eventSettings`) für die konsumierende Seite.
	 */
	let event = $state<AdminEvent | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let saving = $state(false);
	let savedNotice = $state(false);

	let name = $state('');
	let sofortabrechnungEnabled = $state(false);
	let tipAsChangeEnabled = $state(false);
	let graceHoldEnabled = $state(false);
	let keepUnprintedVisible = $state(false);
	let confirmBeforePayment = $state(false);
	let direktverkaufEnabled = $state(false);
	let allowOversell = $state(false);
	let prioritizeDirektverkauf = $state(false);
	let tableEntryMode = $state<'liste' | 'nummer'>('liste');
	let showPrepTimeOnMenu = $state(false);
	let priceOverrideEnabled = $state(false);
	let productPickerMode = $state<'kacheln' | 'suche'>('kacheln');
	let rundgangEnabled = $state(true);
	let returnToTablesAfterOrder = $state(true);
	let telemetrieEnabled = $state(false);

	/**
	 * Alle Werte des Formulars in einer Zeichenkette -- Vergleichsgrundlage für
	 * "gibt es ungespeicherte Änderungen?" (siehe SpeicherLeiste.svelte).
	 *
	 * Verglichen statt "wurde etwas angefasst": Wer einen Schalter umlegt und
	 * wieder zurück, hat nichts geändert. Eine Warnung dafür würde die echten
	 * Warnungen entwerten.
	 */
	let aktuellerStand = $derived(
		JSON.stringify([
			name,
			sofortabrechnungEnabled,
			tipAsChangeEnabled,
			graceHoldEnabled,
			keepUnprintedVisible,
			confirmBeforePayment,
			direktverkaufEnabled,
			allowOversell,
			prioritizeDirektverkauf,
			tableEntryMode,
			showPrepTimeOnMenu,
			priceOverrideEnabled,
			productPickerMode,
			rundgangEnabled,
			returnToTablesAfterOrder,
			telemetrieEnabled
		])
	);
	let gespeicherterStand = $state('');
	let dirty = $derived(!loading && gespeicherterStand !== '' && aktuellerStand !== gespeicherterStand);

	async function load() {
		loading = true;
		try {
			event = await fetchEvent();
			name = event.name;
			sofortabrechnungEnabled = event.sofortabrechnungEnabled;
			tipAsChangeEnabled = event.tipAsChangeEnabled;
			graceHoldEnabled = event.graceHoldEnabled;
			keepUnprintedVisible = event.keepUnprintedVisible;
			confirmBeforePayment = event.confirmBeforePayment;
			direktverkaufEnabled = event.direktverkaufEnabled;
			allowOversell = event.allowOversell;
			prioritizeDirektverkauf = event.prioritizeDirektverkauf;
			tableEntryMode = event.tableEntryMode;
			showPrepTimeOnMenu = event.showPrepTimeOnMenu;
			priceOverrideEnabled = event.priceOverrideEnabled;
			productPickerMode = event.productPickerMode;
			rundgangEnabled = event.rundgangEnabled;
			returnToTablesAfterOrder = event.returnToTablesAfterOrder;
			telemetrieEnabled = event.telemetrieEnabled ?? false;
			gespeicherterStand = aktuellerStand;
			error = null;
		} catch (err) {
			error = friendlyError(err, t('event.ladenFehler'));
		} finally {
			loading = false;
		}
	}

	load();

	async function save() {
		const trimmed = name.trim();
		if (!trimmed || !event) return;
		saving = true;
		savedNotice = false;
		// `...rest` statt jedes Feld einzeln aufzuzählen (Regression sonst schon
		// mehrfach real aufgetreten, zuletzt beim Hinzufügen von
		// posKasseReceiptMode/posKassePrintInstanceId, 2026-08-10 -- dieses
		// Formular hat für die beiden keine eigenen Felder, ohne Spread wäre
		// die POS-Kasse-Druckerzuordnung bei jedem Speichern hier stillschweigend
		// auf 'aus'/null zurückgesetzt worden). Robust gegen jedes künftige neue
		// Event-Feld, das diese Seite nicht selbst verwaltet.
		const { id, ...rest } = event;
		const patch = {
			...rest,
			name: trimmed,
			sofortabrechnungEnabled,
			tipAsChangeEnabled,
			graceHoldEnabled,
			keepUnprintedVisible,
			confirmBeforePayment,
			direktverkaufEnabled,
			allowOversell,
			prioritizeDirektverkauf,
			tableEntryMode,
			showPrepTimeOnMenu,
			priceOverrideEnabled,
			productPickerMode,
			rundgangEnabled,
			returnToTablesAfterOrder,
			telemetrieEnabled
		};
		try {
			await saveEvent(patch);
			event = event ? { ...event, ...patch } : event;
			gespeicherterStand = aktuellerStand;
			error = null;
			savedNotice = true;
			setTimeout(() => (savedNotice = false), 2500);
		} catch (err) {
			error = friendlyError(err, t('event.speichernFehler'));
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head>
	<title>{t('event.seitentitel')}</title>
</svelte:head>

<section>
	<Seitenkopf titel={t('verwaltung.reiter.event')}>
		<p>{t('event.hinweis')}</p>
	</Seitenkopf>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if loading}
		<Loading />
	{:else}
		<form class="event-form" onsubmit={(e) => (e.preventDefault(), save())}>
			<label class="field">
				{t('event.name')}
				<input type="text" bind:value={name} required />
			</label>

			<!-- 2-spaltiges Grid ab 900px (gleiches Muster wie bon/+page.svelte)
			     statt einer einzigen langen Kette -- auf einem breiten
			     Desktop-Bildschirm blieb sonst der Großteil der Fläche neben
			     dieser Liste ungenutzt (hands-on gemeldet, 2026-08-24). Jeder
			     Schalter samt Erklärtext steckt in einer eigenen `.toggle`-Karte,
			     das macht die Liste bei zwei Spalten weiterhin klar
			     scannbar statt einer durchlaufenden Wand aus Text. -->
			<div class="toggle-grid">
				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={sofortabrechnungEnabled} />
						{t('event.sofortabrechnung')}
					</label>
					<KlappHinweis>
						<p class="field-hint">
							{t('event.sofortabrechnungHinweis')}
						</p>
					</KlappHinweis>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={tipAsChangeEnabled} />
						{t('event.trinkgeld')}
					</label>
					<KlappHinweis>
						<p class="field-hint">{t('event.trinkgeldHinweis')}</p>
					</KlappHinweis>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={confirmBeforePayment} />
						{t('event.bestaetigung')}
					</label>
					<KlappHinweis>
						<p class="field-hint">
							{t('event.bestaetigungHinweis')}
						</p>
					</KlappHinweis>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={graceHoldEnabled} />
						{t('event.haltePause')}
					</label>
					<KlappHinweis>
						<p class="field-hint">
							{t('event.haltePauseHinweis')}
						</p>
					</KlappHinweis>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={keepUnprintedVisible} />
						{t('event.unbedruckt')}
					</label>
					<KlappHinweis>
						<p class="field-hint">
							{t('event.unbedrucktHinweisA')} <strong>{t('event.unbedrucktHinweisB')}</strong>
							{t('event.unbedrucktHinweisC')}
						</p>
						<p class="field-hint">
							{t('event.unbedrucktVoraussetzung')}
						</p>
					</KlappHinweis>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={direktverkaufEnabled} />
						{t('event.direktverkauf')}
					</label>
					<KlappHinweis>
						<p class="field-hint">
							{t('event.direktverkaufHinweis')}
						</p>
					</KlappHinweis>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={prioritizeDirektverkauf} />
						{t('event.direktZuerst')}
					</label>
					<KlappHinweis>
						<p class="field-hint">
							{t('event.direktZuerstHinweis')}
						</p>
					</KlappHinweis>
				</div>

				<div class="toggle">
					<!-- Bewusst kein Ja/Nein-Haken, sondern zwei benannte Wege (hands-on
					     gewünscht, 2026-08-13): beide sind gleichwertig, welcher der
					     schnellere ist, hängt am Aufbau. Ein Haken "Zahlenfeld an"
					     würde einen davon zur Ausnahme erklären. -->
					<span class="checkbox-field">{t('event.tischauswahl')}</span>
					<div class="radio-row">
						<label class="radio-field">
							<input type="radio" value="liste" bind:group={tableEntryMode} />
							{t('tische.liste')}
						</label>
						<label class="radio-field">
							<input type="radio" value="nummer" bind:group={tableEntryMode} />
							{t('event.zahlenfeld')}
						</label>
					</div>
					<KlappHinweis>
						<p class="field-hint">
							{t('event.tischauswahlHinweis')}
						</p>
					</KlappHinweis>
				</div>

				<div class="toggle">
					<!-- Feedback Weihnachtsfeier 2026-12-19 (Migration 0057): wer auf
					     dem gerade abgeschlossenen Tisch stehen blieb, bestellte am
					     nächsten Tisch versehentlich weiter auf den alten. -->
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={returnToTablesAfterOrder} />
						{t('event.zurueckZurTischliste')}
					</label>
					<KlappHinweis>
						<p class="field-hint">
							{t('event.zurueckZurTischlisteHinweis')}
						</p>
					</KlappHinweis>
				</div>

				<div class="toggle">
					<!-- Gleiches Muster wie "Tischauswahl öffnet mit" darüber (hands-on
					     gewünscht, 2026-09-02, nach mehreren Mockup-Runden zu
					     "Produktsuche über verbleibende Buchstaben"): zwei
					     gleichwertige Wege statt eines Ja/Nein-Hakens. Jede Person kann
					     das für sich selbst übersteuern (Umschalter im Kopf der
					     Bestellansicht/Kasse, siehe PreferencesSheet.svelte) -- diese
					     Einstellung ist nur der Standard für alle, die keine eigene
					     Wahl getroffen haben. -->
					<span class="checkbox-field">{t('event.produktauswahl')}</span>
					<div class="radio-row">
						<label class="radio-field">
							<input type="radio" value="kacheln" bind:group={productPickerMode} />
							{t('event.kacheln')}
						</label>
						<label class="radio-field">
							<input type="radio" value="suche" bind:group={productPickerMode} />
							{t('event.buchstabensuche')}
						</label>
					</div>
					<KlappHinweis>
						<p class="field-hint">
							{t('event.produktauswahlHinweis')}
						</p>
					</KlappHinweis>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={showPrepTimeOnMenu} />
						{t('event.zubereitungsdauer')}
					</label>
					<KlappHinweis>
						<p class="field-hint">
							{t('event.zubereitungsdauerHinweis')}
						</p>
					</KlappHinweis>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={priceOverrideEnabled} />
						{t('event.preisAnpassen')}
					</label>
					<KlappHinweis>
						<p class="field-hint">
							{t('event.preisAnpassenHinweis')}
						</p>
					</KlappHinweis>
				</div>

				<div class="toggle">
					<!-- Einziger Schalter hier, der nichts am Betrieb ändert, sondern
					     am Lernen (Migration 0051, hands-on gewünscht 2026-10-02):
					     Der Rundgang läuft über die ECHTE Oberfläche und löst ECHTE
					     Bestellungen aus. Deshalb gehört er abschaltbar hierher und
					     nicht fest eingebaut -- und deshalb steht im Hinweis, was er
					     im laufenden Betrieb anrichtet. -->
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={rundgangEnabled} />
						{t('event.rundgang')}
					</label>
					<KlappHinweis>
						<p class="field-hint">
							{t('event.rundgangHinweis')}
						</p>
						<p class="field-hint">
							{t('event.rundgangEcht')}
						</p>
					</KlappHinweis>
				</div>

				<div class="toggle">
					<!-- docs/konzept-telemetrie.md (Migration 0059) -->
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={telemetrieEnabled} />
						{t('event.telemetrie')}
					</label>
					<p class="field-hint">
						{t('event.telemetrieHinweis')}
					</p>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={allowOversell} />
						{t('event.ueberverkauf')}
					</label>
					<KlappHinweis>
						<p class="field-hint">
							{t('event.ueberverkaufHinweis')}
						</p>
					</KlappHinweis>
				</div>
			</div>

			<!-- Bleibt an der gewohnten Stelle (und für Enter im Formular); der
			     mitlaufende Knopf steckt in der Leiste unten. -->
			<button type="submit" disabled={saving}>{t('speichern.speichern')}</button>
			{#if savedNotice}<span class="saved">{t('event.gespeichert')}</span>{/if}
		</form>

		<SpeicherLeiste {dirty} {saving} gespeichert={savedNotice} onSave={save} />
	{/if}
</section>

<section>
	<h2>{t('event.zugriff')}</h2>
	<!-- Der frühere globale Verwaltungs-PIN ist entfallen (Migration 0031,
	     hands-on entschieden 2026-08-16): Wer welche Ansicht öffnen darf und
	     ob dabei ein PIN abgefragt wird, steht jetzt je Person unter Personal.
	     Zwei nebeneinanderliegende Sperren mit unterschiedlicher Logik hätten
	     sich gegenseitig erklären müssen. -->
	<p class="hint">
		{t('event.zugriffHinweisA')} <a href="/verwaltung/personal">{t('verwaltung.reiter.personal')}</a>{t('event.zugriffHinweisB')}
	</p>
</section>

<style>
	section {
		margin-bottom: var(--space-6);
	}

	h2 {
		font-size: 1.05rem;
		margin: 0 0 var(--space-2);
	}

	.hint {
		margin: 0 0 var(--space-3);
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.event-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
		/* Nur das Namensfeld bleibt schmal -- die Breitenbegrenzung stand
		   früher am ganzen `.event-form` und quetschte damit auch das
		   Schalter-Grid darunter auf dieselbe schmale Spalte. */
		max-width: 24rem;
	}

	.field input {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
		color: var(--color-text);
	}

	/* Ein-/zweispaltig je nach Platz (identisches Muster wie bon/+page.svelte
	   -- dort schon gegen dasselbe Problem einer zu schmalen Desktop-Spalte
	   eingeführt). */
	.toggle-grid {
		display: grid;
		grid-template-columns: 1fr;
		gap: var(--space-4);
	}

	@media (min-width: 900px) {
		.toggle-grid {
			grid-template-columns: 1fr 1fr;
		}
	}

	/* Jeder Schalter als eigene kleine Karte statt loser Zeilen -- bei zwei
	   Spalten sonst schwer auseinanderzuhalten, welcher Erklärtext zu
	   welchem Haken gehört. */
	.toggle {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding: var(--space-3);
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
	}

	.checkbox-field {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 2rem;
		font-size: 0.9rem;
		font-weight: 600;
	}

	/* Platz für das ⓘ oben rechts (KlappHinweis), nur solange es da ist. */
	@media (max-width: 1279px) {
		.toggle > .checkbox-field {
			padding-right: var(--space-6);
		}
	}

	.checkbox-field input {
		width: 1.2rem;
		height: 1.2rem;
	}

	/* Zwei gleichwertige Wege nebeneinander, mit derselben Trefferfläche wie
	   die Haken darüber -- auf einem Touchpanel wird das hier getippt. */
	.radio-row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2) var(--space-4);
	}

	.radio-field {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--tap-min);
		font-size: 0.9rem;
	}

	.radio-field input {
		width: 1.2rem;
		height: 1.2rem;
	}

	.field-hint {
		margin: 0;
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	button[type='submit'] {
		align-self: flex-start;
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}

	.saved {
		font-size: 0.85rem;
		color: var(--color-ok, var(--color-accent));
	}

	.saved {
		font-size: 0.85rem;
		color: var(--color-ok, var(--color-accent));
	}

</style>
