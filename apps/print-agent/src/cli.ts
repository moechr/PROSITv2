import { createInterface } from 'node:readline/promises';
import { hostname } from 'node:os';
import { defaultConfigPath, loadConfig, saveConfig, type AgentConfig, type PrinterMapping } from './config.js';
import { listPrinters, listPrintersDetailed, printRaw } from './printers.js';
import { alsMeldung, runGeraeteMeldung } from './erkennen.js';
import { ackJob, fetchAgentConfig, fetchJobs, listRemotePrinters, pair, reportLocalPrinters, reportPrinterState, reportQueues } from './server.js';
import { runPrinterLoop, writeToTarget, type Deps } from './runner.js';
import { addLogEntry, counters } from './log.js';
import { recordFailure, recordSuccess, healthSnapshot } from './health.js';
import { assertNotSimulatedOffline, simulationSignal } from './simulate.js';
import { leereWarteschlange, queueStatus } from './printers.js';
import { watchQueues } from './queueWatch.js';
import { startUi } from './ui.js';

/**
 * PROSIT Druck-Agent (Ebene 8, Stufe 2).
 *
 *   npm run setup     -- einmalige Einrichtung (Kopplungscode + Druckerauswahl)
 *   npm start         -- läuft und druckt
 *   npm run printers  -- zeigt nur, welche Drucker hier gefunden werden
 */

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Takt der Warteschlangen-Ueberwachung. Kein Eilfall -- es geht um Zustaende, die Minuten anhalten. */
const QUEUE_WATCH_MS = 20_000;

async function cmdPrinters(): Promise<void> {
	const printers = await listPrinters();
	if (printers.length === 0) {
		console.log('Keine Drucker gefunden. Ist der Bondrucker im Betriebssystem eingerichtet?');
		return;
	}
	console.log(`Gefundene Drucker (${process.platform === 'win32' ? 'Windows' : 'Linux'}):`);
	for (const p of printers) console.log(`  - ${p.name}${p.detail ? `   [${p.detail}]` : ''}`);
}

async function cmdSetup(): Promise<void> {
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	try {
		console.log('PROSIT Druck-Agent — Einrichtung\n');

		const existing = await loadConfig();
		if (existing) {
			const again = await rl.question(`Es gibt schon eine Konfiguration (${defaultConfigPath()}). Neu einrichten? [j/N] `);
			if (!/^j/i.test(again.trim())) return;
		}

		const serverUrl = (await rl.question('Adresse des PROSIT-Servers [http://localhost:3000]: ')).trim() || 'http://localhost:3000';
		const normalizedUrl = serverUrl.replace(/\/+$/, '');

		// Erst die Drucker beider Seiten holen -- scheitert das, ist die Adresse
		// falsch, und das soll VOR der Codeeingabe auffallen (ein Code ist nur
		// 15 Minuten gültig und einmal verwendbar).
		console.log('\nVerbinde…');
		const remote = await listRemotePrinters(normalizedUrl);
		const agentPrinters = remote.filter((p) => p.transport === 'agent');
		if (agentPrinters.length === 0) {
			console.log('\nAm Server ist noch kein Drucker auf "Lokaler Druck-Agent" gestellt.');
			console.log('In der Verwaltung unter "Drucker" die Anbindung entsprechend setzen und dann hier neu starten.');
			return;
		}

		const local = await listPrinters();
		if (local.length === 0) {
			console.log('\nAuf diesem Rechner ist kein Drucker eingerichtet — bitte zuerst im Betriebssystem einrichten.');
			return;
		}

		console.log('\nKopplungscode aus der Verwaltung (Drucker → "Agent koppeln").');
		const code = (await rl.question('Code: ')).trim();
		const name = (await rl.question(`Name für diesen Agenten [${hostname()}]: `)).trim() || hostname();

		const { agentId, token } = await pair(normalizedUrl, code, name);
		console.log(`\nGekoppelt als "${name}".`);

		console.log('\nLokal gefundene Drucker:');
		local.forEach((p, i) => console.log(`  ${i + 1}) ${p.name}${p.detail ? `   [${p.detail}]` : ''}`));
		console.log('  0) diesen Server-Drucker überspringen');
		console.log('  d) in eine Datei schreiben statt drucken (zum Ausprobieren)');

		// Ein Agent darf mehrere Drucker bedienen -- deshalb für JEDEN
		// Server-Drucker fragen, nicht nur einmal.
		const mappings: PrinterMapping[] = [];
		for (const printer of agentPrinters) {
			const answer = (await rl.question(`\nWelcher lokale Drucker ist "${printer.name}"? [1-${local.length}/0/d] `)).trim();
			if (answer === '0' || answer === '') continue;
			if (/^d$/i.test(answer)) {
				const path = (await rl.question('  Dateipfad: ')).trim();
				if (path) mappings.push({ printInstanceId: printer.id, printInstanceName: printer.name, target: `file:${path}` });
				continue;
			}
			const index = Number(answer);
			if (!Number.isInteger(index) || index < 1 || index > local.length) {
				console.log('  Ungültige Eingabe — übersprungen.');
				continue;
			}
			mappings.push({ printInstanceId: printer.id, printInstanceName: printer.name, target: `os:${local[index - 1].name}` });
		}

		if (mappings.length === 0) {
			console.log('\nKein Drucker zugeordnet — es gibt nichts zu tun. Einrichtung nicht gespeichert.');
			return;
		}

		const config: AgentConfig = { serverUrl: normalizedUrl, token, agentId, printers: mappings };
		await saveConfig(config);
		console.log(`\nGespeichert unter ${defaultConfigPath()}:`);
		for (const m of mappings) console.log(`  ${m.printInstanceName}  ->  ${m.target}`);
		console.log('\nStarten mit:  npm start');
	} finally {
		rl.close();
	}
}

/**
 * Baut die Abhängigkeiten der Druckschleifen und protokolliert dabei alles,
 * was über die Leitung geht -- die Oberfläche zeigt genau diesen Strom an.
 */
function buildDeps(config: AgentConfig): Deps {
	return {
		fetchJobs: async (id, waitMs) => {
			counters.polls++;
			const printer = config.printers.find((p) => p.printInstanceId === id);
			try {
				// Simulationsschalter aus der Oberfläche -- verhält sich wie ein
				// echter Netzfehler, damit Alarm und Wiederholung prüfbar sind.
				assertNotSimulatedOffline();
				// Signal mitgeben: wird der Abriss WÄHREND des Long-Polls
				// eingeschaltet, bricht die Anfrage sofort ab, statt noch bis zu
				// 25 Sekunden weiterzulaufen und Aufträge auszuliefern.
				const jobs = await fetchJobs(config.serverUrl, config.token, id, waitMs, simulationSignal());
				// Jeder geglückte Abruf ist zugleich der Nachweis, dass die
				// Verbindung steht -- ein eigener Gesundheits-Ping wäre
				// zusätzlicher Verkehr für eine Information, die hier ohnehin
				// anfällt.
				const before = healthSnapshot().state;
				recordSuccess();
				if (before !== 'ok') addLogEntry('info', 'Verbindung zum Server wieder da', printer?.printInstanceName ?? null);
				if (jobs.length > 0) addLogEntry('info', `${jobs.length} Job(s) abgeholt`, printer?.printInstanceName ?? null);
				return jobs;
			} catch (err) {
				recordFailure((err as Error).message);
				throw err;
			}
		},
		ackJob: (jobId) => ackJob(config.serverUrl, config.token, jobId),
		output: writeToTarget,
		// Der Weg, auf dem ein toter Drucker überhaupt aus diesem Rechner
		// herauskommt -- daran hängen am Server der Alarm an der Ausgabestelle
		// und der Nachdruck (siehe runner.ts/printerHealth.ts).
		reportPrinter: (printInstanceId, state, detail) =>
			reportPrinterState(config.serverUrl, config.token, printInstanceId, state, detail),
		log: (message, detail) => {
			// Die Schleife meldet Erfolg und Fehlschlag über dieselbe Funktion --
			// hier auseinandersortiert, damit die Oberfläche beides unterscheiden
			// und mitzählen kann.
			const printed = /gedruckt/i.test(message);
			const printFailed = /fehlgeschlagen/i.test(message);
			// "neuer Versuch in Ns" kommt aus dem catch der Schleife -- das sind
			// die Verbindungsabbrueche. Frueher liefen die als graues INFO mit
			// und gingen im Protokoll unter, obwohl sie genau das sind, was
			// auffallen soll.
			const connectionProblem = /neuer Versuch in/i.test(message);
			if (printFailed) counters.failed++;
			else if (printed) counters.printed++;
			const match = /^\[([^\]]+)\]\s*(.*)$/.exec(message);
			const level = printFailed || connectionProblem ? 'error' : printed ? 'print' : 'info';
			addLogEntry(level, match ? match[2] : message, match ? match[1] : null, detail);
			console.log(`${new Date().toLocaleTimeString('de-DE')} ${message}`);
		},
		sleep
	};
}

async function cmdRun(): Promise<void> {
	const controller = new AbortController();
	const stop = () => controller.abort();
	process.on('SIGINT', stop);
	process.on('SIGTERM', stop);

	/**
	 * Beim Start die Druckerzuordnung mit dem Server abgleichen (Ebene 11,
	 * Auto-Provisionierung) und die lokalen Warteschlangen melden.
	 *
	 * Reihenfolge und Fehlerverhalten sind hier das Eigentliche:
	 * - **Zuerst lokal laden.** Der Agent muss auch anlaufen, wenn der Server
	 *   gerade nicht da ist -- sonst wäre ausgerechnet ein Serverneustart der
	 *   Moment, in dem die Drucker stumm bleiben.
	 * - **Der Server gewinnt, aber nur wenn er etwas zu sagen hat.** Meldet er
	 *   `hatProfil: false` (etwa bei einem von Hand gekoppelten Agenten),
	 *   bleibt die lokale Zuordnung stehen. Ein bestehender Aufbau soll sich
	 *   durch dieses Feature nicht selbst die Drucker wegnehmen.
	 * - **Der abgeglichene Stand wird lokal gespeichert.** Damit ist er beim
	 *   nächsten Start auch ohne Netz da.
	 */
	async function abgeglicheneKonfiguration(): Promise<AgentConfig | null> {
		const lokal = await loadConfig();
		if (!lokal) return null;

		try {
			const fern = await fetchAgentConfig(lokal.serverUrl, lokal.token);
			if (fern.hatProfil) {
				const aktualisiert: AgentConfig = { ...lokal, printers: fern.printers };
				await saveConfig(aktualisiert);
				addLogEntry('info', `Druckerzuordnung vom Server übernommen (${fern.printers.length}).`);
				await meldeLokaleDrucker(aktualisiert);
				return aktualisiert;
			}
		} catch (err) {
			// Kein Grund aufzuhören: Mit dem letzten bekannten Stand
			// weiterzumachen ist genau richtig, wenn der Server kurz weg ist.
			addLogEntry('info', `Server nicht erreichbar für den Abgleich (${(err as Error).message}) — nutze den letzten Stand.`);
		}
		await meldeLokaleDrucker(lokal);
		return lokal;
	}

	/** Selbstauskunft für die Verwaltung -- scheitert still, sie ist kein Betriebsmittel. */
	async function meldeLokaleDrucker(config: AgentConfig): Promise<void> {
		try {
			await reportLocalPrinters(config.serverUrl, config.token, alsMeldung(await listPrintersDetailed()));
		} catch {
			// Ohne diese Meldung fehlt in der Verwaltung nur eine Auswahlhilfe.
		}
	}

	// Läuft je Drucker eine eigene Schleife -- ein hängender oder
	// ausgeschalteter Drucker darf die anderen nicht aufhalten.
	// Eigener Controller je Konfiguration: wird in der Oberfläche umkonfiguriert
	// (Drucker geändert), müssen die ALTEN Schleifen enden, bevor die neuen
	// anlaufen -- sonst druckten beide parallel, die alte auf das alte Ziel.
	let generation: AbortController | null = null;
	const running: Promise<void>[] = [];

	const startLoops = (config: AgentConfig) => {
		generation?.abort();
		const gen = new AbortController();
		generation = gen;
		// Das globale Beenden (Strg+C) muss auch die aktuelle Generation stoppen.
		controller.signal.addEventListener('abort', () => gen.abort(), { once: true });

		const deps = buildDeps(config);
		addLogEntry('info', `Agent gestartet — Server ${config.serverUrl}`);
		for (const m of config.printers) addLogEntry('info', `${m.printInstanceName} → ${m.target}`);
		for (const m of config.printers) running.push(runPrinterLoop(m, deps, gen.signal));

		// Warteschlangen laufend melden (auch neu eingesteckte USB-Drucker, ohne
		// Neustart) und „Erkennen“ aus der Verwaltung ausführen, siehe erkennen.ts.
		running.push(
			runGeraeteMeldung(
				{
					listPrinters: listPrintersDetailed,
					report: (drucker, erkannt) => reportLocalPrinters(config.serverUrl, config.token, drucker, erkannt, gen.signal),
					printRaw,
					offeneAuftraege: async (queue) => (await queueStatus()).find((q) => q.name === queue)?.jobs ?? null,
					hostname: hostname(),
					log: (level, message, printer) => addLogEntry(level, message, printer),
					sleep
				},
				gen.signal
			)
		);

		// Zusaetzlich die Warteschlange des Betriebssystems im Blick behalten:
		// ein angenommener Auftrag heisst noch nicht, dass Papier herauskam.
		running.push(
			watchQueues(
				() => config.printers,
				{
					fetch: queueStatus,
					log: (message, printer) => {
						addLogEntry('error', message, printer);
						console.log(`${new Date().toLocaleTimeString('de-DE')} [${printer}] ${message}`);
					},
					report: (printInstanceId, state, detail) =>
						reportPrinterState(config.serverUrl, config.token, printInstanceId, state, detail),
					reportQueues: (queues) => reportQueues(config.serverUrl, config.token, queues),
					leeren: leereWarteschlange
				},
				gen.signal,
				QUEUE_WATCH_MS,
				sleep
			)
		);
	};

	const ui = await startUi({ onConfigured: (config) => startLoops(config) });
	console.log(`Oberfläche: ${ui.url}`);

	const config = await abgeglicheneKonfiguration();
	if (config) {
		console.log(`PROSIT Druck-Agent läuft — Server ${config.serverUrl}`);
		for (const m of config.printers) console.log(`  ${m.printInstanceName}  ->  ${m.target}`);
		startLoops(config);
	} else {
		// Früher brach der Agent hier ab. Mit der Oberfläche ist das unnötig:
		// die Einrichtung findet dort statt, danach laufen die Schleifen an,
		// ohne den Agenten neu starten zu müssen.
		console.log(`Noch nicht eingerichtet — Einrichtung im Browser unter ${ui.url}`);
		addLogEntry('info', 'Noch nicht eingerichtet — bitte oben einrichten.');
	}
	console.log('Beenden mit Strg+C.\n');

	await new Promise<void>((resolve) => controller.signal.addEventListener('abort', () => resolve()));
	await Promise.allSettled(running);
	await ui.close();
	console.log('Beendet.');
}

const command = process.argv[2] ?? 'run';
const commands: Record<string, () => Promise<void>> = { setup: cmdSetup, run: cmdRun, printers: cmdPrinters };

const handler = commands[command];
if (!handler) {
	console.error(`Unbekannter Befehl "${command}". Erwartet: setup | run | printers`);
	process.exitCode = 1;
} else {
	handler().catch((err) => {
		console.error(`Fehler: ${(err as Error).message}`);
		process.exitCode = 1;
	});
}
