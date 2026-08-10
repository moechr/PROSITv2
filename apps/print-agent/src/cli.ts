import { createInterface } from 'node:readline/promises';
import { hostname } from 'node:os';
import { defaultConfigPath, loadConfig, saveConfig, type AgentConfig, type PrinterMapping } from './config.js';
import { listPrinters } from './printers.js';
import { ackJob, fetchJobs, listRemotePrinters, pair } from './server.js';
import { runPrinterLoop, writeToTarget, type Deps } from './runner.js';

/**
 * PROSIT Druck-Agent (Ebene 8, Stufe 2).
 *
 *   npm run setup     -- einmalige Einrichtung (Kopplungscode + Druckerauswahl)
 *   npm start         -- läuft und druckt
 *   npm run printers  -- zeigt nur, welche Drucker hier gefunden werden
 */

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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

async function cmdRun(): Promise<void> {
	const config = await loadConfig();
	if (!config) {
		console.error(`Keine Konfiguration gefunden (${defaultConfigPath()}). Zuerst "npm run setup" ausführen.`);
		process.exitCode = 1;
		return;
	}

	const controller = new AbortController();
	const stop = () => controller.abort();
	process.on('SIGINT', stop);
	process.on('SIGTERM', stop);

	console.log(`PROSIT Druck-Agent läuft — Server ${config.serverUrl}`);
	for (const m of config.printers) console.log(`  ${m.printInstanceName}  ->  ${m.target}`);
	console.log('Beenden mit Strg+C.\n');

	const deps: Deps = {
		fetchJobs: (id, waitMs) => fetchJobs(config.serverUrl, config.token, id, waitMs),
		ackJob: (jobId) => ackJob(config.serverUrl, config.token, jobId),
		output: writeToTarget,
		log: (message) => console.log(`${new Date().toLocaleTimeString('de-DE')} ${message}`),
		sleep
	};

	// Eine Schleife je Drucker, parallel: ein hängender oder ausgeschalteter
	// Drucker darf die anderen nicht aufhalten.
	await Promise.all(config.printers.map((m) => runPrinterLoop(m, deps, controller.signal)));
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
