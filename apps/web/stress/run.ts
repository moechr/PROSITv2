/**
 * Sichtbarer Multi-Browser-Stresstest gegen den echten, bereits laufenden
 * Dev-Stack (apps/web :5183, apps/server :3000) -- siehe README.md in
 * diesem Ordner für Hintergrund und Bedienung.
 *
 * Jedes "Fenster" ist ein eigener, echter Chromium-Prozess (nicht nur ein
 * neuer BrowserContext) -- nur so lässt sich die Fensterposition über
 * `--window-position`/`--window-size` gezielt steuern und die Fenster
 * lassen sich als Kachel-Raster auf dem Bildschirm anordnen, wie gewünscht
 * ("mehrere Browserinstanzen bei denen man sehen kann was abgeht").
 *
 * Start: `npm run stress` (aus apps/web). Steuerseite:
 * http://localhost:4477 -- Regler dort ändern nur die Zielwerte in
 * config.ts, reconcile() unten gleicht einmal pro Sekunde die tatsächlich
 * laufenden Fenster daran an (neue starten, überzählige nach dem aktuellen
 * Aktionsschritt sauber schließen statt sie hart abzuwürgen).
 */
import { chromium, type Browser } from '@playwright/test';
import { getConfig, updateConfig } from './config.js';
import { registerActor, unregisterActor, listActors } from './stats.js';
import { runWaiterLoop } from './actorWaiter.js';
import { runStationLoop } from './actorStation.js';
import { startControlServer } from './controlServer.js';

const BASE_URL = process.env.STRESS_BASE_URL ?? 'http://localhost:5183';
const CONTROL_PORT = Number(process.env.STRESS_CONTROL_PORT ?? 4477);
const SCREEN_W = Number(process.env.STRESS_SCREEN_W ?? 1920);
const BOX_W = 480;
const BOX_H = 340;
const COLS = Math.max(1, Math.floor(SCREEN_W / BOX_W));

type Role = 'waiter' | 'station';

interface RunningActor {
	id: number;
	role: Role;
	browser: Browser;
	slot: number;
	stopRequested: boolean;
	done: Promise<void>;
}

let nextId = 1;
let nextSlot = 0;
const freeSlots: number[] = [];
function takeSlot(): number {
	return freeSlots.length > 0 ? freeSlots.shift()! : nextSlot++;
}
function releaseSlot(slot: number) {
	freeSlots.push(slot);
}

const running: RunningActor[] = [];

async function spawnActor(role: Role) {
	const id = nextId++;
	const slot = takeSlot();
	const x = (slot % COLS) * BOX_W;
	const y = Math.floor(slot / COLS) * BOX_H;

	const browser = await chromium.launch({
		headless: false,
		args: [`--window-position=${x},${y}`, `--window-size=${BOX_W},${BOX_H}`]
	});
	const context = await browser.newContext({
		baseURL: BASE_URL,
		viewport: { width: BOX_W - 16, height: BOX_H - 90 }
	});
	const page = await context.newPage();
	// window.confirm() (Bestätigung vor Barzahlung, falls in der Verwaltung
	// eingeschaltet) würde ohne Handler von Playwright automatisch ABGELEHNT
	// und den ganzen Zahlschritt hängen lassen -- siehe payment-confirm-
	// dialog.spec.ts für dieselbe Falle.
	page.on('dialog', (d) => d.accept().catch(() => {}));

	const name = role === 'waiter' ? `Kellner-Fenster ${id}` : `Stations-Fenster ${id}`;
	registerActor({ id, role, name, state: 'startet', ordersSent: 0, ordersFailed: 0, paysSent: 0, finishes: 0, since: Date.now() });

	const actor: RunningActor = {
		id,
		role,
		browser,
		slot,
		stopRequested: false,
		done: Promise.resolve()
	};
	actor.done = (async () => {
		try {
			if (role === 'waiter') {
				await runWaiterLoop({ id, page, context, isStopped: () => actor.stopRequested });
			} else {
				await runStationLoop({ id, page, isStopped: () => actor.stopRequested });
			}
		} catch (err) {
			console.error(`Fenster ${id} (${role}) abgestürzt, wird beim nächsten Abgleich neu gestartet:`, err);
		} finally {
			await browser.close().catch(() => {});
			unregisterActor(id);
			releaseSlot(slot);
			const idx = running.indexOf(actor);
			if (idx >= 0) running.splice(idx, 1);
		}
	})();

	running.push(actor);
}

async function stopOneActor(role: Role) {
	const candidate = running.find((a) => a.role === role && !a.stopRequested);
	if (!candidate) return;
	candidate.stopRequested = true;
	// Kein hartes browser.close() hier -- die Actor-Schleife selbst prüft
	// isStopped() zwischen zwei Aktionen und beendet sich sauber (inkl.
	// browser.close() im finally oben), damit ein Fenster nicht mitten in
	// einem Bestell-/Zahlschritt verschwindet.
	await candidate.done;
}

let reconciling = false;
async function reconcile() {
	if (reconciling) return; // vorheriger Abgleich läuft noch (z. B. weil ein Browser-Start langsam war)
	reconciling = true;
	try {
		const cfg = getConfig();
		const waiters = running.filter((a) => a.role === 'waiter' && !a.stopRequested);
		const stations = running.filter((a) => a.role === 'station' && !a.stopRequested);

		for (let i = waiters.length; i < cfg.waiterCount; i++) await spawnActor('waiter');
		for (let i = stations.length; i < cfg.stationWorkerCount; i++) await spawnActor('station');

		const waitersOver = waiters.length - cfg.waiterCount;
		for (let i = 0; i < waitersOver; i++) await stopOneActor('waiter');
		const stationsOver = stations.length - cfg.stationWorkerCount;
		for (let i = 0; i < stationsOver; i++) await stopOneActor('station');
	} finally {
		reconciling = false;
	}
}

async function shutdown() {
	console.log('\nBeende alle Fenster …');
	updateConfig({ waiterCount: 0, stationWorkerCount: 0 });
	for (const a of [...running]) a.stopRequested = true;
	await Promise.all(running.map((a) => a.done));
	process.exit(0);
}

/** Optionaler Start-Override, bevor überhaupt die Steuerseite geöffnet wurde -- z. B. `STRESS_WAITERS=2 STRESS_STATIONS=0 npm run stress` für einen kleinen Testlauf, ohne erst am Regler drehen zu müssen. */
function applyEnvOverrides() {
	const patch: Record<string, number> = {};
	if (process.env.STRESS_WAITERS !== undefined) patch.waiterCount = Number(process.env.STRESS_WAITERS);
	if (process.env.STRESS_STATIONS !== undefined) patch.stationWorkerCount = Number(process.env.STRESS_STATIONS);
	if (Object.keys(patch).length > 0) updateConfig(patch);
}

async function main() {
	applyEnvOverrides();
	startControlServer(CONTROL_PORT);
	console.log(`Steuerseite: http://localhost:${CONTROL_PORT}`);
	console.log(`Zielsystem: ${BASE_URL}`);
	console.log(`Start-Konfiguration: ${JSON.stringify(getConfig())}`);
	console.log('Strg+C beendet alle Fenster sauber.\n');

	process.on('SIGINT', shutdown);
	process.on('SIGTERM', shutdown);

	setInterval(() => {
		reconcile().catch((err) => console.error('Abgleich-Fehler:', err));
	}, 1000);
	await reconcile();

	// Regelmäßiger Status in der Konsole, für den Fall, dass die Steuerseite
	// gerade nicht offen ist.
	setInterval(() => {
		const actors = listActors();
		const errors = actors.reduce((s, a) => s + a.ordersFailed, 0);
		const orders = actors.reduce((s, a) => s + a.ordersSent, 0);
		console.log(`[Status] Fenster: ${actors.length} · Bestellt: ${orders} · Fehler: ${errors}`);
	}, 15000);
}

main();
