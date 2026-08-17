import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { defaultConfigPath } from './config.js';

/**
 * Persistentes Debug-Log für den Feldbetrieb (hands-on vorgemerkt,
 * 2026-08-17: "Server infos und auch der druck agent soll über ein logging
 * verfügen"). `log.ts` hielt bisher bewusst NUR einen In-Memory-Ringpuffer
 * (300 Einträge, für die Live-Ansicht der Oberfläche) -- nach einem
 * Neustart des Agenten (z. B. Rechner ausgeschaltet, Fest vorbei) war der
 * gesamte Verlauf weg. Dieses Modul ergänzt eine rotierende Datei, exakt
 * dasselbe Muster wie beim Server (`apps/server/src/logging/fileLog.ts`,
 * dort ausführlicher begründet) -- eigenständig statt geteilt, weil dieser
 * Monorepo bewusst keine npm-Workspaces zwischen den drei Apps hat.
 *
 * Liegt neben `config.json` (`%APPDATA%/prosit-print-agent/` unter
 * Windows) -- derselbe Ort, den ein Betreiber ohnehin schon kennt, falls
 * er je den Agenten manuell zurücksetzen musste.
 */

const LOG_DIR = process.env.PROSIT_AGENT_LOG_DIR ?? dirname(defaultConfigPath());
const LOG_FILE = join(LOG_DIR, 'agent.log');
const LOG_FILE_PREV = join(LOG_DIR, 'agent.log.1');

/** Kleiner als beim Server (5 MB): der Agent bedient wenige Drucker, entsprechend weniger Zeilen pro Betriebsstunde. */
const MAX_BYTES_PER_FILE = 2 * 1024 * 1024;

if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });

let currentSize = existsSync(LOG_FILE) ? statSync(LOG_FILE).size : 0;

function rotate(): void {
	try {
		renameSync(LOG_FILE, LOG_FILE_PREV);
	} catch {
		// agent.log existiert (noch) nicht -- nichts zu rotieren.
	}
	currentSize = 0;
}

/** Eine Zeile anhängen -- synchron, dieselbe Begründung wie beim Server: eine kurze JSON-Zeile kostet auf lokalem Storage Mikrosekunden. */
export function appendLogLine(line: string): void {
	if (process.env.VITEST && !process.env.PROSIT_AGENT_LOG_DIR) return;
	try {
		const withNewline = line.endsWith('\n') ? line : `${line}\n`;
		appendFileSync(LOG_FILE, withNewline);
		currentSize += Buffer.byteLength(withNewline);
		if (currentSize > MAX_BYTES_PER_FILE) rotate();
	} catch {
		// Logging darf den eigentlichen Betrieb nie stören.
	}
}

/** Beide Generationen zusammen, ältere zuerst -- für den Download-Knopf in der Oberfläche. */
export function readCombinedAgentLog(): string {
	const parts: string[] = [];
	if (existsSync(LOG_FILE_PREV)) parts.push(readFileSync(LOG_FILE_PREV, 'utf8'));
	if (existsSync(LOG_FILE)) parts.push(readFileSync(LOG_FILE, 'utf8'));
	return parts.join('');
}
