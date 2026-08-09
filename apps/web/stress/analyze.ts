import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { LOG_DIR } from './logger.js';

/**
 * Aggregierte Auswertung eines Stresstest-Protokolls (`npm run stress:analyze
 * [Dateiname]`, ohne Argument der zuletzt geschriebene Lauf) -- hands-on
 * gemeldet, 2026-08-09: "ist es dann auch möglich die fehler von den tests
 * zu analysieren? gibt es da analysemöglichkeiten für dich?". Gruppiert
 * gleichartige Ereignisse (statt tausender Einzelzeilen) und ordnet grob
 * ein, was vermutlich absichtliches Chaos war und was ein echter,
 * unerwarteter Fund ist -- die Rohdatei bleibt daneben für eine gezielte
 * Nachfrage jederzeit per Grep/Read einsehbar.
 */

interface LogEntry {
	ts: string;
	actorId?: number;
	role?: string;
	type: string;
	[key: string]: unknown;
}

function pickLogFile(): string {
	const arg = process.argv[2];
	if (arg) return path.isAbsolute(arg) ? arg : path.join(process.cwd(), arg);
	const files = readdirSync(LOG_DIR)
		.filter((f) => f.endsWith('.jsonl'))
		.sort();
	if (files.length === 0) throw new Error(`Kein Protokoll gefunden in ${LOG_DIR} -- erst einen Lauf starten (npm run stress).`);
	return path.join(LOG_DIR, files[files.length - 1]);
}

function countBy(entries: LogEntry[], keyFn: (e: LogEntry) => string): [string, number][] {
	const m = new Map<string, number>();
	for (const e of entries) {
		const k = keyFn(e);
		m.set(k, (m.get(k) ?? 0) + 1);
	}
	return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function printGroup(title: string, entries: LogEntry[], keyFn: (e: LogEntry) => string, limit = 20) {
	if (entries.length === 0) return;
	console.log(`\n${title} -- ${entries.length}:`);
	for (const [msg, n] of countBy(entries, keyFn).slice(0, limit)) {
		console.log(`  [${String(n).padStart(3)}x] ${msg}`);
	}
}

function pathOf(url: string): string {
	try {
		return new URL(url).pathname;
	} catch {
		return url;
	}
}

const file = pickLogFile();
const entries: LogEntry[] = readFileSync(file, 'utf-8')
	.split('\n')
	.filter(Boolean)
	.map((l) => JSON.parse(l));

console.log(`Protokoll: ${file}`);
console.log(`Zeitraum: ${entries[0]?.ts ?? '?'} bis ${entries[entries.length - 1]?.ts ?? '?'}`);
console.log(`Ereignisse gesamt: ${entries.length}`);

console.log('\nNach Typ:');
for (const [type, n] of countBy(entries, (e) => e.type)) console.log(`  ${type.padEnd(14)} ${n}`);

printGroup(
	'⚠ Unbehandelte Browserfehler (pageerror) -- ECHTE App-Bugs, kein Chaos-Nebeneffekt',
	entries.filter((e) => e.type === 'pageerror'),
	(e) => String(e.message)
);

printGroup(
	'Console-Fehler/-Warnungen',
	entries.filter((e) => e.type === 'console'),
	(e) => `[${e.level}] ${e.text}`
);

printGroup(
	'HTTP 5xx-Antworten (kann absichtlich injizierte Chaos-500er enthalten -- mit "chaos"-Einträgen zeitlich abgleichen)',
	entries.filter((e) => e.type === 'server_error'),
	(e) => `${e.status} ${e.method} ${pathOf(String(e.url))}`
);

printGroup(
	'HTTP 4xx-Antworten (meist erwartet -- z. B. 409 = Ausverkauft-Konflikt beim Bestellen -- aber mit URL nachschaubar statt nur als Zahl)',
	entries.filter((e) => e.type === 'client_error'),
	(e) => `${e.status} ${e.method} ${pathOf(String(e.url))}`
);

printGroup(
	'Fehlgeschlagene Requests (bei aktivem Verbindungsabbruch-Chaos erwartet)',
	entries.filter((e) => e.type === 'requestfailed'),
	(e) => `${e.failure ?? 'unbekannt'} -- ${pathOf(String(e.url))}`
);

printGroup(
	'Actor-Fehler (Playwright-Aktionsschleife, z. B. Timeout beim Klicken)',
	entries.filter((e) => e.type === 'actor_error'),
	(e) => String(e.message).split('\n')[0]
);

printGroup(
	'Ausgelöste Ausfallszenarien',
	entries.filter((e) => e.type === 'chaos'),
	// Sekunden-Angabe rausnormalisiert, damit z. B. alle "Verbindung getrennt
	// (Ns)" in einer Gruppe landen statt in einer pro zufälliger Dauer.
	(e) => String(e.event).replace(/\(\d+s\)/, '(Ns)')
);

if (entries.length === 0) {
	console.log('\n(Protokoll ist leer -- Lauf wurde beendet, bevor etwas passiert ist.)');
}
