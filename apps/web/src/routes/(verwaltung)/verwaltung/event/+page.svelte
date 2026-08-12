<script lang="ts">
	import { friendlyError } from '$lib/friendlyError';
	import { fetchEvent, saveEvent, setVerwaltungPin, type AdminEvent } from '$lib/admin/api';

	/**
	 * Event-Profil (Ebene 11) -- entspricht Bassists `info`/Betriebs-
	 * einstellungen, bewusst minimal gehalten (kein Kassenbon-Impressum-Feld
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
	let hybridModeEnabled = $state(false);
	let sofortabrechnungEnabled = $state(false);
	let tipAsChangeEnabled = $state(false);
	let graceHoldEnabled = $state(false);
	let keepUnprintedVisible = $state(false);
	let confirmBeforePayment = $state(false);
	let direktverkaufEnabled = $state(false);
	let allowOversell = $state(false);
	let prioritizeDirektverkauf = $state(false);
	let tableEntryMode = $state<'liste' | 'nummer'>('liste');

	async function load() {
		loading = true;
		try {
			event = await fetchEvent();
			name = event.name;
			hybridModeEnabled = event.hybridModeEnabled;
			sofortabrechnungEnabled = event.sofortabrechnungEnabled;
			tipAsChangeEnabled = event.tipAsChangeEnabled;
			graceHoldEnabled = event.graceHoldEnabled;
			keepUnprintedVisible = event.keepUnprintedVisible;
			confirmBeforePayment = event.confirmBeforePayment;
			direktverkaufEnabled = event.direktverkaufEnabled;
			allowOversell = event.allowOversell;
			prioritizeDirektverkauf = event.prioritizeDirektverkauf;
			tableEntryMode = event.tableEntryMode;
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Event konnte nicht geladen werden');
		} finally {
			loading = false;
		}
	}

	load();

	/**
	 * PIN-Sperre fürs Verwaltungsmenü (Ebene 11, hands-on gemeldet,
	 * 2026-08-08: "das verwaltungsmenü soll über eine pin gesperrt sein") --
	 * eigener kleiner Abschnitt statt am großen Formular oben mitzuhängen:
	 * der PIN-Wert selbst ist nie Teil von `event`/`fetchEvent()`
	 * (siehe admin/api.ts), nur `verwaltungPinSet` (ob überhaupt einer da
	 * ist), deshalb auch ein eigener Speichern-Weg.
	 */
	let pinInput = $state('');
	let pinBusy = $state(false);
	let pinError = $state('');
	let pinSavedNotice = $state(false);

	async function savePin() {
		const trimmed = pinInput.trim();
		if (!trimmed) return;
		pinBusy = true;
		pinError = '';
		try {
			await setVerwaltungPin(trimmed);
			event = event ? { ...event, verwaltungPinSet: true } : event;
			pinInput = '';
			pinSavedNotice = true;
			setTimeout(() => (pinSavedNotice = false), 2500);
		} catch (err) {
			pinError = friendlyError(err, 'PIN konnte nicht gespeichert werden');
		} finally {
			pinBusy = false;
		}
	}

	async function removePin() {
		if (!confirm('PIN-Sperre wirklich entfernen? Die Verwaltung ist danach für alle Geräte ohne PIN erreichbar.')) return;
		pinBusy = true;
		pinError = '';
		try {
			await setVerwaltungPin(null);
			event = event ? { ...event, verwaltungPinSet: false } : event;
		} catch (err) {
			pinError = friendlyError(err, 'PIN konnte nicht entfernt werden');
		} finally {
			pinBusy = false;
		}
	}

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
		const { id, verwaltungPinSet, ...rest } = event;
		const patch = {
			...rest,
			name: trimmed,
			hybridModeEnabled,
			sofortabrechnungEnabled,
			tipAsChangeEnabled,
			graceHoldEnabled,
			keepUnprintedVisible,
			confirmBeforePayment,
			direktverkaufEnabled,
			allowOversell,
			prioritizeDirektverkauf,
			tableEntryMode
		};
		try {
			await saveEvent(patch);
			event = event ? { ...event, ...patch } : event;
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
		<p class="muted">Lädt…</p>
	{:else}
		<form class="event-form" onsubmit={(e) => (e.preventDefault(), save())}>
			<label class="field">
				Name
				<input type="text" bind:value={name} required />
			</label>
			<label class="checkbox-field">
				<input type="checkbox" bind:checked={hybridModeEnabled} />
				Hybrid-Modus aktiv
			</label>

			<label class="checkbox-field">
				<input type="checkbox" bind:checked={sofortabrechnungEnabled} />
				Sofortabrechnung
			</label>
			<p class="field-hint">
				Gilt für alle Tische: Zahldialog poppt nach jeder gesendeten Bestellung automatisch auf, statt nur manuell aus dem
				Tisch-Status heraus.
			</p>

			<label class="checkbox-field">
				<input type="checkbox" bind:checked={tipAsChangeEnabled} />
				Rückgeld darf als Trinkgeld verbucht werden
			</label>
			<p class="field-hint">Blendet im Zahldialog die Option "Gast lässt das Rückgeld als Trinkgeld da" ein.</p>

			<label class="checkbox-field">
				<input type="checkbox" bind:checked={confirmBeforePayment} />
				Bestätigung vor dem Kassieren
			</label>
			<p class="field-hint">
				Zeigt vor "Als bezahlt markieren" eine kurze Rückfrage mit dem Betrag -- gegen Fehltipps beim schnellen Kassieren.
			</p>

			<label class="checkbox-field">
				<input type="checkbox" bind:checked={graceHoldEnabled} />
				Kurze Halte-Pause vor dem Nachrücken
			</label>
			<p class="field-hint">
				Testweise -- verzögert, dass eine abgeschlossene Position in "Offene Bestellungen" sofort verschwindet, gegen
				Fehltipps beim schnellen Abarbeiten.
			</p>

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

			<label class="checkbox-field">
				<input type="checkbox" bind:checked={direktverkaufEnabled} />
				Direktverkauf (Bon-Verkauf)
			</label>
			<p class="field-hint">
				Blendet in der Bedienung eine eigene Kasse ein: Artikel wählen, sofort kassieren, Bon mit Nummer drucken -- der
				Gast holt sich die Ware damit an der zuständigen Ausgabestelle ab, ohne dass dort Geld fließt.
			</p>

			<label class="checkbox-field">
				<input type="checkbox" bind:checked={prioritizeDirektverkauf} />
				Direktverkäufe zuerst abarbeiten
			</label>
			<p class="field-hint">
				Beim Direktverkauf steht der Gast vor der Ausgabe und wartet, während eine Tischbestellung erst noch ausgetragen
				wird. Mit dieser Einstellung nimmt „1×" in „Insgesamt herzustellen" innerhalb einer Position zuerst die
				Direktverkäufe, danach wie gewohnt nach Eingang. Aus bedeutet: streng nach Eingang, egal woher.
			</p>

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

			<button type="submit" disabled={saving}>Speichern</button>
			{#if savedNotice}<span class="saved">Gespeichert.</span>{/if}
		</form>
	{/if}
</section>

<section>
	<h2>Zugriff</h2>
	<p class="hint">
		{#if event?.verwaltungPinSet}
			PIN-Sperre ist aktiv -- die Verwaltung fragt bei jedem frischen Seitenaufruf danach.
		{:else}
			Kein PIN gesetzt -- die Verwaltung ist frei zugänglich, ohne Rückfrage.
		{/if}
	</p>

	{#if pinError}
		<p class="error">{pinError}</p>
	{/if}

	{#if !loading}
		<form class="pin-form" onsubmit={(e) => (e.preventDefault(), savePin())}>
			<input
				type="password"
				inputmode="numeric"
				autocomplete="off"
				bind:value={pinInput}
				placeholder={event?.verwaltungPinSet ? 'Neuer PIN' : 'PIN festlegen'}
				aria-label="Verwaltungs-PIN"
			/>
			<button type="submit" disabled={pinBusy || !pinInput.trim()}>
				{event?.verwaltungPinSet ? 'PIN ändern' : 'PIN setzen'}
			</button>
			{#if event?.verwaltungPinSet}
				<button type="button" class="danger" disabled={pinBusy} onclick={removePin}>PIN entfernen</button>
			{/if}
		</form>
		{#if pinSavedNotice}<span class="saved">Gespeichert.</span>{/if}
	{/if}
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

	.muted {
		color: var(--color-text-muted);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
	}

	.event-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		max-width: 24rem;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
	}

	.field input {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
		color: var(--color-text);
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
		margin-top: calc(var(--space-2) * -1);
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
		margin: calc(var(--space-1) * -1) 0 0;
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

	.pin-form {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		max-width: 24rem;
	}

	.pin-form input {
		flex: 1;
		min-width: 8rem;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		font: inherit;
		color: var(--color-text);
	}

	.pin-form button {
		flex-shrink: 0;
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius-sm);
		border: none;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
		cursor: pointer;
	}

	.pin-form button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.pin-form button.danger {
		background: var(--color-crit-bg);
		color: var(--color-crit);
	}
</style>
