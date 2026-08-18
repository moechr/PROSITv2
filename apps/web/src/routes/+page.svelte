<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import Button from '$lib/components/Button.svelte';
	import { fetchStaff, type AdminStaff, type Ansicht } from '$lib/admin/api';
	import { InvalidPinError, login as loginRequest, OfflineLoginError, PinRequiredError } from '$lib/auth';
	import { friendlyError } from '$lib/friendlyError';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import { session } from '$lib/session.svelte';
	import { zugriff } from '$lib/zugriff.svelte';
	import { cacheStaff, loadCachedStaff } from '$lib/staffCache';

	/**
	 * Personalauswahl jetzt an die echte `staff`-Tabelle angebunden statt der
	 * bisherigen festen Fixture-Liste (Ebene 11, hands-on gemeldet,
	 * 2026-08-08: "dann noch die personalauswahl/login anpassen") -- die
	 * Personal-Verwaltung pflegte diese Tabelle schon länger korrekt vor
	 * (siehe verwaltung/personal/+page.svelte), nur der Login-Dropdown selbst
	 * zog bisher weiterhin aus $lib/data/mock.ts, die jetzt entfällt.
	 *
	 * Seit Trial-Branch "experiment/token-auth" (hands-on gewünscht
	 * 2026-08-18, siehe Auth-Plan-Artefakt "Auth ohne Netzzwang") ECHTES
	 * Login: revidiert absichtlich die bisherige Projekt-Entscheidung "kein
	 * Kassen-Login" (siehe docs/architecture.md) als Experiment auf einem
	 * eigenen Branch. `role` liefert weiterhin nur einen sinnvollen Default
	 * für "Ansicht", keine Einschränkung -- ein Kellner kann sich bewusst
	 * auch als Ausgabestelle/Verwaltung einloggen. Ist noch gar kein
	 * Personal angelegt (frische Installation), fällt die Auswahl auf ein
	 * Freitext-Namensfeld zurück -- ohne `staffId` gibt es dort nichts, wofür
	 * sich ein Token ausstellen ließe, `POST /login` wird dann übersprungen.
	 */
	type ViewOption = Ansicht;

	const roleToView: Record<AdminStaff['role'], ViewOption> = {
		kellner: 'bedienung',
		station: 'station',
		admin: 'verwaltung'
	};

	const alleViews: { id: ViewOption; label: string }[] = [
		{ id: 'bedienung', label: 'Bedienung' },
		{ id: 'kasse', label: 'POS-Kasse' },
		{ id: 'station', label: 'Ausgabestelle' },
		{ id: 'verwaltung', label: 'Verwaltung' }
	];

	/**
	 * Start aus der lokalen Kopie, nicht aus dem Netz (hands-on gemeldet,
	 * 2026-08-12: "die personalübersicht lädt dauerhaft nach dem app killen
	 * und öffnen"). Nach einem Neustart ohne Netz stand hier für immer
	 * "Lädt…" -- und damit kam niemand mehr in die App zurück, obwohl alles
	 * dahinter längst offlinefähig ist. Gewartet wird jetzt nur noch, wenn
	 * gar nichts Gespeichertes da ist; sonst steht die Liste sofort und
	 * frischt sich im Hintergrund auf.
	 */
	const gespeichert = loadCachedStaff();
	let staff = $state<AdminStaff[]>(gespeichert);
	let loading = $state(gespeichert.length === 0);
	let ausSpeicher = $state(gespeichert.length > 0);
	let loadError = $state<string | null>(null);
	let userId = $state(gespeichert[0]?.id ?? '');
	let manualName = $state('');
	let view = $state<ViewOption>(gespeichert[0] ? roleToView[gespeichert[0].role] : 'bedienung');

	/**
	 * Nur, was die gewählte Person darf (Migration 0031, hands-on gewünscht
	 * 2026-08-16: "ich möchte einschränken können, wer was sieht").
	 *
	 * Ohne Personalliste (Anmeldung über das Freitext-Namensfeld) bleibt alles
	 * stehen: Eine Einrichtung ohne gepflegtes Personal darf niemanden
	 * aussperren.
	 */
	let gewaehlt = $derived(staff.find((p) => p.id === userId) ?? null);
	// `?? []` zusätzlich zur Absicherung in staffCache.ts: ein Datensatz ohne
	// dieses Feld darf die Seite nicht abstürzen lassen, egal woher er kommt.
	let views = $derived(gewaehlt ? alleViews.filter((v) => (gewaehlt.allowedViews ?? []).includes(v.id)) : alleViews);

	onMount(async () => {
		try {
			const frisch = await fetchStaff();
			const vorauswahlBehalten = userId !== '' && frisch.some((p) => p.id === userId);
			staff = frisch;
			cacheStaff(frisch);
			ausSpeicher = false;
			loadError = null;
			if (!vorauswahlBehalten && frisch.length > 0) {
				userId = frisch[0].id;
				view = roleToView[frisch[0].role];
			}
		} catch (err) {
			// Mit gespeicherter Liste ist das kein Fehler, sondern Normalbetrieb
			// ohne Netz: die Namen stehen da, nur eben von vorhin.
			if (staff.length === 0) loadError = friendlyError(err, 'Personal konnte nicht geladen werden');
		} finally {
			loading = false;
		}
	});

	function selectPerson(id: string) {
		userId = id;
		pin = '';
		loginError = null;
		const person = staff.find((s) => s.id === id);
		if (!person) return;
		// Startansicht: die zur Rolle passende, sofern erlaubt -- sonst die
		// erste erlaubte. Ohne das stünde im Feld eine Ansicht, die beim
		// Einloggen sofort abgewiesen würde.
		const vorschlag = roleToView[person.role];
		const erlaubt = person.allowedViews ?? [];
		view = erlaubt.includes(vorschlag) ? vorschlag : (erlaubt[0] ?? 'bedienung');
	}

	/** PIN-Eingabe, nur sichtbar/relevant für Personen mit hinterlegtem PIN (Trial-Branch "experiment/token-auth"). */
	let pin = $state('');
	let loginError = $state<string | null>(null);
	let loggingIn = $state(false);

	async function login() {
		const person = staff.find((s) => s.id === userId) ?? null;
		const name = staff.length > 0 ? (person?.name ?? null) : manualName.trim() || null;
		loginError = null;

		// Echtes Token nur, wenn es überhaupt eine echte Person gibt -- die
		// Freitext-Anmeldung (kein Personal angelegt) bleibt wie bisher.
		if (person) {
			loggingIn = true;
			try {
				const result = await loginRequest(person.id, person.pinSet ? pin : undefined);
				session.token = result.token;
			} catch (err) {
				if (err instanceof PinRequiredError || err instanceof InvalidPinError) {
					loginError = err.message;
					loggingIn = false;
					return;
				}
				if (err instanceof OfflineLoginError) {
					// Offline, aber ein zuvor auf diesem Gerät ausgestelltes Token für
					// GENAU diese Person liegt noch vor -- dann trotzdem weiter (siehe
					// Auth-Plan: "Ist bereits ein gültiges Token ... lokal vorhanden,
					// funktioniert die Anmeldung ohne Netz weiter"). Ohne das säße die
					// Bedienung bei jedem WLAN-Aussetzer schon beim Einloggen fest.
					if (session.staffId !== person.id || !session.token) {
						loginError = err.message;
						loggingIn = false;
						return;
					}
				} else {
					loginError = friendlyError(err, 'Anmeldung fehlgeschlagen');
					loggingIn = false;
					return;
				}
			}
			loggingIn = false;
		}

		session.currentUser = name;
		session.staffId = person?.id ?? null;
		session.allowedViews = person?.allowedViews ?? [];
		session.pinSet = person?.pinSet ?? false;
		// Ein Personenwechsel schließt alles, was die vorherige Person
		// freigeschaltet hatte.
		zugriff.alleSperren();
		// Positionen, die auf eine gültige Anmeldung warteten (siehe
		// outbox.svelte.ts), jetzt erneut versuchen.
		outbox.retryAuthRequired();

		if (view === 'bedienung') goto('/tables');
		else if (view === 'kasse') goto('/kasse');
		else if (view === 'station') goto('/station');
		else if (view === 'verwaltung') goto('/verwaltung');
	}

	// Ohne erlaubte Ansicht gibt es nichts zu betreten -- dann bleibt der Knopf
	// aus, statt in eine leere Anmeldung zu laufen.
	let canLogin = $derived(staff.length > 0 ? userId !== '' && views.length > 0 : manualName.trim() !== '');
</script>

<div class="page">
	<h1>PROSIT</h1>
	<p class="subtitle">Bestellsystem für Vereinsfeste</p>

	{#if loadError}
		<p class="error">{loadError}</p>
	{/if}

	<label class="field">
		<span>Personal</span>
		{#if loading}
			<p class="muted">Lädt…</p>
		{:else if staff.length > 0}
			<select value={userId} onchange={(e) => selectPerson(e.currentTarget.value)}>
				{#each staff as person (person.id)}
					<option value={person.id}>{person.name}</option>
				{/each}
			</select>
			{#if ausSpeicher}
				<!-- Ehrlich sagen, woher die Namen kommen: wer gerade erst
				     angelegt wurde, steht noch nicht dabei. -->
				<p class="hint">Ohne Verbindung -- zuletzt bekannte Liste.</p>
			{/if}
		{:else}
			<input type="text" placeholder="Name eingeben" bind:value={manualName} />
			<p class="hint">Noch kein Personal angelegt -- Name frei eingeben, oder in der Verwaltung → Personal fest anlegen.</p>
		{/if}
	</label>

	<label class="field">
		<span>Ansicht</span>
		{#if views.length === 0}
			<!-- Person ohne jede Berechtigung: ehrlich sagen, woran es liegt.
			     Ein leeres Auswahlfeld sähe nach einem Fehler aus. -->
			<p class="hint">Für diese Person ist keine Ansicht freigegeben — in der Verwaltung → Personal ändern.</p>
		{:else}
			<select bind:value={view}>
				{#each views as v (v.id)}
					<option value={v.id}>{v.label}</option>
				{/each}
			</select>
		{/if}
	</label>

	{#if gewaehlt?.pinSet}
		<!-- Trial-Branch "experiment/token-auth": PIN wird jetzt gleich beim
		     Login geprüft (echtes Token), nicht erst beim Öffnen einer
		     kritischen Ansicht. -->
		<label class="field">
			<span>PIN</span>
			<input
				type="password"
				inputmode="numeric"
				autocomplete="off"
				placeholder="PIN eingeben"
				bind:value={pin}
			/>
		</label>
	{/if}

	{#if loginError}
		<p class="error">{loginError}</p>
	{/if}

	<Button onclick={login} disabled={!canLogin || loggingIn}>{loggingIn ? 'Wird geprüft…' : 'Einloggen'}</Button>
</div>

<style>
	.page {
		max-width: 24rem;
		margin: 0 auto;
		padding: var(--space-6) var(--space-4);
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	h1 {
		margin: 0;
		font-size: 2rem;
	}

	.subtitle {
		margin: 0;
		color: var(--color-text-muted);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
		margin: 0;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--color-text-muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.muted {
		margin: 0;
		text-transform: none;
		letter-spacing: normal;
		font-weight: 400;
	}

	.hint {
		margin: 0;
		text-transform: none;
		letter-spacing: normal;
		font-weight: 400;
		font-size: 0.8rem;
	}

	select,
	input[type='text'] {
		min-height: var(--tap-min);
		font-size: 1.05rem;
		font-weight: 600;
		color: var(--color-text);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
	}
</style>
