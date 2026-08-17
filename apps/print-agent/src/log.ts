import { appendLogLine } from './fileLog.js';

/**
 * Ringpuffer für das Protokoll, das die Oberfläche anzeigt (Vorbild:
 * OrderSprinters Printserver-Fenster mit Log-Panel). Bewusst nur im
 * Arbeitsspeicher und gedeckelt -- der Agent läuft über ein ganzes Fest
 * durch, ein unbegrenzt wachsendes Protokoll wäre ein Speicherleck mit
 * Ansage.
 *
 * Zusätzlich persistiert jeder Eintrag in eine rotierende Datei
 * (`fileLog.ts`, hands-on vorgemerkt 2026-08-17) -- der Ringpuffer hier
 * bleibt für die Live-Ansicht, die Datei überlebt einen Neustart.
 */

export type LogLevel = 'info' | 'print' | 'error';

export interface LogEntry {
	id: number;
	at: number;
	level: LogLevel;
	printer: string | null;
	message: string;
	/** Voller Bon-Klartext bei Druckeintraegen -- in der Oberflaeche aufklappbar. */
	detail?: string;
}

const MAX_ENTRIES = 300;

let nextId = 1;
const entries: LogEntry[] = [];
const listeners = new Set<(entry: LogEntry) => void>();

export function addLogEntry(level: LogLevel, message: string, printer: string | null = null, detail?: string): LogEntry {
	const entry: LogEntry = { id: nextId++, at: Date.now(), level, printer, message, detail };
	entries.push(entry);
	if (entries.length > MAX_ENTRIES) entries.shift();
	for (const listener of listeners) listener(entry);
	// Ohne `detail` (voller Bon-Klartext bei Druckeinträgen) -- das würde die
	// Logdatei unnötig aufblähen, für die Fehlersuche zählt der Kurztext.
	appendLogLine(JSON.stringify({ t: new Date(entry.at).toISOString(), level, printer, message }));
	return entry;
}

export function recentEntries(): LogEntry[] {
	return [...entries];
}

/** Gibt eine Abmeldefunktion zurück -- die Oberfläche meldet sich beim Schließen der Verbindung ab. */
export function subscribeToLog(listener: (entry: LogEntry) => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Laufende Zähler für die Statusanzeige -- "läuft alles" auf einen Blick. */
export interface Counters {
	printed: number;
	failed: number;
	polls: number;
	startedAt: number;
}

export const counters: Counters = { printed: 0, failed: 0, polls: 0, startedAt: Date.now() };
