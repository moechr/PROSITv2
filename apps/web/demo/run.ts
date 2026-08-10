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
import { chromium, type Browser } from '@playwright/test';
import { parseArgs, type Role, type WindowSpec } from './config.js';

const options = parseArgs(process.argv.slice(2));

/** Hochkant wie am Handy -- PROSIT ist mobile-first (feste Bottom-Nav, Bezahldialog als Bottom-Sheet). */
const VIEWPORT = { width: 430, height: 860 };
/** Fensterrahmen, damit der Viewport nicht beschnitten wird. */
const CHROME_H = 120;

const STAFF_FALLBACK = ['Manuel', 'Christian', 'Andrea'];

interface OpenWindow {
	spec: WindowSpec;
	browser: Browser;
}

/**
 * Kachelt die Fenster über den Bildschirm. Bewusst mit Überlappung, wenn es
 * eng wird -- lieber alle sichtbar und leicht versetzt, als eines außerhalb
 * des Bildschirms.
 */
function tilePosition(index: number, total: number): { x: number; y: number } {
	const perRow = Math.max(1, Math.floor(options.screenWidth / (VIEWPORT.width + 12)));
	const rows = Math.ceil(total / perRow);
	const col = index % perRow;
	const row = Math.floor(index / perRow);
	const stepY = rows > 1 ? Math.max(0, Math.floor((options.screenHeight - VIEWPORT.height - CHROME_H) / (rows - 1))) : 0;
	return { x: col * (VIEWPORT.width + 12), y: row * stepY };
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
					specs.push({ role, label: `Bedienung – ${name}`, staffName: name });
				}
				break;
			case 'station':
				if (stations.length === 0) {
					console.warn('Keine Ausgabestellen gefunden — Station-Fenster übersprungen.');
					break;
				}
				for (const stationName of stations) {
					specs.push({ role, label: `Ausgabe – ${stationName}`, stationName });
				}
				break;
			case 'supervision':
				specs.push({ role, label: 'Ausgabe – alle Stationen' });
				break;
			case 'kasse':
				specs.push({ role, label: 'POS-Kasse', staffName: staff[0] });
				break;
			case 'verwaltung':
				specs.push({ role, label: 'Verwaltung', staffName: staff[0] });
				break;
			case 'agent':
				specs.push({ role, label: 'Druck-Agent', url: options.agentUrl });
				break;
		}
	}
	return specs;
}

/** Meldet ein Fenster in seiner Rolle an und navigiert an den Zielort. */
async function openWindow(spec: WindowSpec, index: number, total: number): Promise<OpenWindow> {
	const { x, y } = tilePosition(index, total);
	const browser = await chromium.launch({
		headless: false,
		args: [`--window-position=${x},${y}`, `--window-size=${VIEWPORT.width},${VIEWPORT.height + CHROME_H}`]
	});
	const context = await browser.newContext({ baseURL: options.baseUrl, viewport: VIEWPORT });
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

	console.log(`Öffne ${specs.length} Fenster (${options.baseUrl}) …\n`);
	const open: OpenWindow[] = [];
	for (const [index, spec] of specs.entries()) {
		try {
			open.push(await openWindow(spec, index, specs.length));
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
