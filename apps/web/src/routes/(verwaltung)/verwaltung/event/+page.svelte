<script lang="ts">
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
			productPickerMode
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
			gespeicherterStand = aktuellerStand;
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Event konnte nicht geladen werden');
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
			productPickerMode
		};
		try {
			await saveEvent(patch);
			event = event ? { ...event, ...patch } : event;
			gespeicherterStand = aktuellerStand;
			error = null;
			savedNotice = true;
			setTimeout(() => (savedNotice = false), 2500);
		} catch (err) {
			error = friendlyError(err, 'Event konnte nicht gespeichert werden');
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head>
	<title>Verwaltung · Event</title>
</svelte:head>

<section>
	<h2>Event</h2>
	<p class="hint">Name des Fests und Event-weite Einstellungen für alle Geräte/Tische gleichzeitig.</p>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if loading}
		<Loading />
	{:else}
		<form class="event-form" onsubmit={(e) => (e.preventDefault(), save())}>
			<label class="field">
				Name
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
						Sofortabrechnung
					</label>
					<p class="field-hint">
						Gilt für alle Tische: Zahldialog poppt nach jeder gesendeten Bestellung automatisch auf, statt nur manuell aus dem
						Tisch-Status heraus.
					</p>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={tipAsChangeEnabled} />
						Rückgeld darf als Trinkgeld verbucht werden
					</label>
					<p class="field-hint">Blendet im Zahldialog die Option "Gast lässt das Rückgeld als Trinkgeld da" ein.</p>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={confirmBeforePayment} />
						Bestätigung vor dem Kassieren
					</label>
					<p class="field-hint">
						Zeigt vor "Als bezahlt markieren" eine kurze Rückfrage mit dem Betrag -- gegen Fehltipps beim schnellen Kassieren.
					</p>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={graceHoldEnabled} />
						Kurze Halte-Pause vor dem Nachrücken
					</label>
					<p class="field-hint">
						Testweise -- verzögert, dass eine abgeschlossene Position in "Offene Bestellungen" sofort verschwindet, gegen
						Fehltipps beim schnellen Abarbeiten.
					</p>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={keepUnprintedVisible} />
						Unbedruckte Positionen bleiben sichtbar
					</label>
					<p class="field-hint">
						Eine abgeschlossene Position bleibt in „Offene Bestellungen" stehen, bis ihr Bon <strong>bestätigt gedruckt</strong>
						ist. Kommt keiner — Drucker aus, keiner zugeordnet, Auftrag zu alt —, steht sie weiterhin da, mit dem Grund und
						einem Knopf zum Nachdrucken. Ohne diese Einstellung verschwindet sie sofort, und niemand merkt es, wenn kein Papier
						kam.
					</p>
					<p class="field-hint">
						Voraussetzung ist, dass wirklich gedruckt wird: ohne angeschlossenen Drucker wird die Liste nie leer.
					</p>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={direktverkaufEnabled} />
						Direktverkauf (Bon-Verkauf)
					</label>
					<p class="field-hint">
						Blendet in der Bedienung eine eigene Kasse ein: Artikel wählen, sofort kassieren, Bon mit Nummer drucken -- der
						Gast holt sich die Ware damit an der zuständigen Ausgabestelle ab, ohne dass dort Geld fließt.
					</p>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={prioritizeDirektverkauf} />
						Direktverkäufe zuerst abarbeiten
					</label>
					<p class="field-hint">
						Beim Direktverkauf steht der Gast vor der Ausgabe und wartet, während eine Tischbestellung erst noch ausgetragen
						wird. Mit dieser Einstellung nimmt „1×" in „Insgesamt herzustellen" innerhalb einer Position zuerst die
						Direktverkäufe, danach wie gewohnt nach Eingang. Aus bedeutet: streng nach Eingang, egal woher.
					</p>
				</div>

				<div class="toggle">
					<!-- Bewusst kein Ja/Nein-Haken, sondern zwei benannte Wege (hands-on
					     gewünscht, 2026-08-13): beide sind gleichwertig, welcher der
					     schnellere ist, hängt am Aufbau. Ein Haken "Zahlenfeld an"
					     würde einen davon zur Ausnahme erklären. -->
					<span class="checkbox-field">Tischauswahl öffnet mit</span>
					<div class="radio-row">
						<label class="radio-field">
							<input type="radio" value="liste" bind:group={tableEntryMode} />
							Tischliste
						</label>
						<label class="radio-field">
							<input type="radio" value="nummer" bind:group={tableEntryMode} />
							Zahlenfeld
						</label>
					</div>
					<p class="field-hint">
						In einem Zelt mit vielen durchnummerierten Tischen ist die Nummer schneller getippt als in einer Liste gesucht;
						bei wenigen, benannten Tischen ist die Liste schneller und verzeihender. Der jeweils andere Weg bleibt immer
						erreichbar -- die Einstellung entscheidet nur, was beim Öffnen schon offen ist.
					</p>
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
					<span class="checkbox-field">Produktauswahl öffnet mit</span>
					<div class="radio-row">
						<label class="radio-field">
							<input type="radio" value="kacheln" bind:group={productPickerMode} />
							Kategorie-Kacheln
						</label>
						<label class="radio-field">
							<input type="radio" value="suche" bind:group={productPickerMode} />
							Buchstaben-Suche
						</label>
					</div>
					<p class="field-hint">
						Die Buchstaben-Suche zeigt beim Tippen nur noch Buchstaben an, die zu einem Artikel führen können -- gedacht für
						lange Speisekarten, bei denen die Kategorie-Kacheln viel Wischen brauchen. Der jeweils andere Weg bleibt über den
						Umschalter im Kopf jederzeit erreichbar.
					</p>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={showPrepTimeOnMenu} />
						Geschätzte Zubereitungsdauer an der Artikel-Kachel zeigen
					</label>
					<p class="field-hint">
						Nur bei Artikeln, für die sich schon ein Mittelwert gebildet hat ("dauert normalerweise ~X Min"). Wer danach
						gefragt wird, wird es beim Bestellen gefragt, nicht erst hinterher -- die Statusansicht zeigt die Schätzung
						weiterhin unabhängig von dieser Einstellung.
					</p>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={priceOverrideEnabled} />
						Preis pro Position darf angepasst werden
					</label>
					<p class="field-hint">
						Erlaubt der Bedienung/Kasse, den Preis einer einzelnen Position abweichend vom Listenpreis einzutragen (z. B.
						Kulanz, Sonderpreis). Bei aus wird das Preisfeld beim Bearbeiten gar nicht erst angezeigt, nicht nur gesperrt.
					</p>
				</div>

				<div class="toggle">
					<label class="checkbox-field">
						<input type="checkbox" bind:checked={allowOversell} />
						Ausverkauftes trotzdem bestellbar
					</label>
					<p class="field-hint">
						Der gezählte Bestand stimmt selten genau: jemand holt eine Kiste, ohne sie zu buchen, oder der Anfangsbestand war
						geschätzt. Mit dieser Einstellung wird trotzdem gebucht, statt die Position als ausverkauft abzulehnen. Der
						Bestand läuft dabei ins Minus -- „−3“ heißt dann „drei mehr verkauft als gezählt“ und ist genau der Hinweis, den
						die Nachzählung braucht.
					</p>
				</div>
			</div>

			<!-- Bleibt an der gewohnten Stelle (und für Enter im Formular); der
			     mitlaufende Knopf steckt in der Leiste unten. -->
			<button type="submit" disabled={saving}>Speichern</button>
			{#if savedNotice}<span class="saved">Gespeichert.</span>{/if}
		</form>

		<SpeicherLeiste {dirty} {saving} gespeichert={savedNotice} onSave={save} />
	{/if}
</section>

<section>
	<h2>Zugriff</h2>
	<!-- Der frühere globale Verwaltungs-PIN ist entfallen (Migration 0031,
	     hands-on entschieden 2026-08-16): Wer welche Ansicht öffnen darf und
	     ob dabei ein PIN abgefragt wird, steht jetzt je Person unter Personal.
	     Zwei nebeneinanderliegende Sperren mit unterschiedlicher Logik hätten
	     sich gegenseitig erklären müssen. -->
	<p class="hint">
		Zugriffsrechte und PINs stehen je Person unter <a href="/verwaltung/personal">Personal</a>. Ist dort kein
		PIN hinterlegt, wird auch keiner abgefragt.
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
		font-size: 0.9rem;
		font-weight: 600;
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
