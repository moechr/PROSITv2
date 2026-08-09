import { createWriteStream, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Persistentes, strukturiertes Ereignisprotokoll für einen Stresstest-Lauf
 * (hands-on gemeldet, 2026-08-09: "ist es dann auch möglich die fehler von
 * den tests zu analysieren? gibt es da analysemöglichkeiten für dich?").
 *
 * Vorher gab es nur `stats.ts`s In-Memory-`lastError`/`lastChaosEvent` --
 * sichtbar auf der Steuerseite, aber weg, sobald das nächste Ereignis
 * darüberschreibt, und komplett weg nach Prozessende. Für eine echte
 * Nachbetrachtung ("was ist während des Laufs alles schiefgegangen")
 * schreibt jeder Lauf jetzt zusätzlich eine JSONL-Datei (ein JSON-Objekt pro
 * Zeile, damit sie sich auch während eines laufenden Tests problemlos
 * anhängen/streamen lässt) -- durchsuchbar mit den üblichen Werkzeugen
 * (Grep/Read) oder über `npm run stress:analyze` (siehe analyze.ts) für eine
 * aggregierte Übersicht.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const LOG_DIR = path.join(__dirname, 'logs');
mkdirSync(LOG_DIR, { recursive: true });

const startStamp = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
export const logFilePath = path.join(LOG_DIR, `stress-${startStamp}.jsonl`);

const stream = createWriteStream(logFilePath, { flags: 'a' });

export interface LogEntry {
	ts: string;
	actorId?: number;
	role?: string;
	type: string;
	[key: string]: unknown;
}

export function logEvent(entry: Omit<LogEntry, 'ts'>): void {
	stream.write(JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
}

export function closeLog(): Promise<void> {
	return new Promise((resolve) => stream.end(() => resolve()));
}
