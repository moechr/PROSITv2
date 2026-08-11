/**
 * Startet die Dienste, die der Demo-Betrieb braucht -- aber nur die, die
 * nicht ohnehin schon laufen.
 *
 * Der Grund für "erst prüfen, dann starten": im Alltag läuft der Stack
 * meistens schon in eigenen Terminals. Würde die Demo blind alles neu
 * starten, nähme sie entweder die Ports weg (Postgres, Vite mit
 * `strictPort`) oder sie beendete am Ende Prozesse, die ihr nie gehörten.
 * Deshalb gilt hier durchgehend: **beendet wird nur, was diese Demo selbst
 * gestartet hat.**
 *
 * Reihenfolge ist nicht beliebig -- Postgres muss stehen, bevor der Server
 * seine erste Abfrage macht.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createConnection } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** apps/web/demo -> Wurzel des Monorepos */
const repoRoot = resolve(here, '..', '..', '..');
const appsDir = resolve(repoRoot, 'apps');

export interface ServiceSpec {
	name: string;
	/** Ist der Dienst da? Muss ohne Nebenwirkung prüfbar sein. */
	check: () => Promise<boolean>;
	command: string;
	args: string[];
	cwd: string;
	/** So lange auf das erste Lebenszeichen warten. */
	readyTimeoutMs: number;
	/** Klartext, wenn es nicht hochkommt -- der Hinweis muss zum Dienst passen. */
	hint: string;
}

export interface StartedService {
	name: string;
	child: ChildProcess;
}

/** Antwortet auf dem Port überhaupt jemand? Für Postgres, das kein HTTP spricht. */
function tcpReachable(port: number, host = '127.0.0.1', timeoutMs = 1000): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = createConnection({ host, port });
		const done = (ok: boolean) => {
			socket.destroy();
			resolve(ok);
		};
		socket.setTimeout(timeoutMs);
		socket.once('connect', () => done(true));
		socket.once('error', () => done(false));
		socket.once('timeout', () => done(false));
	});
}

/**
 * Antwortet der Dienst auf HTTP? Der Statuscode ist egal -- eine 404 belegt
 * genauso gut, dass jemand zuhört. Nur ein Verbindungsfehler zählt als "nicht
 * da".
 */
async function httpReachable(url: string, timeoutMs = 2000): Promise<boolean> {
	try {
		await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
		return true;
	} catch {
		return false;
	}
}

export function serviceSpecs(options: { apiBase: string; baseUrl: string; agentUrl: string }): ServiceSpec[] {
	return [
		{
			name: 'Postgres',
			check: () => tcpReachable(5432),
			// `up -d` ist auch dann richtig, wenn der Container nur gestoppt ist.
			command: 'docker',
			args: ['compose', 'up', '-d', 'postgres'],
			cwd: repoRoot,
			readyTimeoutMs: 60_000,
			hint: 'Läuft Docker? Sonst von Hand: docker compose up -d postgres'
		},
		{
			name: 'API-Server',
			check: () => httpReachable(`${options.apiBase}/stations`),
			command: 'npm',
			args: ['run', 'dev'],
			cwd: resolve(appsDir, 'server'),
			readyTimeoutMs: 60_000,
			hint: 'Sind die Migrationen gelaufen? apps/server: npm run migrate && npm run seed'
		},
		{
			name: 'Web-Dev-Server',
			check: () => httpReachable(options.baseUrl),
			command: 'npm',
			args: ['run', 'dev'],
			cwd: resolve(appsDir, 'web'),
			readyTimeoutMs: 60_000,
			hint: 'Port 5183 belegt? Vite weicht bewusst nicht aus (strictPort in vite.config.ts).'
		},
		{
			name: 'Druck-Agent',
			check: () => httpReachable(`${options.agentUrl}/api/status`),
			command: 'npm',
			args: ['start'],
			cwd: resolve(appsDir, 'print-agent'),
			readyTimeoutMs: 30_000,
			hint: 'Noch nicht eingerichtet? Die Oberfläche führt durch die Kopplung.'
		}
	];
}

async function waitUntilReady(spec: ServiceSpec): Promise<boolean> {
	const deadline = Date.now() + spec.readyTimeoutMs;
	while (Date.now() < deadline) {
		if (await spec.check()) return true;
		await new Promise((r) => setTimeout(r, 500));
	}
	return false;
}

/**
 * Startet alle fehlenden Dienste der Reihe nach und wartet jeweils, bis sie
 * antworten. Gibt zurück, was gestartet wurde -- nur das wird am Ende wieder
 * beendet.
 */
export async function startServices(specs: ServiceSpec[]): Promise<StartedService[]> {
	const started: StartedService[] = [];
	for (const spec of specs) {
		if (await spec.check()) {
			console.log(`  · ${spec.name} läuft bereits`);
			continue;
		}

		process.stdout.write(`  … ${spec.name} wird gestartet`);
		const isWindows = process.platform === 'win32';
		const child = isWindows
			? // Unter Windows ist `npm` eine .cmd-Datei; die lässt Node seit der
				// Absicherung von CVE-2024-27980 nur noch über eine Shell starten.
				// Der ganze Aufruf deshalb als EIN String -- eine Argumentliste
				// zusammen mit `shell: true` ist abgekündigt (DEP0190), weil die
				// Argumente dort ungeprüft aneinandergehängt werden. Hier stehen
				// ohnehin nur feste Literale aus serviceSpecs(), keine Eingaben.
				spawn([spec.command, ...spec.args].join(' '), {
					cwd: spec.cwd,
					stdio: 'ignore',
					shell: true
				})
			: // POSIX: eigene Prozessgruppe, damit beim Beenden die Kindprozesse
				// mitgehen (siehe stopChild).
				spawn(spec.command, spec.args, {
					cwd: spec.cwd,
					stdio: 'ignore',
					detached: true
				});
		child.on('error', () => {});

		if (await waitUntilReady(spec)) {
			console.log(`\r  ✓ ${spec.name} gestartet            `);
			started.push({ name: spec.name, child });
			continue;
		}

		// Nicht abbrechen: die übrigen Fenster sind auch ohne diesen Dienst
		// noch nützlich, und der Grund steht hier im Klartext.
		console.log(`\r  ✗ ${spec.name} kam nicht hoch. ${spec.hint}`);
		stopChild(child);
	}
	return started;
}

/**
 * Beendet einen gestarteten Dienst **samt Kindprozessen**.
 *
 * `child.kill()` allein reicht hier nicht: gestartet wird über `npm`, und das
 * ist nur ein Vorspann, der seinerseits `tsx`/`vite` startet. Beendet man nur
 * den Vorspann, läuft das eigentliche Programm weiter und hält den Port --
 * genau dieser Fall hat wiederholt Zeit gekostet (Port 3000 belegt, obwohl
 * "alles beendet" war).
 */
function stopChild(child: ChildProcess): void {
	if (child.pid === undefined) return;
	if (process.platform === 'win32') {
		spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on('error', () => {});
		return;
	}
	try {
		// Negative PID = ganze Prozessgruppe (dafür wurde detached gesetzt).
		process.kill(-child.pid, 'SIGTERM');
	} catch {
		child.kill();
	}
}

export function stopServices(started: StartedService[]): void {
	for (const service of started) stopChild(service.child);
}
