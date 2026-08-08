<script lang="ts">
	import { friendlyError } from '$lib/friendlyError';
	import { fetchEvent, saveEvent, type AdminEvent } from '$lib/admin/api';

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
		if (!trimmed) return;
		saving = true;
		savedNotice = false;
		const patch = {
			name: trimmed,
			hybridModeEnabled,
			sofortabrechnungEnabled,
			tipAsChangeEnabled,
			graceHoldEnabled,
			keepUnprintedVisible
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
				Eine abgeschlossene Position bleibt in "Offene Bestellungen" stehen, solange der Bon noch nicht wirklich gedruckt
				wurde -- in der Testphase ohne echten Druck bitte ausgeschaltet lassen, sonst wird die Liste nie leer.
			</p>

			<button type="submit" disabled={saving}>Speichern</button>
			{#if savedNotice}<span class="saved">Gespeichert.</span>{/if}
		</form>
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
</style>
