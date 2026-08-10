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
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chromium, type Browser } from '@playwright/test';
import { EMULATORS, PHONE_VIEWPORT, STATION_VIEWPORT, parseArgs, type EmulatorSpec, type WindowSpec } from './config.js';

const options = parseArgs(process.argv.slice(2));

/** Fensterrahmen, damit der Viewport nicht beschnitten wird. */
const CHROME_H = 120;

const STAFF_FALLBACK = ['Manuel', 'Christian', 'Andrea'];

interface OpenWindow {
	spec: WindowSpec;
	browser: Browser;
}

/**
 * Ordnet die verschieden breiten Fenster zeilenweise an: von links füllen,
 * umbrechen wenn die Bildschirmbreite nicht mehr reicht. Reicht die Höhe
 * nicht, wird die nächste Zeile bewusst überlappend gesetzt -- lieber alle
 * sichtbar und versetzt, als eines außerhalb des Bildschirms.
 */
function layout(specs: WindowSpec[]): { x: number; y: number }[] {
	const positions: { x: number; y: number }[] = [];
	let x = 0;
	let y = 0;
	let rowHeight = 0;
	for (const spec of specs) {
		if (x > 0 && x + spec.width > options.screenWidth) {
			x = 0;
			y += rowHeight;
			rowHeight = 0;
		}
		// Nicht unten hinausschieben: ab da überlappend stapeln.
		const maxY = Math.max(0, options.screenHeight - 200);
		positions.push({ x, y: Math.min(y, maxY) });
		x += spec.width + 12;
		rowHeight = Math.max(rowHeight, spec.height + CHROME_H);
	}
	return positions;
}

const emulatorProcesses: ChildProcess[] = [];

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

async function fetchStaffNames(): Promise<string[]> {
	try {
		const res = await fetch(`${options.apiBase}/staff`);
		const data = (await res.json()) as { staff?: { name: string }[] } | { name: string }[];
		const list = Array.isArray(data) ? data : (data.staff ?? []);
		return list.map((s) => s.name);
	} catch {
		return [];
	}
}

/** Baut die Fensterliste -- Ausgabestellen kommen vom Server, nicht aus einer festen Liste. */
async function planWindows(): Promise<WindowSpec[]> {
	const staff = (await fetchStaffNames()).length > 0 ? await fetchStaffNames() : STAFF_FALLBACK;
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
			case 'station':
				if (stations.length === 0) {
					console.warn('Keine Ausgabestellen gefunden — Station-Fenster übersprungen.');
					break;
				}
				for (const stationName of stations) {
					specs.push({ role, label: `Ausgabe – ${stationName}`, stationName, ...STATION_VIEWPORT });
				}
				break;
			case 'supervision':
				specs.push({ role, label: 'Ausgabe – alle Stationen', ...STATION_VIEWPORT });
				break;
			case 'kasse':
				specs.push({ role, label: 'POS-Kasse', staffName: staff[0], ...PHONE_VIEWPORT });
				break;
			case 'verwaltung':
				specs.push({ role, label: 'Verwaltung', staffName: staff[0], ...STATION_VIEWPORT });
				break;
			case 'agent':
				specs.push({ role, label: 'Druck-Agent', url: options.agentUrl, ...STATION_VIEWPORT });
				break;
			case 'emulator':
				// Kein Browserfenster, sondern ein eigenes Programm je Bonsorte --
				// wird unten gesondert gestartet, taucht hier nur der
				// Vollständigkeit halber auf.
				for (const emulator of EMULATORS) {
					specs.push({
						role,
						label: `Bondrucker – ${emulator.name} (Port ${emulator.port})`,
						emulator,
						width: 0,
						height: 0
					});
				}
				break;
		}
	}
	return specs;
}

/** Meldet ein Fenster in seiner Rolle an und navigiert an den Zielort. */
async function openWindow(spec: WindowSpec, position: { x: number; y: number }): Promise<OpenWindow> {
	const viewport = { width: spec.width, height: spec.height };
	const browser = await chromium.launch({
		headless: false,
		args: [
			`--window-position=${position.x},${position.y}`,
			`--window-size=${viewport.width},${viewport.height + CHROME_H}`
		]
	});
	const context = await browser.newContext({ baseURL: options.baseUrl, viewport });
	const page = await context.newPage();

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
	const specs = await planWindows();
	if (specs.length === 0) {
		console.error('Nichts zu öffnen. Läuft der Server? Rollen prüfen (--rollen=...).');
		process.exitCode = 1;
		return;
	}

	// Der Emulator ist kein Browserfenster -- eigener Prozess, eigene Behandlung.
	const emulatorSpecs = specs.filter((s) => s.role === 'emulator');
	const browserSpecs = specs.filter((s) => s.role !== 'emulator');

	console.log(`Öffne ${specs.length} Fenster (${options.baseUrl}) …\n`);

	for (const spec of emulatorSpecs) {
		const started = spec.emulator ? startEmulator(spec.emulator) : false;
		console.log(started ? `  ✓ ${spec.label}` : `  ✗ ${spec.label}: nicht gefunden (${options.emulatorPath})`);
	}

	const positions = layout(browserSpecs);
	const open: OpenWindow[] = [];
	for (const [index, spec] of browserSpecs.entries()) {
		try {
			open.push(await openWindow(spec, positions[index]));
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
