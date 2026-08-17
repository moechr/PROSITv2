import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Persistentes Debug-Log für den Feldbetrieb (hands-on vorgemerkt,
 * 2026-08-17: "es soll die option geben, ein logfile exportieren zu können
 * -- für debugzwecke, wenn das system im feld ist ... intelligent angelegt
 * ... über die verwaltung heruntergeladen werden ... keine cpu fressen").
 *
 * Auf einem Fest gibt es kein Terminal, in das man schauen könnte, wenn
 * etwas schiefläuft -- der Server-Log lief bisher nur nach stdout (Pino,
 * `logger: true` in app.ts) und war danach weg. Dieses Modul hängt sich als
 * ZWEITER Pino-Stream neben stdout (siehe app.ts, `pino.multistream`) --
 * jede Stelle, die schon `request.log.info/warn/error(...)` aufruft, landet
 * automatisch mit im Logfile, ohne dass Aufrufstellen im ganzen Projekt
 * angefasst werden müssten.
 *
 * "Intelligent angelegt" heißt hier: größenbasierte Rotation über genau
 * ZWEI Generationen (`server.log` + `server.log.1`), keine zeitbasierte
 * (ein Fest kann über Stunden ungleich viel Betrieb haben -- eine feste
 * "pro Tag"-Grenze wäre an einem ruhigen Tag Verschwendung, an einem vollen
 * zu knapp). Obergrenze insgesamt also `2 * MAX_BYTES_PER_FILE`,
 * vorhersehbar unabhängig von der Laufzeit.
 *
 * "Keine CPU fressen": synchrones `appendFileSync` statt eines eigenen
 * Puffer-/Batch-Mechanismus -- eine einzelne kurze JSON-Zeile anzuhängen
 * ist auf lokalem Storage eine Sache von Mikrosekunden, ein zusätzlicher
 * asynchroner Warteschlangen-Bau wäre hier mehr Overhead als er einspart.
 * Die Rotation selbst (ein `renameSync`) passiert nur alle ~5 MB, nicht pro
 * Zeile.
 */

const here = dirname(fileURLToPath(import.meta.url));
// src/logging -> apps/server/logs (Geschwisterordner von src/, db/) --
// überschreibbar (PROSIT_LOG_DIR), damit fileLog.test.ts gegen ein
// eigenes, isoliertes Verzeichnis statt der echten Dev-Logs testen kann.
const LOG_DIR = process.env.PROSIT_LOG_DIR ?? join(here, '..', '..', 'logs');
const LOG_FILE = join(LOG_DIR, 'server.log');
const LOG_FILE_PREV = join(LOG_DIR, 'server.log.1');

/** Je Generation -- zwei Generationen macht das insgesamt ~10 MB Obergrenze. */
const MAX_BYTES_PER_FILE = 5 * 1024 * 1024;

if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });

let currentSize = existsSync(LOG_FILE) ? statSync(LOG_FILE).size : 0;

function rotate(): void {
	try {
		// `renameSync` überschreibt ein vorhandenes Ziel (Node kümmert sich
		// darum, auch unter Windows) -- kein vorheriges Löschen nötig.
		renameSync(LOG_FILE, LOG_FILE_PREV);
	} catch {
		// server.log existiert (noch) nicht oder ist gerade gesperrt -- dann
		// gibt es nichts zu rotieren, kein Grund, den Betrieb zu stören.
	}
	currentSize = 0;
}

/**
 * Duck-typed Pino-Stream (`write(chunk): boolean` reicht für
 * `pino.multistream`) -- kein eigenes Writable nötig, Pino ruft synchron
 * genug auf, dass ein einfacher Rückgabewert `true` reicht.
 *
 * Unter Vitest (`buildApp()` wird pro Testdatei/-suite viele Male
 * aufgerufen) bewusst still: reines Testrauschen soll das Feld-Logfile
 * nicht zumüllen und keine unnötigen Rotationen auslösen. Vitest setzt
 * `process.env.VITEST` immer selbst, kein eigenes Flag nötig. Ausnahme:
 * fileLog.test.ts setzt zusätzlich `PROSIT_LOG_DIR` auf ein eigenes,
 * isoliertes Verzeichnis -- dort SOLL tatsächlich geschrieben werden.
 */
export const fileLogStream = {
	write(chunk: string): boolean {
		if (process.env.VITEST && !process.env.PROSIT_LOG_DIR) return true;
		try {
			appendFileSync(LOG_FILE, chunk);
			currentSize += Buffer.byteLength(chunk);
			if (currentSize > MAX_BYTES_PER_FILE) rotate();
		} catch {
			// Logging darf den eigentlichen Betrieb nie stören.
		}
		return true;
	}
};

/**
 * Beide Generationen zusammen, ältere zuerst -- für den Download in der
 * Verwaltung (siehe routes/backup.ts). Deckt damit bis zu ~10 MB /
 * typischerweise mehrere Betriebsstunden ab, nicht nur den aktuellen
 * Ausschnitt seit der letzten Rotation.
 */
export function readCombinedServerLog(): string {
	const parts: string[] = [];
	if (existsSync(LOG_FILE_PREV)) parts.push(readFileSync(LOG_FILE_PREV, 'utf8'));
	if (existsSync(LOG_FILE)) parts.push(readFileSync(LOG_FILE, 'utf8'));
	return parts.join('');
}
