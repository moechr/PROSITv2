<script lang="ts">
	import { entwuerfeLoeschen } from '$lib/warenkorbEntwurf';
	import { onDestroy, onMount } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { apiBase } from '$lib/api';
	import { BUILD_KENNUNG } from '$lib/appUpdate';
	import Button from '$lib/components/Button.svelte';
	import ConnectionNotch from '$lib/components/ConnectionNotch.svelte';
	import Loading from '$lib/components/Loading.svelte';
	import { fetchStaff, type AdminStaff, type Ansicht } from '$lib/admin/api';
	import {
		login as loginRequest,
		InvalidPinError,
		OfflineLoginError,
		PinRequiredError
	} from '$lib/auth';
	import { friendlyError } from '$lib/friendlyError';
	import { outbox } from '$lib/outbox/outbox.svelte';
	import { deviceId, seedDeviceId } from '$lib/deviceId';
	import { bisErreichbar } from '$lib/bisErreichbar';
	import { fetchDeviceRoleErgebnis, stationsPfad, type DeviceRole } from '$lib/deviceRole';
	import { fetchProvisionProfileErgebnis } from '$lib/provisioning';
	import { SPRACHEN, SPRACHNAMEN, i18n, t, type Sprache } from '$lib/i18n/index.svelte';
	import type { TextSchluessel } from '$lib/i18n/de';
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
	 * Seit Ebene 11 ein ECHTES Login: `POST /login` prüft den PIN serverseitig
	 * und stellt ein signiertes Token aus (siehe $lib/auth.ts). Die frühere
	 * Projekt-Entscheidung "kein Kassen-Login" galt für ein reines
	 * LAN-Vertrauensmodell und trägt nicht mehr, seit Konfiguration von außen
	 * eingespielt werden kann.
	 *
	 * `role` liefert weiterhin nur einen Default für "Ansicht", keine
	 * Einschränkung -- was jemand darf, steht in `allowedViews`.
	 *
	 * Ist noch gar kein Personal angelegt (frische Installation), fällt die
	 * Auswahl auf ein Freitext-Namensfeld zurück und es wird KEIN Token
	 * ausgestellt -- sonst käme niemand in eine frische Installation hinein,
	 * um überhaupt Personal anzulegen.
	 */
	/**
	 * Wie in PreferencesSheet.svelte begründet (Wortlaut dort): nur Host+Port,
	 * robust gegen einen ungewöhnlichen `apiBase`-Wert.
	 */
	let serverAdresse = $derived.by(() => {
		try {
			return new URL(apiBase, window.location.origin).host;
		} catch {
			return apiBase;
		}
	});

	type ViewOption = Ansicht;

	const roleToView: Record<AdminStaff['role'], ViewOption> = {
		kellner: 'bedienung',
		station: 'station',
		admin: 'verwaltung'
	};

	// Schlüssel statt fertiger Beschriftung: Die Liste entsteht einmal, die
	// Sprache kann sich danach noch ändern (Umschalter oben).
	const alleViews: { id: ViewOption; label: TextSchluessel }[] = [
		{ id: 'bedienung', label: 'ansicht.bedienung' },
		{ id: 'kasse', label: 'ansicht.kasse' },
		{ id: 'station', label: 'ansicht.station' },
		{ id: 'verwaltung', label: 'ansicht.verwaltung' }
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

	/**
	 * Ein zugeordnetes Gerät geht beim **Einschalten** direkt in seine Ansicht
	 * (Ebene 11, Festprofil).
	 *
	 * Das ist der Teil, der ein Stationsdisplay erst zu einem Gerät macht, das
	 * man morgens nur einschaltet: Der Rechner fährt hoch, der Browser öffnet
	 * die Serveradresse -- und statt einer Anmeldemaske steht die Küche da.
	 * Ohne das hätte jeder Aufbautag denselben Handgriff an jedem Display.
	 *
	 * Bedingungen, jede aus einem eigenen Grund:
	 * - **Nur beim Öffnen der App** (`type === 'enter'`), nie bei einer
	 *   Navigation innerhalb der App. Sonst käme man über "Zurück zur
	 *   Anmeldung" nie mehr hierher, weil der Sprung sofort zurückschösse.
	 * - **Nur mit bestehender Anmeldung.** Ohne Token darf das Gerät nichts
	 *   schreiben (Fertigmelden ist eine schreibende Aktion), es stünde also
	 *   vor einer Ansicht, die nichts kann. Einmal anmelden gehört zum Aufbau.
	 * - **Nur wenn die Person diese Ansicht überhaupt darf** -- die Zuordnung
	 *   des Geräts hebt keine Freigabe auf.
	 *
	 * Bei einer Ausgabestelle wird die konkrete Station angesprungen, nicht
	 * die Auswahlliste: Der Weg über `/station` wäre eine App-interne
	 * Navigation und würde dort keinen zweiten Sprung auslösen.
	 */
	let ansichtVomGeraet = $state(false);
	/** false, sobald die Anmeldeseite verlassen ist: beendet das Nachfragen nach Zuordnung und Profil. */
	let seiteAktiv = true;
	onDestroy(() => {
		seiteAktiv = false;
	});
	/** Die Zuordnung dieses Geräts -- auch nach dem Anmelden noch gebraucht, siehe unten. */
	let geraeteZuordnung = $state<DeviceRole | null>(null);

	/**
	 * Der letzte Schritt der Auto-Provisionierung (Ebene 11): Der Server hat
	 * die Maschine schon eingerichtet (Skript,
	 * `apps/server/src/provisioning/setupScript.ts`), aber die Anmeldung
	 * dieser SPA lebt im `localStorage` des Browsers -- die kann kein Skript
	 * von außen setzen. Die Kiosk-Adresse trägt deshalb den Hostnamen mit
	 * (`?geraet=<hostname>`), und der Browser holt sich beim allerersten
	 * Start selbst nach, was noch fehlt: die eigene Gerätekennung wird auf
	 * den Hostnamen festgelegt (`seedDeviceId`), und ist noch niemand
	 * angemeldet, wird EINMAL versucht, das vorbereitete Auto-Login zu holen.
	 *
	 * Danach braucht es diesen Weg nie wieder: `seedDeviceId` wirkt nur beim
	 * ersten Mal, und eine bestehende Anmeldung übersteht jeden Neustart
	 * (siehe session.svelte.ts) -- jeder weitere Start läuft über die normale
	 * Geräte-Zuordnung unten, die der Server hier serverseitig mit angelegt
	 * hat (siehe routes/provisioning.ts).
	 */
	async function autoProvisionierungAnwenden(): Promise<void> {
		const hostname = new URLSearchParams(window.location.search).get('geraet');
		if (!hostname) return;
		seedDeviceId(hostname);
		if (session.token) return;

		// Kommt der Server erst nach dem Kiosk hoch (Kaltstart des Clusters),
		// wird so lange nachgefragt, bis er antwortet -- sonst bliebe das Gerät
		// auf der Anmeldeseite stehen.
		const profil = await bisErreichbar(
			async () => {
				const r = await fetchProvisionProfileErgebnis(hostname);
				return { erreichbar: r.erreichbar, wert: r.wert };
			},
			{ abbrechen: () => !seiteAktiv || !!session.token }
		);
		if (!profil?.autoLogin) return;
		session.currentUser = profil.autoLogin.name;
		session.staffId = profil.autoLogin.staffId;
		session.allowedViews = profil.autoLogin.allowedViews as Ansicht[];
		session.pinSet = profil.autoLogin.pinSet;
		session.token = profil.autoLogin.token;
		session.fontScale = profil.autoLogin.fontScale;
		session.confirmBeforePayment = profil.autoLogin.confirmBeforePayment;
		session.tableEntryMode = profil.autoLogin.tableEntryMode;
		session.productPickerMode = profil.autoLogin.productPickerMode;
		session.keyboardLayout = profil.autoLogin.keyboardLayout;
		session.language = profil.autoLogin.language ?? null;
		outbox.retryAuthRequired();
	}

	afterNavigate(async (nav) => {
		if (nav.type !== 'enter') return;
		await autoProvisionierungAnwenden();
		const zuordnung = await bisErreichbar(
			async () => {
				const r = await fetchDeviceRoleErgebnis(deviceId());
				return { erreichbar: r.erreichbar, wert: r.wert };
			},
			{ abbrechen: () => !seiteAktiv }
		);
		if (!seiteAktiv) return;
		geraeteZuordnung = zuordnung;
		if (!zuordnung) return;

		// Auch ohne Anmeldung nützlich: Am Aufbautag bleibt nur noch der Name
		// zu wählen, die Ansicht steht schon richtig. Der Merker verhindert,
		// dass das Nachladen der Personalliste sie gleich wieder auf die
		// Rolle der ersten Person zurückstellt -- beides läuft nebenläufig,
		// und die Zuordnung des Geräts ist die verbindlichere Angabe.
		if (session.darf(zuordnung.role)) {
			view = zuordnung.role;
			ansichtVomGeraet = true;
		}

		if (!session.currentUser || !session.token || !session.darf(zuordnung.role)) return;
		if (zuordnung.role === 'station') await goto(zuordnung.stationId ? stationsPfad(zuordnung.stationId, zuordnung.stationAnsicht) : '/station');
		else if (zuordnung.role === 'bedienung') await goto('/tables');
		else if (zuordnung.role === 'kasse') await goto('/kasse');
		else if (zuordnung.role === 'verwaltung') await goto('/verwaltung');
	});

	/**
	 * Personal laden und bei Misserfolg selbst erneut versuchen, bis es klappt.
	 *
	 * **Warum** (2026-12-11, Cluster nach dem Einschalten): Die Kioske auf den
	 * Knoten starten schneller als die Datenbank. Bisher wurde nur einmal beim
	 * Öffnen geladen -- danach stand "Personal konnte nicht geladen werden"
	 * dauerhaft da, obwohl der Server Minuten später längst antwortete, und
	 * am Gerät ohne Tastatur kam niemand an ein Neuladen heran. Der Abstand
	 * wächst bis 15 s, damit ein dauerhaft fehlender Server die Geräte nicht
	 * mit Anfragen zuschüttet.
	 */
	const ERSTER_ABSTAND_MS = 2000;
	const GROESSTER_ABSTAND_MS = 15000;

	onMount(() => {
		let beendet = false;
		let zeitgeber: ReturnType<typeof setTimeout> | undefined;

		async function laden(abstand: number) {
			try {
				const frisch = await fetchStaff();
				if (beendet) return;
				const vorauswahlBehalten = userId !== '' && frisch.some((p) => p.id === userId);
				staff = frisch;
				cacheStaff(frisch);
				ausSpeicher = false;
				loadError = null;
				if (!vorauswahlBehalten && frisch.length > 0) {
					userId = frisch[0].id;
					if (!ansichtVomGeraet) view = roleToView[frisch[0].role];
				}
			} catch (err) {
				if (beendet) return;
				// Mit gespeicherter Liste ist das kein Fehler, sondern Normalbetrieb
				// ohne Netz: die Namen stehen da, nur eben von vorhin.
				if (staff.length === 0) loadError = friendlyError(err, t('anmeldung.personalFehler'));
				zeitgeber = setTimeout(() => laden(Math.min(abstand * 2, GROESSTER_ABSTAND_MS)), abstand);
			} finally {
				if (!beendet) loading = false;
			}
		}

		void laden(ERSTER_ABSTAND_MS);
		return () => {
			beendet = true;
			clearTimeout(zeitgeber);
		};
	});

	function selectPerson(id: string) {
		userId = id;
		const person = staff.find((s) => s.id === id);
		if (!person) return;
		// Startansicht: die zur Rolle passende, sofern erlaubt -- sonst die
		// erste erlaubte. Ohne das stünde im Feld eine Ansicht, die beim
		// Einloggen sofort abgewiesen würde.
		const vorschlag = roleToView[person.role];
		const erlaubt = person.allowedViews ?? [];
		view = erlaubt.includes(vorschlag) ? vorschlag : (erlaubt[0] ?? 'bedienung');
	}

	/** PIN-Eingabe, nur relevant für Personen mit hinterlegtem PIN. */
	let pin = $state('');
	let loginError = $state<string | null>(null);
	let loggingIn = $state(false);

	async function login() {
		const person = staff.find((s) => s.id === userId) ?? null;
		const name = staff.length > 0 ? (person?.name ?? null) : manualName.trim() || null;
		loginError = null;

		// Echtes Token nur, wenn es überhaupt eine echte Person gibt -- die
		// Freitext-Anmeldung (noch kein Personal angelegt) bleibt wie bisher.
		if (person) {
			loggingIn = true;
			try {
				const result = await loginRequest(person.id, person.pinSet ? pin : undefined);
				session.token = result.token;
				// Nur im Erfolgsfall: Im OfflineLoginError-Zweig unten bleibt
				// bewusst der zuletzt bekannte, gerätelokal gespiegelte Stand
				// stehen (siehe session.svelte.ts) statt auf die Standardwerte
				// zurückzufallen.
				session.fontScale = result.staff.fontScale;
				session.confirmBeforePayment = result.staff.confirmBeforePayment;
				session.tableEntryMode = result.staff.tableEntryMode;
				session.productPickerMode = result.staff.productPickerMode;
				session.keyboardLayout = result.staff.keyboardLayout;
				session.language = result.staff.language ?? null;
			} catch (err) {
				if (err instanceof PinRequiredError || err instanceof InvalidPinError) {
					loginError = err.message;
					loggingIn = false;
					return;
				}
				if (err instanceof OfflineLoginError) {
					// Offline, aber auf diesem Gerät liegt noch ein Token für GENAU
					// diese Person -- dann trotzdem weiter. Ohne das säße die
					// Bedienung schon beim Einloggen fest, sobald das WLAN kurz weg
					// ist; genau das soll die Outbox-Architektur ja verhindern.
					if (session.staffId !== person.id || !session.token) {
						loginError = err.message;
						loggingIn = false;
						return;
					}
				} else {
					loginError = friendlyError(err, t('anmeldung.fehlgeschlagen'));
					loggingIn = false;
					return;
				}
			}
			loggingIn = false;
		}

		// Personenwechsel: angefangene Warenkörbe der vorigen Person weg
		// (Befund Weihnachtsfeier 2026-12-19, siehe warenkorbEntwurf.ts).
		if (session.entwurfPerson !== (person?.id ?? name)) entwuerfeLoeschen();
		session.currentUser = name;
		session.staffId = person?.id ?? null;
		session.allowedViews = person?.allowedViews ?? [];
		session.pinSet = person?.pinSet ?? false;
		// Ein Personenwechsel schließt alles, was die vorherige Person
		// freigeschaltet hatte.
		zugriff.alleSperren();
		// Bestellungen, die auf eine gültige Anmeldung warteten, gehen jetzt
		// von selbst raus (siehe outbox.svelte.ts).
		outbox.retryAuthRequired();

		if (view === 'bedienung') goto('/tables');
		else if (view === 'kasse') goto('/kasse');
		else if (view === 'station') {
			// Direkt in die zugeordnete Ausgabestelle, nicht über die Liste.
			//
			// Der Weg über `/station` wäre eine App-interne Navigation, und die
			// löst dort bewusst keinen Sprung aus (sonst käme man nie mehr an
			// die Liste). Ohne diesen Zweig landete ausgerechnet die
			// **erste** Anmeldung eines Geräts -- der Aufbautag -- in der
			// Liste, und die Zuordnung wirkte erst beim nächsten Einschalten.
			const ziel = geraeteZuordnung?.role === 'station' ? geraeteZuordnung.stationId : null;
			goto(ziel ? stationsPfad(ziel, geraeteZuordnung?.stationAnsicht) : '/station');
		} else if (view === 'verwaltung') goto('/verwaltung');
	}

	// Ohne erlaubte Ansicht gibt es nichts zu betreten -- dann bleibt der Knopf
	// aus, statt in eine leere Anmeldung zu laufen.
	let canLogin = $derived(staff.length > 0 ? userId !== '' && views.length > 0 : manualName.trim() !== '');
	/**
	 * Sprache wählen, bevor sich jemand anmeldet (hands-on gewünscht,
	 * 2026-09-12). Vor der Anmeldung gibt es noch keine Person, deren Wahl
	 * gelten könnte -- die Wahl gilt deshalb für DIESES Gerät. Nach der
	 * Anmeldung übernimmt die persönliche Einstellung der Person, falls sie
	 * eine hat.
	 *
	 * Ist gerade noch jemand angemeldet (die Seite dient auch zum
	 * Personenwechsel), folgt dessen Anzeige der Wahl ebenfalls sofort --
	 * sonst tippte man hier und nichts passierte, weil die persönliche Wahl
	 * Vorrang hat. Gespeichert am Konto wird das hier nicht; dafür sind die
	 * persönlichen Einstellungen da.
	 */
	function geraetespracheWaehlen(wert: Sprache) {
		i18n.setzeGeraetWahl(wert);
		if (session.language !== null) session.language = wert;
	}
</script>

<div class="page">
	<div class="brand">
		<!-- Dasselbe Motiv wie das App-Icon (tools/generate-icons.mts, heller
		     Maßkrug auf Grün) -- hands-on gewünscht, 2026-09-03: "am
		     anmeldescreen das prosit logo noch neben PROSIT". Eigene, abgerundete
		     Ecken hier (die PNG-Datei selbst ist eckig, gedacht fürs
		     Homescreen-Icon, dort übernimmt das Betriebssystem die Maskierung). -->
		<img src="/icon-192.png" alt="" width="40" height="40" class="logo" />
		<h1>PROSIT</h1>
	</div>
	<p class="subtitle">{t('anmeldung.untertitel')}</p>

	<!-- Ganz oben und in der jeweils eigenen Schreibweise ("English"): Wer
	     kein Deutsch liest, muss den Umschalter finden, ohne irgendetwas auf
	     dieser Seite verstehen zu müssen. -->
	<div class="sprachwahl" role="group" aria-label={t('allgemein.sprache')}>
		{#each SPRACHEN as sprache (sprache)}
			<button
				type="button"
				lang={sprache}
				class:aktiv={i18n.sprache === sprache}
				aria-pressed={i18n.sprache === sprache}
				onclick={() => geraetespracheWaehlen(sprache)}>{SPRACHNAMEN[sprache]}</button
			>
		{/each}
	</div>

	<!-- Verbindungsstatus schon HIER, vor der Anmeldung (hands-on gewünscht,
	     2026-08-27: "beim login screen auch den online/offline status
	     ergänzen"). Bis jetzt tauchte er erst nach dem Einloggen auf, in der
	     Topbar jeder Ansicht -- ausgerechnet auf dem Bildschirm, auf dem am
	     ehesten etwas nicht stimmt, fehlte er also: Ohne Verbindung bleibt die
	     Personalliste leer oder veraltet, und ohne diesen Hinweis sieht das
	     aus wie ein Fehler der App statt wie ein Netzproblem.
	     Dieselbe Komponente wie überall sonst (ConnectionNotch.svelte), damit
	     es genau ein Verständnis von "online" gibt. -->
	<div class="connection">
		<ConnectionNotch />
	</div>

	{#if loadError}
		<p class="error">{loadError}</p>
	{/if}

	<label class="field">
		<span>{t('anmeldung.personal')}</span>
		{#if loading}
			<Loading />
		{:else if staff.length > 0}
			<select value={userId} onchange={(e) => selectPerson(e.currentTarget.value)}>
				{#each staff as person (person.id)}
					<option value={person.id}>{person.name}</option>
				{/each}
			</select>
			{#if ausSpeicher}
				<!-- Ehrlich sagen, woher die Namen kommen: wer gerade erst
				     angelegt wurde, steht noch nicht dabei. -->
				<p class="hint">{t('anmeldung.ohneVerbindungListe')}</p>
			{/if}
		{:else}
			<input type="text" placeholder={t('anmeldung.namePlatzhalter')} bind:value={manualName} />
			<p class="hint">{t('anmeldung.keinPersonal')}</p>
		{/if}
	</label>

	<label class="field">
		<span>{t('anmeldung.ansicht')}</span>
		{#if views.length === 0}
			<!-- Person ohne jede Berechtigung: ehrlich sagen, woran es liegt.
			     Ein leeres Auswahlfeld sähe nach einem Fehler aus. -->
			<p class="hint">{t('anmeldung.keineAnsicht')}</p>
		{:else}
			<select bind:value={view}>
				{#each views as v (v.id)}
					<option value={v.id}>{t(v.label)}</option>
				{/each}
			</select>
		{/if}
	</label>

	{#if gewaehlt?.pinSet}
		<!-- PIN wird jetzt gleich beim Anmelden geprüft (echtes Token), nicht
		     erst beim Öffnen einer kritischen Ansicht: Ein Token, das erst
		     nachträglich volle Rechte bekommt, ergibt keinen Sinn. -->
		<label class="field">
			<span>{t('anmeldung.pin')}</span>
			<input type="password" inputmode="numeric" autocomplete="off" placeholder={t('anmeldung.pinPlatzhalter')} bind:value={pin} />
		</label>
	{/if}

	{#if loginError}
		<p class="error">{loginError}</p>
	{/if}

	<Button onclick={login} disabled={!canLogin || loggingIn}>
		{loggingIn ? t('anmeldung.wirdAngemeldet') : t('anmeldung.einloggen')}
	</Button>

	<!-- Klein am Fuß der Seite, dieselbe Kennung wie in den persönlichen
	     Einstellungen (PreferencesSheet.svelte, "Stand dieser App") -- hands-on
	     gewünscht, 2026-09-03: "in der login page noch klein irgendwo
	     anzeigen, welcher build/server aktuell läuft. also dasselbe wie aus
	     den einstellungen". Hier VOR jeder Anmeldung nützlich: welcher Stand/
	     welcher Server läuft, lässt sich sonst erst nach dem Einloggen prüfen. -->
	<p class="build">
		{BUILD_KENNUNG}
		<br />
		<span class="build-label">{t('anmeldung.server')}</span>
		{serverAdresse}
	</p>
</div>

<style>
	.page {
		max-width: 24rem;
		margin: 0 auto;
		padding: var(--space-6) var(--space-4);
		/* Kein Menü-Icon hier, aber derselbe Rand-Effekt: ohne den Zuschlag
		   könnte der Titel auf einem iPhone unter Kerbe/Dynamic Island
		   anfangen (hands-on gemeldet, 2026-08-25). */
		padding-top: calc(var(--space-6) + var(--safe-top));
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.brand {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}

	.logo {
		flex-shrink: 0;
		border-radius: var(--radius);
		/* Die Datei selbst hat keinen Alpha-Kanal (voll grün gefüllt, siehe
		   generate-icons.mts) -- ohne Schatten verschwimmt die Kante sonst mit
		   einem dunklen Hintergrund im Dark Mode. */
		box-shadow: 0 0 0 1px rgb(0 0 0 / 12%);
	}

	h1 {
		margin: 0;
		font-size: 2rem;
	}

	.subtitle {
		margin: 0;
		color: var(--color-text-muted);
	}

	/* Eigene Zeile unter dem Untertitel statt in eine Kopfzeile gedrängt --
	   diese Seite hat als einzige keine Topbar. Linksbündig wie alles andere
	   darunter, damit der Blick beim Lesen nicht springt. */
	.connection {
		display: flex;
		align-items: center;
		margin-top: var(--space-1);
	}

	.error {
		color: var(--color-crit);
		font-weight: 600;
		margin: 0;
	}

	/* Gleiche Optik wie "Stand dieser App" in PreferencesSheet.svelte -- klein
	   und dezent, aber lesbar/kopierbar (Fehlersuche am Gerät). */
	.sprachwahl {
		display: flex;
		justify-content: center;
		gap: var(--space-2);
	}

	.sprachwahl button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: 999px;
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: 0.9rem;
		font-weight: 600;
	}

	.sprachwahl button.aktiv {
		border-color: var(--color-accent);
		background: var(--color-accent-soft);
		color: var(--color-accent);
	}

	.build {
		margin: 0;
		text-align: center;
		font-family: ui-monospace, monospace;
		font-size: 0.75rem;
		line-height: 1.6;
		color: var(--color-text-muted);
		word-break: break-all;
		user-select: text;
	}

	.build-label {
		font-family: inherit;
		opacity: 0.75;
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
