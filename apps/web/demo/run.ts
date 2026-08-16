/**
 * Demo-/Probierbetrieb: öffnet mehrere echte Browserfenster, jedes schon in
 * seiner Rolle angemeldet, und ordnet sie als Kachelraster an. Danach
 * passiert nichts mehr von allein -- die Fenster gehören dem Menschen davor
 * (hands-on gewünscht, 2026-08-10: "einzelne fenster zum selber bedienen/
 * probieren/vorführen").
 *
 * Start aus apps/web:
 *   npm run demo                                  Standardaufbau
 *   npm run demo -- --rollen=bedienung,station    nur diese Rollen
 *   npm run demo -- --bedienungen=2               zwei Bedienungs-Fenster
 *   npm run demo -- --rollen=bedienung,station,kasse,verwaltung,agent
 *
 * Beenden mit Strg+C -- schließt alle Fenster zusammen.
 *
 * Nicht zu verwechseln mit `npm run stress`: dort steuern Automaten die
 * Fenster und erzeugen Last. Hier wird nichts automatisch bedient.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { chromium, type Browser, type Page } from '@playwright/test';
import {
	EMULATORS,
	EMULATOR_VIEWPORT,
	PHONE_VIEWPORT,
	STATION_VIEWPORT,
	parseArgs,
	type EmulatorSpec,
	type WindowSpec
} from './config.js';
import { layout, type Box } from './layout.js';
import { serviceSpecs, startServices, stopServices, type StartedService } from './services.js';

const options = parseArgs(process.argv.slice(2));
const execFileAsync = promisify(execFile);

const STAFF_FALLBACK = ['Manuel', 'Christian', 'Andrea'];

interface OpenWindow {
	spec: WindowSpec;
	browser: Browser;
}

/**
 * Ermittelt den nutzbaren Bildschirmbereich. Unter Windows den
 * *Arbeitsbereich* (ohne Taskleiste) -- mit der vollen Höhe gerechnet
 * verschwände die unterste Fensterreihe teilweise hinter der Leiste.
 *
 * Vorher wurde schlicht 1920x1080 angenommen. Auf einem breiteren Bildschirm
 * blieb dadurch die halbe Fläche ungenutzt, und weil die alte Anordnung bei
 * Platzmangel stapelte, lagen Fenster übereinander (2026-08-11 gemeldet, auf
 * einem 3440x1392-Bildschirm).
 */
async function detectScreen(): Promise<{ width: number; height: number; detected: boolean }> {
	if (options.screenWidth > 0 && options.screenHeight > 0) {
		return { width: options.screenWidth, height: options.screenHeight, detected: true };
	}
	if (process.platform === 'win32') {
		try {
			const { stdout } = await execFileAsync(
				'powershell.exe',
				[
					'-NoProfile',
					'-NonInteractive',
					'-Command',
					'Add-Type -AssemblyName System.Windows.Forms; $a = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea; "$($a.Width)x$($a.Height)"'
				],
				{ windowsHide: true }
			);
			const [w, h] = stdout.trim().split('x').map(Number);
			if (w > 0 && h > 0) return { width: w, height: h, detected: true };
		} catch {
			// weiter mit dem Standardwert unten
		}
	}
	return { width: 1920, height: 1080, detected: false };
}

const emulatorProcesses: ChildProcess[] = [];

/**
 * Schiebt ein Fenster, das nicht uns gehört, an seinen Platz -- der Emulator
 * ist ein eigenes Programm, dem wir keine Fensterposition mitgeben können.
 *
 * Das Fenster entsteht erst kurz nach dem Prozess, deshalb wird auf sein
 * Handle gewartet. Klappt es nicht, bleibt das Fenster dort, wo Windows es
 * hingelegt hat -- ärgerlich, aber kein Grund, die Demo abzubrechen.
 */
async function positionNativeWindow(pid: number, box: Box): Promise<boolean> {
	if (process.platform !== 'win32') return false;
	const script = `
$sig = '[DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int t, bool r);'
$api = Add-Type -MemberDefinition $sig -Name W -Namespace D -PassThru
$deadline = (Get-Date).AddSeconds(10)
do {
  $p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne 0) {
    $api::MoveWindow($p.MainWindowHandle, ${box.x}, ${box.y}, ${box.width}, ${box.height}, $true) | Out-Null
    # Ein zweites Mal nach kurzer Pause: das Fenster stellt sich beim
    # Hochfahren teils noch selbst um und überschrieb sonst unsere Maße
    # (real gesehen: 705 statt 347 px breit).
    Start-Sleep -Milliseconds 700
    $p.Refresh()
    if ($p.MainWindowHandle -ne 0) {
      $api::MoveWindow($p.MainWindowHandle, ${box.x}, ${box.y}, ${box.width}, ${box.height}, $true) | Out-Null
    }
    'ok'; exit 0
  }
  Start-Sleep -Milliseconds 250
  if ($p) { $p.Refresh() }
} while ((Get-Date) -lt $deadline)
'kein Fenster'`;
	try {
		const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
			windowsHide: true
		});
		return stdout.trim() === 'ok';
	} catch {
		return false;
	}
}

/**
 * Startet einen ESC/POS-Emulator (eigenes Programm mit eigenem Fenster, siehe
 * docs/architecture.md). Zeigt den Bon so, wie ihn ein Drucker verstehen
 * würde -- beim Vorführen der überzeugendste Teil, weil man das Ergebnis
 * sieht statt nur "gedruckt" im Protokoll.
 *
 * Name und Port gehen als Argumente mit, damit mehrere nebeneinander laufen
 * können (einer je Bonsorte). Läuft auf dem Port schon einer, beendet sich
 * dieser hier sofort wieder -- das ist in Ordnung, das offene Fenster tut es
 * ja.
 */
function startEmulator(emulator: EmulatorSpec): boolean {
	if (!options.emulatorPath || !existsSync(options.emulatorPath)) return false;
	const child = spawn(options.emulatorPath, ['--name', emulator.name, '--port', String(emulator.port)], {
		detached: false,
		stdio: 'ignore'
	});
	child.on('error', () => {});
	emulatorProcesses.push(child);
	return true;
}

async function fetchStations(): Promise<string[]> {
	try {
		const res = await fetch(`${options.apiBase}/stations`);
		const data = (await res.json()) as { stations: { name: string }[] };
		return data.stations.map((s) => s.name);
	} catch {
		return [];
	}
}

interface DemoStaff {
	name: string;
	/** Leer heißt "alles erlaubt" (session.svelte.ts: darf()) -- genau wie beim echten Login. */
	allowedViews: string[];
}

async function fetchStaff(): Promise<DemoStaff[]> {
	try {
		const res = await fetch(`${options.apiBase}/staff`);
		const data = (await res.json()) as { staff?: DemoStaff[] } | DemoStaff[];
		const list = Array.isArray(data) ? data : (data.staff ?? []);
		return list.map((s) => ({ name: s.name, allowedViews: s.allowedViews ?? [] }));
	} catch {
		return [];
	}
}

/**
 * Wer darf die verlangte Ansicht überhaupt öffnen (Migration 0031,
 * 2026-08-16)? Vor der Personal-Zugriffsverwaltung zeigte die Anmeldung bei
 * JEDER Person alle vier Ansichten -- seitdem filtert sie nach den Rechten
 * der ausgewählten Person (`routes/+page.svelte`, `views = $derived(...)`).
 * Ein Fenster, das z. B. "Ausgabestelle" ohne passend berechtigte Person
 * anmeldet, findet die Option im Dropdown schlicht nicht mehr -- genau das
 * ließ die Ausgabe-/Kasse-/Verwaltungs-Fenster dieser Demo hier
 * hängenbleiben (real aufgetreten, 2026-08-16: "npm run demo ist kaputt").
 * Erste Person mit dem passenden Recht gewinnt; niemand berechtigt (leere
 * Personalliste zählt dabei als "alle dürfen alles", siehe `darf()`) fällt
 * auf die erste Person überhaupt zurück und warnt.
 */
function staffFor(staff: DemoStaff[], view: 'bedienung' | 'kasse' | 'station' | 'verwaltung'): string | undefined {
	if (staff.length === 0) return undefined;
	const berechtigt = staff.find((s) => s.allowedViews.length === 0 || s.allowedViews.includes(view));
	if (berechtigt) return berechtigt.name;
	console.warn(`  ! Niemand in der Personalliste darf "${view}" -- melde stattdessen ${staff[0].name} an (wird abgelehnt).`);
	return staff[0].name;
}

/** Baut die Fensterliste -- Ausgabestellen kommen vom Server, nicht aus einer festen Liste. */
async function planWindows(): Promise<WindowSpec[]> {
	const staffRecords = await fetchStaff();
	const staff = staffRecords.length > 0 ? staffRecords.map((s) => s.name) : STAFF_FALLBACK;
	const stations = await fetchStations();
	const specs: WindowSpec[] = [];

	for (const role of options.roles) {
		switch (role) {
			case 'bedienung':
				for (let i = 0; i < options.waiters; i++) {
					const name = staff[i % staff.length];
					specs.push({ role, label: `Bedienung – ${name}`, staffName: name, ...PHONE_VIEWPORT });
				}
				break;
			case 'station': {
				if (stations.length === 0) {
					console.warn('Keine Ausgabestellen gefunden — Station-Fenster übersprungen.');
					break;
				}
				const stationStaff = staffFor(staffRecords, 'station');
				for (const stationName of stations) {
					specs.push({ role, label: `Ausgabe – ${stationName}`, staffName: stationStaff, stationName, ...STATION_VIEWPORT });
				}
				break;
			}
			case 'supervision':
				specs.push({
					role,
					label: 'Ausgabe – alle Stationen',
					staffName: staffFor(staffRecords, 'station'),
					...STATION_VIEWPORT
				});
				break;
			case 'kasse':
				specs.push({ role, label: 'POS-Kasse', staffName: staffFor(staffRecords, 'kasse'), ...PHONE_VIEWPORT });
				break;
			case 'verwaltung':
				specs.push({ role, label: 'Verwaltung', staffName: staffFor(staffRecords, 'verwaltung'), ...STATION_VIEWPORT });
				break;
			case 'agent':
				specs.push({ role, label: 'Druck-Agent', url: options.agentUrl, ...STATION_VIEWPORT });
				break;
			case 'emulator':
				// Kein Browserfenster, sondern ein eigenes Programm je Bonsorte.
				// Es bekommt trotzdem eine Wunschgröße und einen Platz in der
				// Anordnung -- sonst legt Windows es irgendwo hin und es deckt
				// die anderen zu.
				for (const emulator of EMULATORS) {
					specs.push({
						role,
						label: `Bondrucker – ${emulator.name} (Port ${emulator.port})`,
						emulator,
						...EMULATOR_VIEWPORT
					});
				}
				break;
		}
	}
	return specs;
}

/**
 * Beantwortet `confirm()`/`prompt()` in einem Demo-Fenster -- sonst passiert
 * beim Klick nichts.
 *
 * Der Grund ist eine Eigenheit der Fernsteuerung: **ohne Zuhörer lehnt
 * Playwright jeden Dialog automatisch ab.** `confirm()` liefert dann `false`,
 * ganz ohne dass etwas auf dem Bildschirm erscheint. Für den Menschen davor
 * sieht das aus, als täte der Knopf nichts.
 *
 * Real aufgeschlagen (hands-on gemeldet, 2026-08-11): an der Theke ließ sich
 * keine Gruppe mehr mit "alle" abarbeiten. "Alle drucken" fragt ab 10 Stück
 * sicherheitshalber nach -- und an einer Theke liegt jede Gruppe darüber.
 * "1×" fragt nicht und funktionierte deshalb weiter. Betrifft genauso das
 * Zurücksetzen im Agenten und dessen `prompt()`-Eingaben.
 *
 * Ein echter Dialog lässt sich hier nicht zeigen: die Seite steht still,
 * solange er offen ist. Deshalb zusagen -- und die Frage im Terminal
 * ausgeben, damit nachvollziehbar bleibt, was da bestätigt wurde.
 */
function answerDialogs(spec: WindowSpec, page: Page): void {
	page.on('dialog', async (dialog) => {
		console.log(`  ↳ ${spec.label}: „${dialog.message()}" — automatisch bestätigt`);
		// defaultValue mitgeben: bei prompt() sonst ein leerer Text.
		await dialog.accept(dialog.defaultValue()).catch(() => {});
	});
}

/** Meldet ein Fenster in seiner Rolle an und navigiert an den Zielort. */
async function openWindow(spec: WindowSpec, box: Box): Promise<OpenWindow> {
	const browser = await chromium.launch({
		headless: false,
		args: [`--window-position=${box.x},${box.y}`, `--window-size=${box.width},${box.height}`]
	});
	// `viewport: null` = die Seite füllt das Fenster, was immer daraus wird.
	//
	// Mit einer festen Viewport-Größe rendert Playwright die Seite in genau
	// diesen Maßen, unabhängig vom echten Fenster -- passte beides nicht
	// zusammen, stand der Inhalt in einer Ecke und der Rest blieb leer. Genau
	// das trat auf, sobald Chrome ein Fenster auf seine Mindestbreite aufzog
	// (hands-on gemeldet, 2026-08-11: "der viewport passt nicht zur
	// fensterbreite"). Die Fenstergröße ist ohnehin die ehrlichere Angabe --
	// so verhält sich das Fenster auch beim Ziehen an der Kante wie ein
	// normaler Browser.
	const context = await browser.newContext({ baseURL: options.baseUrl, viewport: null });
	context.on('page', (p) => answerDialogs(spec, p));
	const page = await context.newPage();
	answerDialogs(spec, page);

	// Der Agent hat eine eigene Oberfläche, keine PROSIT-Anmeldung.
	if (spec.role === 'agent') {
		await page.goto(spec.url ?? options.agentUrl);
		return { spec, browser };
	}

	const view =
		spec.role === 'verwaltung' ? 'Verwaltung' : spec.role === 'station' || spec.role === 'supervision' ? 'Ausgabestelle' : 'Bedienung';

	await page.goto('/');
	if (spec.staffName) {
		await page.getByLabel('Personal').selectOption({ label: spec.staffName }).catch(async () => {
			// Frische Installation ohne Personal: dann ist es ein Freitextfeld.
			await page.getByLabel('Name').fill(spec.staffName!);
		});
	}
	await page.getByLabel('Ansicht').selectOption({ label: view });
	await page.getByRole('button', { name: 'Einloggen' }).click();

	if (spec.role === 'station' && spec.stationName) {
		await page.waitForURL('**/station**', { timeout: 15000 });
		await page.getByRole('button', { name: spec.stationName, exact: true }).click();
	} else if (spec.role === 'supervision') {
		await page.waitForURL('**/station**', { timeout: 15000 });
		await page.getByRole('button', { name: /alle/i }).first().click().catch(() => {});
	} else if (spec.role === 'kasse') {
		// POS-Kasse hängt am Menü, nicht an der Rollenauswahl -- und ist nur
		// da, wenn Direktverkauf in der Verwaltung eingeschaltet ist.
		await page.waitForURL('**/tables', { timeout: 15000 });
		await page.getByRole('button', { name: 'Menü' }).click();
		const link = page.getByRole('link', { name: 'POS-Kasse', exact: true });
		if ((await link.count()) === 0) {
			console.warn('POS-Kasse ist nicht eingeschaltet (Verwaltung → Event → Direktverkauf) — Fenster bleibt auf der Tischliste.');
			await page.keyboard.press('Escape');
		} else {
			await link.click();
		}
	}

	return { spec, browser };
}

async function main(): Promise<void> {
	// Erst die Dienste, dann die Fenster: die Fensterliste wird aus `GET
	// /stations` gebaut, dafür muss der Server schon antworten. Gestartet wird
	// nur, was nicht ohnehin läuft -- ein Stack in eigenen Terminals bleibt
	// unangetastet und wird am Ende auch nicht mit abgeräumt.
	let startedServices: StartedService[] = [];
	if (options.startServices) {
		console.log('Dienste …');
		startedServices = await startServices(serviceSpecs(options));
		console.log('');
	}

	const specs = await planWindows();
	if (specs.length === 0) {
		console.error('Nichts zu öffnen. Läuft der Server? Rollen prüfen (--rollen=...).');
		// Auch auf diesem Weg zurücklassen, was wir vorgefunden haben.
		stopServices(startedServices);
		process.exitCode = 1;
		return;
	}

	// Eine gemeinsame Anordnung für ALLE Fenster -- die Emulatoren zählen mit,
	// sonst deckten sie den Rest zu.
	const screen = await detectScreen();
	const { boxes, fits } = layout(specs, screen);

	console.log(
		`Öffne ${specs.length} Fenster auf ${screen.width}×${screen.height}` +
			`${screen.detected ? '' : ' (angenommen — mit --breite/--hoehe anpassen)'} (${options.baseUrl}) …\n`
	);
	if (!fits) {
		// Lieber sagen als stillschweigend etwas aus dem Bild schieben: unter
		// Chromes Mindestfensterbreite geht es nicht, da hilft nur weniger.
		console.warn(
			`  ! Für ${specs.length} Fenster ist der Bildschirm zu klein — sie überlappen.\n` +
				'    Weniger öffnen, z. B. --rollen=bedienung,station oder --rollen=bedienung,station,emulator\n'
		);
	}

	const open: OpenWindow[] = [];
	for (const [index, spec] of specs.entries()) {
		const box = boxes[index];

		// Der Emulator ist kein Browserfenster: eigener Prozess, und geschoben
		// wird er erst, wenn sein Fenster existiert.
		if (spec.role === 'emulator') {
			if (!spec.emulator || !startEmulator(spec.emulator)) {
				console.log(`  ✗ ${spec.label}: nicht gefunden (${options.emulatorPath})`);
				continue;
			}
			const pid = emulatorProcesses[emulatorProcesses.length - 1]?.pid;
			const placed = pid ? await positionNativeWindow(pid, box) : false;
			console.log(`  ✓ ${spec.label}${placed ? '' : ' (Fenster nicht platzierbar)'}`);
			continue;
		}

		try {
			open.push(await openWindow(spec, box));
			console.log(`  ✓ ${spec.label}`);
		} catch (err) {
			// Ein Fenster, das nicht aufgeht, darf die anderen nicht verhindern.
			console.warn(`  ✗ ${spec.label}: ${(err as Error).message}`);
		}
	}

	console.log('\nFenster sind offen und angemeldet — jetzt selbst bedienen.');
	console.log('Beenden mit Strg+C (schließt alle zusammen).');

	const shutdown = async () => {
		console.log('\nSchließe Fenster …');
		for (const child of emulatorProcesses) child.kill();
		await Promise.allSettled(open.map((w) => w.browser.close()));
		if (startedServices.length > 0) {
			console.log(`Beende ${startedServices.map((s) => s.name).join(', ')} …`);
			stopServices(startedServices);
		}
		process.exit(0);
	};
	process.on('SIGINT', shutdown);
	process.on('SIGTERM', shutdown);

	// Offen halten, bis abgebrochen wird.
	await new Promise(() => {});
}

main().catch((err) => {
	console.error(`Fehler: ${(err as Error).message}`);
	process.exitCode = 1;
});
