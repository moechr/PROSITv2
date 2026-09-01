<script lang="ts">
	import { catalog } from '$lib/catalog.svelte';
	import { apiBase } from '$lib/api';
	import {
		clearDeviceRole,
		deleteDeviceProfile,
		fetchDevices,
		fetchDeviceProfiles,
		fetchPrintInstances,
		fetchStaff,
		fetchStationsAdmin,
		saveDeviceProfile,
		setDeviceRole,
		setProvisioningWindow,
		type AdminDevice,
		type AdminDeviceProfile,
		type AdminDeviceZuordnung,
		type AdminStaff,
		type AdminStation,
		type DeviceProfileInput,
		type PrintInstance
	} from '$lib/admin/api';
	import Loading from '$lib/components/Loading.svelte';
	import { deviceId, deviceName, setDeviceName } from '$lib/deviceId';
	import { friendlyError } from '$lib/friendlyError';
	import { startPolling } from '$lib/poll';
	import { subscribeToEvents } from '$lib/sse';

	/**
	 * Geräte-Übersicht (Ebene 11) -- der letzte fehlende Verwaltungsbereich.
	 * Ersetzt das alte OrderSprinter-Zusatztool "Spider".
	 *
	 * Beantwortet genau eine Frage, die im Festbetrieb sonst niemand
	 * beantworten kann: **arbeitet dieses Gerät noch mit?** Ein ausgefallenes
	 * Tablet an einer Ausgabestelle merkt man sonst erst daran, dass dort
	 * nichts mehr fertig wird -- und dann sucht man den Fehler zuerst im
	 * Ablauf statt am Gerät.
	 *
	 * Die Liste kommt aus den offenen SSE-Verbindungen (Server:
	 * devices/registry.ts), es gibt keine Geräte-Tabelle und keine An-/
	 * Abmeldung: im Zelt meldet sich kein Gerät ab, es geht aus oder verliert
	 * WLAN.
	 */
	const rollenLabel: Record<AdminDevice['rolle'], string> = {
		bedienung: 'Bedienung',
		station: 'Ausgabestelle',
		kasse: 'POS-Kasse',
		verwaltung: 'Verwaltung',
		unbekannt: 'unbekannt'
	};

	let devices = $state<AdminDevice[]>([]);
	/**
	 * Zugeordnete Geräte, die gerade nicht verbunden sind. Beim Aufbau ist das
	 * der wichtigere Teil der Liste ("das Küchen-Tablet fehlt noch") -- eine
	 * Übersicht, die nur zeigt, was ohnehin schon läuft, hilft dabei nicht.
	 */
	let zugeordnetOffline = $state<AdminDeviceZuordnung[]>([]);
	let stationen = $state<AdminStation[]>([]);
	let error = $state<string | null>(null);
	let geladen = $state(false);
	/** Gerät, dessen Zuordnung gerade gespeichert wird -- sperrt nur dessen Auswahlfeld. */
	let speichert = $state<string | null>(null);

	async function load() {
		try {
			const daten = await fetchDevices();
			devices = daten.devices;
			zugeordnetOffline = daten.zugeordnetOffline;
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Geräte konnten nicht geladen werden');
		} finally {
			geladen = true;
		}
	}

	async function stationenLaden() {
		try {
			stationen = await fetchStationsAdmin();
		} catch {
			// Ohne Stationsliste bleibt die Zuordnung eben ungenutzt -- die
			// Übersicht selbst ist wichtiger und soll dafür nicht ausfallen.
		}
	}

	/**
	 * Zuordnung setzen oder lösen. Der Name kommt aus dem, was das Gerät über
	 * sich sagt -- so steht in der Übersicht auch dann etwas Sprechendes, wenn
	 * das Gerät gerade aus ist und niemand mehr weiß, welches "Gerät 4f2a" das
	 * war.
	 */
	async function zuordnen(geraet: { id: string; name: string | null }, stationId: string) {
		speichert = geraet.id;
		try {
			if (stationId) {
				await setDeviceRole(geraet.id, { role: 'station', stationId, name: geraet.name });
			} else {
				await clearDeviceRole(geraet.id);
			}
			await load();
			error = null;
		} catch (err) {
			error = friendlyError(err, 'Zuordnung konnte nicht gespeichert werden');
		} finally {
			speichert = null;
		}
	}

	function stationsName(id: string | null): string {
		return stationen.find((s) => s.id === id)?.name ?? 'unbekannte Ausgabestelle';
	}

	load();
	stationenLaden();
	// Ein Gerät, das gerade weggeht, meldet das über den Ereigniskanal --
	// dazu ein ruhiger Takt als Netz für verpasste Ereignisse und für die
	// mitlaufende "zuletzt gesehen"-Zeit.
	$effect(() => startPolling(load, 10000));
	$effect(() =>
		subscribeToEvents((event) => {
			if (event.type === 'devices') load();
		})
	);

	let jetzt = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => (jetzt = Date.now()), 5000);
		return () => clearInterval(timer);
	});

	function dauer(ms: number): string {
		const sekunden = Math.max(0, Math.round(ms / 1000));
		if (sekunden < 60) return `${sekunden} s`;
		const minuten = Math.round(sekunden / 60);
		if (minuten < 60) return `${minuten} min`;
		return `${Math.round(minuten / 60)} h`;
	}

	let eigeneId = $derived(deviceId());
	let eigenerName = $state(deviceName() ?? '');
	let namensHinweis = $state(false);

	function nameSpeichern() {
		setDeviceName(eigenerName);
		namensHinweis = true;
		setTimeout(() => (namensHinweis = false), 3000);
	}

	let onlineAnzahl = $derived(devices.filter((g) => g.online).length);

	/**
	 * Auto-Provisionierung (Ebene 11, hands-on gewünscht 2026-08-27: "ich
	 * dachte eher an eine autoprovisionierung des kompletten station ...
	 * auch die drucker sollen automatisch eingerichtet und zugewiesen
	 * werden, auch ob der agent auf einer station aktiviert werden soll").
	 *
	 * Anders als die Zuordnung oben (Browser-Kennung, entsteht erst am
	 * Gerät) beschreibt ein Geräteprofil eine MASCHINE am Hostnamen -- vor
	 * ihrer ersten Anmeldung, auf der Werkbank vorbereitbar. Das
	 * Einrichtungsskript holt es sich selbst ab, siehe
	 * apps/server/src/provisioning/setupScript.ts.
	 */
	let profile = $state<AdminDeviceProfile[]>([]);
	let provisioningUntil = $state<number | null>(null);
	let printInstances = $state<PrintInstance[]>([]);
	let staff = $state<AdminStaff[]>([]);
	let profilFehler = $state<string | null>(null);
	let profilGeladen = $state(false);

	async function profileLaden() {
		try {
			const daten = await fetchDeviceProfiles();
			profile = daten.profiles;
			provisioningUntil = daten.provisioningUntil;
			profilFehler = null;
		} catch (err) {
			profilFehler = friendlyError(err, 'Geräteprofile konnten nicht geladen werden');
		} finally {
			profilGeladen = true;
		}
	}

	async function begleitdatenLaden() {
		try {
			[printInstances, staff] = await Promise.all([fetchPrintInstances(), fetchStaff()]);
		} catch {
			// Die Profilliste selbst bleibt trotzdem nutzbar -- Drucker- und
			// Personalauswahl im Formular sind dann eben leer, statt die ganze
			// Seite auszuschlagen.
		}
	}

	profileLaden();
	begleitdatenLaden();

	let fensterAendertSich = $state(false);

	async function fensterOeffnen(minuten: number) {
		fensterAendertSich = true;
		try {
			const res = await setProvisioningWindow(minuten);
			provisioningUntil = res.provisioningUntil;
			profilFehler = null;
		} catch (err) {
			profilFehler = friendlyError(err, 'Aufbaufenster konnte nicht geändert werden');
		} finally {
			fensterAendertSich = false;
		}
	}

	let restMinuten = $derived(
		provisioningUntil !== null ? Math.max(0, Math.round((provisioningUntil - jetzt) / 60000)) : 0
	);
	// Selbst nachziehen, wenn die Zeit lokal abläuft -- sonst stünde "offen"
	// noch minutenlang da, obwohl der Server längst wieder ablehnt.
	$effect(() => {
		if (provisioningUntil !== null && provisioningUntil <= jetzt) provisioningUntil = null;
	});

	// `localPrinters` gehört nicht zum Entwurf: reine Anzeigehilfe, die vom
	// Agenten kommt und nie zurückgeschrieben wird (siehe DeviceProfileInput).
	type ProfilEntwurf = DeviceProfileInput;

	function leererEntwurf(): ProfilEntwurf {
		return { hostname: '', role: 'station', stationId: null, agentEnabled: false, label: null, staffId: null, printers: [] };
	}

	let bearbeitet = $state<ProfilEntwurf | null>(null);
	/** Ob gerade ein bestehendes Profil bearbeitet wird -- dann ist der Hostname fest (er ist der Schlüssel). */
	let bearbeitetIstNeu = $state(false);
	let profilSpeichert = $state(false);
	let profilLoescht = $state<string | null>(null);

	function neuesProfil() {
		bearbeitet = leererEntwurf();
		bearbeitetIstNeu = true;
	}

	function profilBearbeiten(p: AdminDeviceProfile) {
		bearbeitet = { ...p, printers: p.printers.map((d) => ({ ...d })) };
		bearbeitetIstNeu = false;
	}

	function bearbeitungAbbrechen() {
		bearbeitet = null;
	}

	function druckerHinzufuegen() {
		if (!bearbeitet) return;
		const erster = printInstances[0];
		bearbeitet.printers = [
			...bearbeitet.printers,
			{ printInstanceId: erster?.id ?? '', printerName: erster?.name ?? '', target: '', autoCreate: erster?.transport === 'network' }
		];
	}

	function druckerEntfernen(index: number) {
		if (!bearbeitet) return;
		bearbeitet.printers = bearbeitet.printers.filter((_, i) => i !== index);
	}

	async function profilSpeichern() {
		if (!bearbeitet) return;
		if (!bearbeitet.hostname.trim()) {
			profilFehler = 'Bitte einen Hostnamen angeben.';
			return;
		}
		profilSpeichert = true;
		try {
			await saveDeviceProfile({ ...bearbeitet, hostname: bearbeitet.hostname.trim().toLowerCase() });
			bearbeitet = null;
			await profileLaden();
			profilFehler = null;
		} catch (err) {
			profilFehler = friendlyError(err, 'Geräteprofil konnte nicht gespeichert werden');
		} finally {
			profilSpeichert = false;
		}
	}

	async function profilLoeschen(hostname: string) {
		profilLoescht = hostname;
		try {
			await deleteDeviceProfile(hostname);
			await profileLaden();
			profilFehler = null;
		} catch (err) {
			profilFehler = friendlyError(err, 'Geräteprofil konnte nicht gelöscht werden');
		} finally {
			profilLoescht = null;
		}
	}

	const rollenLabelProfil: Record<AdminDeviceProfile['role'], string> = {
		bedienung: 'Bedienung',
		station: 'Ausgabestelle',
		kasse: 'POS-Kasse',
		verwaltung: 'Verwaltung'
	};

	function stationsNameProfil(id: string | null): string {
		return stationen.find((s) => s.id === id)?.name ?? '–';
	}

	function staffName(id: string | null): string | null {
		return staff.find((p) => p.id === id)?.name ?? null;
	}

	/**
	 * Lokale Warteschlangen, die der Agent DIESES Hostnamens zuletzt gemeldet
	 * hat (siehe AdminDeviceLocalPrinter) -- Grundlage der Auswahlhilfe bei der
	 * Zielangabe eines Druckers. Aus `profile` nachgeschlagen statt am Entwurf
	 * mitgeführt: Bei einem neuen, noch nicht existierenden Gerät gibt es
	 * naturgemäß nichts zu finden, und bei einem bestehenden bleibt der
	 * gemeldete Stand so auch nach Änderungen am Entwurf aktuell.
	 */
	function lokaleDrucker(hostname: string) {
		return profile.find((p) => p.hostname === hostname)?.localPrinters ?? [];
	}

	function zeitpunkt(ms: number): string {
		return new Date(ms).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
	}
	import OeffentlicheDemoGesperrt from '$lib/components/OeffentlicheDemoGesperrt.svelte';

	let gesperrt = $derived(catalog.eventSettings.publicDemoEnabled);
</script>

{#if gesperrt}
	<OeffentlicheDemoGesperrt />
{:else}

<h2>Geräte</h2>
<p class="hint">
	Wer gerade mit dem Server verbunden ist. Die Liste entsteht aus den laufenden Verbindungen — ein Gerät verschwindet
	von selbst, wenn es ausgeht oder das WLAN verliert, und bleibt danach noch eine Weile mit Zeitstempel stehen.
</p>
<p class="hint">
	Ein Gerät kann fest einer Ausgabestelle zugeordnet werden. Es geht beim Einschalten dann direkt dorthin, statt dass
	beim Aufbau an jedem Display jemand durch die Liste tippt — und die Zuordnung wandert mit dem Festprofil ans nächste
	Fest mit. Voraussetzung ist, dass das Gerät einmal angemeldet wurde; die Anmeldung bleibt darauf. Eine andere
	Ausgabestelle wählt man dort jederzeit über Menü → „Andere Ausgabestelle wählen".
</p>

{#if error}
	<p class="error">{error}</p>
{/if}

{#if geladen && devices.length === 0}
	<p class="empty">Kein Gerät verbunden.</p>
{:else if devices.length > 0}
	<p class="summary">{onlineAnzahl} von {devices.length} {devices.length === 1 ? 'Gerät' : 'Geräten'} online.</p>
	<ul class="devices">
		{#each devices as geraet (geraet.id)}
			<!-- Kennung am Element: Zwei Geräte können denselben Namen tragen
			     (dieselbe Person meldet sich am Ersatztablet an) -- ohne sie
			     ist eine Zeile nicht eindeutig benennbar, weder beim Suchen
			     noch im Test. -->
			<li data-geraet={geraet.id} class:offline={!geraet.online} class:eigenes={geraet.id === eigeneId}>
				<div class="zeile">
					<span class="punkt" class:an={geraet.online} aria-hidden="true"></span>
					<span class="haupt">
						<span class="name">
							{geraet.name ?? geraet.zugewiesenerName ?? 'Ohne Namen'}
							{#if geraet.id === eigeneId}<span class="marker">dieses Gerät</span>{/if}
						</span>
						<span class="meta">
							{rollenLabel[geraet.rolle]}
							{#if geraet.plattform}
								· {geraet.plattform}
							{/if}
							{#if geraet.verbindungen > 1}
								· {geraet.verbindungen} Fenster
							{/if}
							·
							{#if geraet.online}
								seit {dauer(jetzt - (geraet.verbundenSeit ?? jetzt))} verbunden
							{:else}
								zuletzt vor {dauer(jetzt - geraet.zuletztGesehen)}
							{/if}
						</span>
					</span>
					<span class="status">{geraet.online ? 'online' : 'weg'}</span>
				</div>
				{#if stationen.length > 0}
					<label class="zuordnung">
						<span>Feste Ausgabestelle</span>
						<select
							value={geraet.stationId ?? ''}
							disabled={speichert === geraet.id}
							onchange={(e) => zuordnen(geraet, e.currentTarget.value)}
						>
							<option value="">— keine —</option>
							{#each stationen as station (station.id)}
								<option value={station.id}>{station.name}</option>
							{/each}
						</select>
					</label>
				{/if}
			</li>
		{/each}
	</ul>
{:else}
	<Loading />
{/if}

{#if zugeordnetOffline.length > 0}
	<section class="fehlend">
		<h3>Zugeordnet, aber nicht da</h3>
		<p class="hint">
			Diese Geräte haben eine feste Ausgabestelle, sind aber gerade nicht verbunden. Beim Aufbau ist das die
			eigentliche Checkliste: Was hier steht, fehlt noch.
		</p>
		<!-- Eigene Klasse statt `.devices`: Das ist eine ANDERE Liste (was fehlt,
		     nicht wer da ist). Über denselben Namen zählten Tests und Blick
		     beides zusammen. -->
		<ul class="zuordnungen">
			{#each zugeordnetOffline as zuordnung (zuordnung.deviceId)}
				<li class="offline">
					<div class="zeile">
						<span class="punkt" aria-hidden="true"></span>
						<span class="haupt">
							<span class="name">{zuordnung.name ?? 'Ohne Namen'}</span>
							<span class="meta">{stationsName(zuordnung.stationId)}</span>
						</span>
						<button
							class="loesen"
							disabled={speichert === zuordnung.deviceId}
							onclick={() => zuordnen({ id: zuordnung.deviceId, name: zuordnung.name }, '')}
						>
							Zuordnung lösen
						</button>
					</div>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<section class="provisionierung">
	<h3>Auto-Provisionierung</h3>
	<p class="hint">
		Für Maschinen, die es noch gar nicht gibt: Ein Geräteprofil legt am Hostnamen fest, was eine frisch aufgesetzte
		Station werden soll — Ansicht, Ausgabestelle, ob dort ein Druck-Agent läuft und welche Drucker er bedient. Vor Ort
		reicht dann ein einziger Befehl.
	</p>

	<div class="aufbaufenster" class:offen={provisioningUntil !== null}>
		{#if provisioningUntil !== null}
			<p>
				<strong>Aufbaumodus offen</strong> — noch {restMinuten} min (bis {zeitpunkt(provisioningUntil)}). In dieser Zeit
				holt sich jede angefragte Maschine ihr Profil, auch ohne Anmeldung.
			</p>
			<button onclick={() => fensterOeffnen(0)} disabled={fensterAendertSich}>Jetzt schließen</button>
		{:else}
			<p>Aufbaumodus ist geschlossen. Ohne ihn liefert der Server keine Profile aus.</p>
			<div class="knopfreihe">
				<button onclick={() => fensterOeffnen(60)} disabled={fensterAendertSich}>1 Stunde öffnen</button>
				<button onclick={() => fensterOeffnen(240)} disabled={fensterAendertSich}>4 Stunden öffnen</button>
			</div>
		{/if}
	</div>

	{#if profilFehler}
		<p class="error">{profilFehler}</p>
	{/if}

	{#if profilGeladen && profile.length === 0 && !bearbeitet}
		<p class="empty">Noch kein Geräteprofil angelegt.</p>
	{:else if profile.length > 0}
		<ul class="profile">
			{#each profile as p (p.hostname)}
				<li>
					<div class="zeile">
						<span class="haupt">
							<span class="name">
								{p.label || p.hostname}
								{#if p.label}<span class="meta">({p.hostname})</span>{/if}
							</span>
							<span class="meta">
								{rollenLabelProfil[p.role]}
								{#if p.role === 'station'}
									→ {stationsNameProfil(p.stationId)}
								{/if}
								{#if p.agentEnabled}
									· Druck-Agent ({p.printers.length}
									{p.printers.length === 1 ? 'Drucker' : 'Drucker'})
								{/if}
								{#if staffName(p.staffId)}
									· Auto-Login: {staffName(p.staffId)}
								{/if}
							</span>
							<span class="meta">
								{#if p.provisionedAt}
									eingerichtet {zeitpunkt(p.provisionedAt)}
								{:else}
									noch nicht abgeholt
								{/if}
							</span>
						</span>
						<div class="knopfreihe">
							<button onclick={() => profilBearbeiten(p)}>Bearbeiten</button>
							<button class="loesen" disabled={profilLoescht === p.hostname} onclick={() => profilLoeschen(p.hostname)}>
								Löschen
							</button>
						</div>
					</div>
				</li>
			{/each}
		</ul>
	{:else if !profilGeladen}
		<Loading inset />
	{/if}

	{#if bearbeitet}
		<form class="profil-formular" onsubmit={(e) => { e.preventDefault(); profilSpeichern(); }}>
			<h4>{bearbeitetIstNeu ? 'Neues Geräteprofil' : `Profil „${bearbeitet.hostname}“`}</h4>

			<label class="feld">
				<span>Hostname</span>
				<input
					type="text"
					bind:value={bearbeitet.hostname}
					disabled={!bearbeitetIstNeu}
					placeholder="z. B. kueche-pi"
					pattern="[a-z0-9][a-z0-9-]*"
				/>
			</label>
			{#if bearbeitetIstNeu}
				<p class="hint klein">
					Wie das Gerät sich später selbst nennt (Kleinbuchstaben, Ziffern, Bindestriche) — beim Raspberry Pi schon beim
					Flashen vergeben, bei Ubuntu bei der Installation.
				</p>
			{/if}

			<label class="feld">
				<span>Anzeigename (optional)</span>
				<input type="text" value={bearbeitet.label ?? ''} oninput={(e) => (bearbeitet!.label = e.currentTarget.value || null)} placeholder="z. B. Küchen-Display" />
			</label>

			<label class="feld">
				<span>Ansicht</span>
				<select bind:value={bearbeitet.role}>
					{#each Object.entries(rollenLabelProfil) as [wert, label] (wert)}
						<option value={wert}>{label}</option>
					{/each}
				</select>
			</label>

			{#if bearbeitet.role === 'station'}
				<label class="feld">
					<span>Ausgabestelle</span>
					<select
						value={bearbeitet.stationId ?? ''}
						onchange={(e) => (bearbeitet!.stationId = e.currentTarget.value || null)}
					>
						<option value="">— wählen —</option>
						{#each stationen as station (station.id)}
							<option value={station.id}>{station.name}</option>
						{/each}
					</select>
				</label>
			{/if}

			<label class="feld">
				<span>Auto-Login als</span>
				<select
					value={bearbeitet.staffId ?? ''}
					onchange={(e) => (bearbeitet!.staffId = e.currentTarget.value || null)}
				>
					<option value="">— keine, Anmeldemaske bleibt —</option>
					{#each staff as person (person.id)}
						<option value={person.id}>{person.name}</option>
					{/each}
				</select>
			</label>
			<p class="hint klein">
				Nur beim allerersten Start gebraucht. Eine eigene, PIN-lose Person je Ausgabestelle ("Küche") ist meist
				sinnvoller als der Name einer echten Person.
			</p>

			<label class="checkbox">
				<input type="checkbox" bind:checked={bearbeitet.agentEnabled} />
				<span>Druck-Agent auf diesem Gerät einrichten</span>
			</label>

			{#if bearbeitet.agentEnabled}
				{@const gemeldet = lokaleDrucker(bearbeitet.hostname)}
				<div class="drucker-liste">
					<span class="feld-label">Drucker</span>
					{#each bearbeitet.printers as zuordnung, i (i)}
						<div class="drucker-zeile">
							<select
								value={zuordnung.printInstanceId}
								onchange={(e) => (bearbeitet!.printers[i].printInstanceId = e.currentTarget.value)}
							>
								<option value="">— Server-Drucker wählen —</option>
								{#each printInstances as pi (pi.id)}
									<option value={pi.id}>{pi.name}</option>
								{/each}
							</select>
							<input
								type="text"
								list="lokale-drucker-liste"
								placeholder="os:Kueche"
								value={zuordnung.target}
								oninput={(e) => (bearbeitet!.printers[i].target = e.currentTarget.value)}
							/>
							<label class="checkbox klein">
								<input type="checkbox" bind:checked={zuordnung.autoCreate} />
								<span>anlegen</span>
							</label>
							<button type="button" class="loesen" onclick={() => druckerEntfernen(i)}>×</button>
						</div>
					{/each}
					<!-- Eine gemeinsame Liste für alle Zeilen reicht: Es ist immer
					     derselbe Hostname, der gerade bearbeitet wird. -->
					<datalist id="lokale-drucker-liste">
						{#each gemeldet as p (p.name)}
							<option value="os:{p.name}">{p.name}{p.detail ? ` (${p.detail})` : ''}</option>
						{/each}
					</datalist>
					<button type="button" onclick={druckerHinzufuegen}>+ Drucker</button>
					<p class="hint klein">
						Ziel <code>os:Name</code> lässt das Skript die Warteschlange bei Netzwerkdruckern selbst anlegen (Häkchen
						„anlegen"). Bei einem USB-Drucker meldet der Agent seine lokal gefundenen Warteschlangen zurück — das
						Zielfeld schlägt sie dann vor, den Namen also nicht abtippen, sondern aus der Liste wählen (Häkchen
						„anlegen" dabei aus lassen).
					</p>
					{#if bearbeitet.printers.some((z) => !z.autoCreate) && gemeldet.length === 0}
						<p class="hint klein">
							Dieses Gerät hat noch keine lokalen Drucker gemeldet — dafür muss der Agent dort mindestens einmal
							gestartet worden sein. Danach hier neu laden.
						</p>
					{/if}
				</div>
			{/if}

			<div class="knopfreihe">
				<button type="submit" class="primaer" disabled={profilSpeichert}>Profil speichern</button>
				<button type="button" onclick={bearbeitungAbbrechen}>Abbrechen</button>
			</div>
		</form>
	{:else}
		<button onclick={neuesProfil}>+ Neues Geräteprofil</button>
	{/if}

	{#if profile.length > 0}
		<p class="hint klein befehl">
			Auf der frischen Maschine: <code>curl -fsSL {apiBase}/setup-station.sh | sudo bash</code>
		</p>
	{/if}
</section>

<section class="eigenes-geraet">
	<h3>Name dieses Geräts</h3>
	<p class="hint">
		Ohne eigenen Namen steht hier das angemeldete Personal, dazu Gerät und Browser. Ein fester Name („Theke links“,
		„Küche“) ist dann sinnvoll, wenn dasselbe Gerät immer am selben Platz steht — er bleibt auf dem Gerät und hat sonst
		keine Wirkung.
	</p>
	<div class="namensfeld">
		<input type="text" bind:value={eigenerName} placeholder="z. B. Theke links" aria-label="Gerätename" />
		<button onclick={nameSpeichern}>Speichern</button>
	</div>
	{#if namensHinweis}
		<p class="gespeichert">Gespeichert — wirkt beim nächsten Verbindungsaufbau.</p>
	{/if}
</section>

{/if}

<style>
	h2 {
		margin: 0 0 var(--space-2);
		font-size: 1.1rem;
	}

	h3 {
		margin: 0 0 var(--space-1);
		font-size: 1rem;
	}

	.hint,
	.empty,
	.summary,
	.gespeichert {
		margin: 0 0 var(--space-3);
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.error {
		margin: 0 0 var(--space-3);
		color: var(--color-crit);
		font-weight: 600;
	}

	.devices,
	.zuordnungen {
		list-style: none;
		margin: 0 0 var(--space-5);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	li {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
	}

	.zeile {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}

	/* Zuordnung eine Zeile tiefer statt daneben: Auf einem Handy wäre die
	   Auswahl neben Name und Status nicht mehr treffsicher zu tippen. */
	.zuordnung {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: 0.8rem;
		color: var(--color-text-muted);
	}

	.zuordnung select {
		flex: 1;
		min-width: 0;
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
	}

	.loesen {
		flex-shrink: 0;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: 0.8rem;
		cursor: pointer;
	}

	.fehlend {
		border-top: 1px solid var(--color-border);
		padding-top: var(--space-4);
		margin-bottom: var(--space-5);
	}

	li.offline {
		opacity: 0.7;
		border-style: dashed;
	}

	li.eigenes {
		border-color: var(--color-accent);
	}

	/* Farbe UND Wort: im Zelt bei Sonne ist ein Punkt allein nicht lesbar. */
	.punkt {
		flex-shrink: 0;
		width: 0.7rem;
		height: 0.7rem;
		border-radius: 999px;
		background: var(--color-text-muted);
	}

	.punkt.an {
		background: var(--color-ok);
	}

	.haupt {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
	}

	.name {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.marker {
		margin-left: var(--space-2);
		font-size: 0.7rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		color: var(--color-accent);
	}

	.meta {
		font-size: 0.78rem;
		color: var(--color-text-muted);
	}

	.status {
		flex-shrink: 0;
		font-size: 0.78rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		color: var(--color-text-muted);
	}

	li:not(.offline) .status {
		color: var(--color-ok);
	}

	.provisionierung {
		border-top: 1px solid var(--color-border);
		padding-top: var(--space-4);
		margin-bottom: var(--space-5);
	}

	/* Jeder Knopf in diesem Abschnitt explizit gestylt (hands-on gemeldet,
	   2026-08-29: "die buttons sieht man im darkmode noch schlecht") --
	   ohne eigene Regel fällt ein <button> auf den nackten Browser-Rahmen
	   zurück, der im Dark Mode kaum Kontrast zum Seitenhintergrund hat.
	   Gleiches Muster wie `.loesen` weiter unten, nur allgemeiner gefasst,
	   damit auch neu hinzukommende Knöpfe automatisch mitgestylt sind. */
	.provisionierung button {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: 0.85rem;
		cursor: pointer;
	}

	.provisionierung button:disabled {
		opacity: 0.6;
		cursor: default;
	}

	/* Die eine hervorgehobene Handlung je Formular (Speichern) -- dieselbe
	   Farbgebung wie der bestehende "Speichern"-Knopf unten im Abschnitt
	   "Name dieses Geräts" (`.namensfeld button`), nur unter eigenem Namen:
	   `.haupt` war schon als Layout-Klasse für die Geräte-Infospalte
	   vergeben, eine zweite Bedeutung hätte sich dort überschrieben. */
	.provisionierung button.primaer {
		border-color: transparent;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font-weight: 600;
	}

	.hint.klein {
		font-size: 0.78rem;
		margin-top: calc(var(--space-1) * -1);
	}

	.aufbaufenster {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		flex-wrap: wrap;
		padding: var(--space-3);
		margin-bottom: var(--space-4);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
	}

	.aufbaufenster.offen {
		border-color: var(--color-accent);
	}

	.aufbaufenster p {
		margin: 0;
		font-size: 0.85rem;
	}

	.profile {
		list-style: none;
		margin: 0 0 var(--space-4);
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.profile li {
		display: flex;
		padding: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
	}

	.profil-formular {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		margin-bottom: var(--space-4);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-surface);
	}

	.profil-formular h4 {
		margin: 0 0 var(--space-2);
		font-size: 0.95rem;
	}

	.feld {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		font-size: 0.85rem;
	}

	.feld span,
	.feld-label {
		color: var(--color-text-muted);
		font-size: 0.78rem;
	}

	.feld input,
	.feld select {
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
	}

	.checkbox {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: 0.85rem;
	}

	.checkbox.klein {
		font-size: 0.78rem;
	}

	.drucker-liste {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-2);
		border: 1px dashed var(--color-border);
		border-radius: var(--radius);
	}

	.drucker-zeile {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-wrap: wrap;
	}

	.drucker-zeile select {
		flex: 1;
		min-width: 8rem;
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
	}

	.drucker-zeile input[type='text'] {
		flex: 1;
		min-width: 8rem;
		min-height: var(--tap-min);
		padding: 0 var(--space-2);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
	}

	.befehl code,
	.hint code {
		font-family: ui-monospace, monospace;
		background: var(--color-surface);
		padding: 0.1rem 0.35rem;
		border-radius: 4px;
		word-break: break-all;
	}

	.eigenes-geraet {
		border-top: 1px solid var(--color-border);
		padding-top: var(--space-4);
	}

	.namensfeld {
		display: flex;
		gap: var(--space-2);
	}

	.namensfeld input {
		flex: 1;
		min-width: 0;
		min-height: var(--tap-min);
		padding: 0 var(--space-3);
		border-radius: var(--radius);
		border: 1px solid var(--color-border);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
	}

	.namensfeld button {
		min-height: var(--tap-min);
		padding: 0 var(--space-4);
		border-radius: var(--radius);
		border: 1px solid transparent;
		background: var(--color-accent);
		color: var(--color-accent-contrast);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
</style>
