import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Gemeinsamer Kern für rotierende Logdateien im Feldbetrieb -- ursprünglich
 * nur für das Server-Debug-Log gebaut (fileLog.ts, hands-on vorgemerkt
 * 2026-08-17), 2026-08-18 herausgezogen, weil das Transaktions-Log
 * (actionLog.ts) exakt dieselbe Rotation braucht. Anders als beim
 * Print-Agent (siehe apps/print-agent/src/fileLog.ts) KEIN bewusstes
 * Duplikat -- dort fehlen npm-Workspaces zwischen den Apps, hier sind
 * beide Module im selben Package, Teilen ist der einfachere Weg.
 *
 * Größenbasierte Rotation über genau ZWEI Generationen (`<name>` +
 * `<name>.1`), keine zeitbasierte (ein Fest hat über Stunden ungleich viel
 * Betrieb). Synchrones `appendFileSync` statt Puffer/Batch -- eine einzelne
 * kurze Zeile anzuhängen ist Mikrosekunden, unter Vitest standardmäßig
 * still (reines Testrauschen soll das Feld-Logfile nicht zumüllen).
 */

const here = dirname(fileURLToPath(import.meta.url));

export interface RotatingFileLog {
	/** Hängt eine Zeile an -- unter Vitest ohne `PROSIT_LOG_DIR`-Override ein No-Op. */
	append(line: string): void;
	/** Beide Generationen zusammen, ältere zuerst. */
	readCombined(): string;
}

/**
 * `LOG_DIR` bewusst ERST HIER (Funktionsaufruf), nicht als Modul-Top-Level-
 * Konstante: `rotatingFile.ts` selbst wird von `fileLog.ts`/`actionLog.ts`
 * ganz normal (ohne Cache-Buster) importiert, deren Tests laden aber JEWEILS
 * SICH SELBST mit `?t=...` frisch -- ein Modul-Top-Level-`LOG_DIR` in DIESER
 * Datei würde beim ersten Test einfrieren (Node cached dieses Modul, auch
 * wenn `fileLog.js` bei jedem Test neu geladen wird) und `PROSIT_LOG_DIR`
 * aus späteren Tests ignorieren. Als Funktionsaufruf liest jeder frische
 * `createRotatingFileLog(...)`-Aufruf (der bei jedem `fileLog.js`-Reimport
 * erneut auf Modul-Ebene läuft) die Umgebungsvariable neu.
 */
export function createRotatingFileLog(fileName: string, maxBytesPerFile: number): RotatingFileLog {
	// src/logging -> apps/server/logs (Geschwisterordner von src/, db/) --
	// überschreibbar (PROSIT_LOG_DIR), damit Tests gegen ein eigenes,
	// isoliertes Verzeichnis statt der echten Dev-Logs schreiben können.
	const LOG_DIR = process.env.PROSIT_LOG_DIR ?? join(here, '..', '..', 'logs');
	const logFile = join(LOG_DIR, fileName);
	const logFilePrev = join(LOG_DIR, `${fileName}.1`);

	if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });
	let currentSize = existsSync(logFile) ? statSync(logFile).size : 0;

	function rotate(): void {
		try {
			// `renameSync` überschreibt ein vorhandenes Ziel (Node kümmert sich
			// darum, auch unter Windows) -- kein vorheriges Löschen nötig.
			renameSync(logFile, logFilePrev);
		} catch {
			// Datei existiert (noch) nicht oder ist gerade gesperrt -- dann gibt
			// es nichts zu rotieren, kein Grund, den Betrieb zu stören.
		}
		currentSize = 0;
	}

	return {
		append(line: string) {
			if (process.env.VITEST && !process.env.PROSIT_LOG_DIR) return;
			try {
				appendFileSync(logFile, line);
				currentSize += Buffer.byteLength(line);
				if (currentSize > maxBytesPerFile) rotate();
			} catch {
				// Logging darf den eigentlichen Betrieb nie stören.
			}
		},
		readCombined(): string {
			const parts: string[] = [];
			if (existsSync(logFilePrev)) parts.push(readFileSync(logFilePrev, 'utf8'));
			if (existsSync(logFile)) parts.push(readFileSync(logFile, 'utf8'));
			return parts.join('');
		}
	};
}
