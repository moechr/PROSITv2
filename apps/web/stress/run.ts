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
 *
 * Drei Fenster-Rollen (hands-on gemeldet, 2026-08-09: "Die Ausgabeansichten
 * sollen auch getestet werden"): "waiter" (bestellt/kassiert),
 * "stationSupervision" (räumt die kombinierte Alle-Stationen-Ansicht ab),
 * "stationReal" -- ein festes Fenster PRO ECHTER Ausgabestelle, einmalig
 * beim Start über `GET /stations` ermittelt (nicht hart verdrahtet).
 */
import { chromium, type Browser } from '@playwright/test';
import { getConfig, updateConfig } from './config.js';
import { registerActor, unregisterActor, listActors } from './stats.js';
import { runWaiterLoop } from './actorWaiter.js';
import { runStationLoop, type StationTarget } from './actorStation.js';
import { startControlServer } from './controlServer.js';
import { logEvent, logFilePath, closeLog } from './logger.js';

const BASE_URL = process.env.STRESS_BASE_URL ?? 'http://localhost:5183';
const API_BASE = process.env.STRESS_API_BASE ?? 'http://localhost:3000';
const CONTROL_PORT = Number(process.env.STRESS_CONTROL_PORT ?? 4477);
const SCREEN_W = Number(process.env.STRESS_SCREEN_W ?? 1920);
// Viewport bewusst hochkant/telefonartig -- PROSIT ist mobile-first designt
// (fixe Bottom-Nav, Bezahldialog als Bottom-Sheet). Ein ursprünglich viel zu
// niedriger Viewport (250px) sorgte real dafür, dass Playwright den
// "Als bezahlt markieren"-Button nie in den sichtbaren Bereich scrollen
// konnte -- 30s-Timeout pro Klick, fälschlich als Fehler gezählt. Über
// STRESS_VIEWPORT_W/H anpassbar, z. B. für viele kleine Fenster auf einem
// großen Monitor.
const VIEWPORT_W = Number(process.env.STRESS_VIEWPORT_W ?? 390);
const VIEWPORT_H = Number(process.env.STRESS_VIEWPORT_H ?? 760);
// Etwas Zuschlag für die Browser-Chrome (Tableiste/Adressleiste) des
// sichtbaren Fensters außenrum.
const BOX_W = VIEWPORT_W + 20;
const BOX_H = VIEWPORT_H + 110;
const COLS = Math.max(1, Math.floor(SCREEN_W / BOX_W));

type Role = 'waiter' | 'stationSupervision' | 'stationReal';

interface RunningActor {
	id: number;
	role: Role;
	stationId?: string;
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

async function spawnActor(role: Role, station?: { id: string; name: string }) {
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
		viewport: { width: VIEWPORT_W, height: VIEWPORT_H }
	});
	const page = await context.newPage();
	// window.confirm() (Bestätigung vor Barzahlung, falls in der Verwaltung
	// eingeschaltet) würde ohne Handler von Playwright automatisch ABGELEHNT
	// und den ganzen Zahlschritt hängen lassen -- siehe payment-confirm-
	// dialog.spec.ts für dieselbe Falle.
	page.on('dialog', (d) => d.accept().catch(() => {}));

	// Persistentes Protokoll für die Nachbetrachtung (hands-on gemeldet,
	// 2026-08-09: "ist es dann auch möglich die fehler von den tests zu
	// analysieren?", siehe logger.ts/analyze.ts). `pageerror` ist das
	// wertvollste Signal hier -- ein unbehandelter Fehler IM Browser ist ein
	// echter PROSIT-Bug, kein Nebeneffekt des Chaos-Werkzeugs. `console`/
	// `requestfailed`/4xx-/5xx-Antworten liefern zusätzlichen Kontext, auch
	// wenn ein Teil davon durch absichtlich injizierte Ausfallszenarien
	// erwartbar ist (in `npm run stress:analyze` entsprechend eingeordnet).
	page.on('pageerror', (err) => {
		logEvent({ actorId: id, role, type: 'pageerror', message: err.message, stack: err.stack });
	});
	page.on('console', (msg) => {
		if (msg.type() === 'error' || msg.type() === 'warning') {
			logEvent({ actorId: id, role, type: 'console', level: msg.type(), text: msg.text() });
		}
	});
	page.on('requestfailed', (req) => {
		logEvent({ actorId: id, role, type: 'requestfailed', url: req.url(), method: req.method(), failure: req.failure()?.errorText });
	});
	// Getrennt von 5xx erfasst (eigener Typ `client_error`) -- 4xx ist beim
	// ersten echten Lauf (2026-08-09) blind geblieben: Console zeigte "48x
	// 409 Conflict"/"10x 404" OHNE URL, nicht einordbar. 4xx ist im Alltag
	// meist erwartetes Verhalten (z. B. 409 = Ausverkauft-Konflikt beim
	// Bestellen), 5xx dagegen praktisch immer ein echter Serverfehler --
	// deshalb eigene Kategorie statt in `server_error` mit hineinzumischen.
	page.on('response', (res) => {
		const status = res.status();
		if (status >= 500) {
			logEvent({ actorId: id, role, type: 'server_error', url: res.url(), method: res.request().method(), status });
		} else if (status >= 400) {
			logEvent({ actorId: id, role, type: 'client_error', url: res.url(), method: res.request().method(), status });
		}
	});

	const name =
		role === 'waiter'
			? `Kellner-Fenster ${id}`
			: role === 'stationSupervision'
				? `Supervision-Fenster ${id}`
				: `Station „${station?.name}“ (${id})`;
	registerActor({
		id,
		role: role === 'waiter' ? 'waiter' : 'station',
		name,
		state: 'startet',
		ordersSent: 0,
		ordersFailed: 0,
		paysSent: 0,
		paysFailed: 0,
		finishes: 0,
		since: Date.now()
	});

	const actor: RunningActor = {
		id,
		role,
		stationId: station?.id,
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
				const target: StationTarget =
					role === 'stationSupervision' ? { mode: 'supervision' } : { mode: 'station', stationId: station!.id, stationName: station!.name };
				await runStationLoop({ id, page, context, target, isStopped: () => actor.stopRequested });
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

async function stopActor(actor: RunningActor) {
	actor.stopRequested = true;
	// Kein hartes browser.close() hier -- die Actor-Schleife selbst prüft
	// isStopped() zwischen zwei Aktionen und beendet sich sauber (inkl.
	// browser.close() im finally oben), damit ein Fenster nicht mitten in
	// einem Bestell-/Zahlschritt verschwindet.
	await actor.done;
}

async function stopOneActor(role: Role) {
	const candidate = running.find((a) => a.role === role && !a.stopRequested);
	if (candidate) await stopActor(candidate);
}

/** Einmalig beim Start ermittelt (nicht hart verdrahtet, nicht live nachgeladen -- Stationen ändern sich während eines laufenden Stresstests i. d. R. nicht). Leere Liste bei Fehler statt Absturz: `realStationWindows` bleibt dann einfach wirkungslos. */
async function fetchRealStations(): Promise<{ id: string; name: string }[]> {
	try {
		const res = await fetch(`${API_BASE}/stations`);
		if (!res.ok) return [];
		const data = (await res.json()) as { stations: { id: string; name: string }[] };
		return data.stations ?? [];
	} catch (err) {
		console.error(`Konnte Stationsliste nicht laden (${API_BASE}/stations):`, err);
		return [];
	}
}

let realStations: { id: string; name: string }[] = [];

let reconciling = false;
async function reconcile() {
	if (reconciling) return; // vorheriger Abgleich läuft noch (z. B. weil ein Browser-Start langsam war)
	reconciling = true;
	try {
		const cfg = getConfig();
		const waiters = running.filter((a) => a.role === 'waiter' && !a.stopRequested);
		const supervisions = running.filter((a) => a.role === 'stationSupervision' && !a.stopRequested);
		const realWindows = running.filter((a) => a.role === 'stationReal' && !a.stopRequested);

		for (let i = waiters.length; i < cfg.waiterCount; i++) await spawnActor('waiter');
		for (let i = supervisions.length; i < cfg.stationWorkerCount; i++) await spawnActor('stationSupervision');

		const waitersOver = waiters.length - cfg.waiterCount;
		for (let i = 0; i < waitersOver; i++) await stopOneActor('waiter');
		const supervisionsOver = supervisions.length - cfg.stationWorkerCount;
		for (let i = 0; i < supervisionsOver; i++) await stopOneActor('stationSupervision');

		if (cfg.realStationWindows && realStations.length > 0) {
			for (const st of realStations) {
				if (!realWindows.some((a) => a.stationId === st.id)) await spawnActor('stationReal', st);
			}
		} else if (realWindows.length > 0) {
			for (const a of realWindows) await stopActor(a);
		}
	} finally {
		reconciling = false;
	}
}

async function shutdown() {
	console.log('\nBeende alle Fenster …');
	updateConfig({ waiterCount: 0, stationWorkerCount: 0, realStationWindows: false });
	for (const a of [...running]) a.stopRequested = true;
	await Promise.all(running.map((a) => a.done));
	console.log(`Protokoll dieses Laufs: ${logFilePath}`);
	console.log('Auswertung: npm run stress:analyze');
	await closeLog();
	process.exit(0);
}

/** Optionaler Start-Override, bevor überhaupt die Steuerseite geöffnet wurde -- z. B. `STRESS_WAITERS=2 STRESS_STATIONS=0 npm run stress` für einen kleinen Testlauf, ohne erst am Regler drehen zu müssen. */
function applyEnvOverrides() {
	const patch: Record<string, number | boolean> = {};
	if (process.env.STRESS_WAITERS !== undefined) patch.waiterCount = Number(process.env.STRESS_WAITERS);
	if (process.env.STRESS_STATIONS !== undefined) patch.stationWorkerCount = Number(process.env.STRESS_STATIONS);
	if (process.env.STRESS_REAL_STATIONS !== undefined) patch.realStationWindows = process.env.STRESS_REAL_STATIONS === '1';
	if (Object.keys(patch).length > 0) updateConfig(patch);
}

async function main() {
	applyEnvOverrides();
	realStations = await fetchRealStations();
	if (getConfig().realStationWindows && realStations.length === 0) {
		console.warn('Keine Stationen gefunden (oder Server nicht erreichbar) -- echte Ausgabestellen-Fenster bleiben aus, bis der Server läuft und neu gestartet wird.');
	}

	startControlServer(CONTROL_PORT);
	console.log(`Steuerseite: http://localhost:${CONTROL_PORT}`);
	console.log(`Zielsystem: ${BASE_URL} (API: ${API_BASE})`);
	console.log(`Echte Ausgabestellen gefunden: ${realStations.map((s) => s.name).join(', ') || '(keine)'}`);
	console.log(`Protokoll: ${logFilePath}`);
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
