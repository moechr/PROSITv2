import { createRotatingFileLog } from './rotatingFile.js';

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
 * Deckt System-/Fehlerdiagnose ab (Anfragen, Ausnahmen, HTTP-Status) -- WAS
 * die Bedienung/Stationen tatsächlich getan haben (bestellt, storniert,
 * bezahlt, fertig gemeldet) steht bewusst NICHT hier drin, das wäre in der
 * HTTP-Zeilenflut kaum wiederzufinden. Dafür seit 2026-08-18 `actionLog.ts`
 * als eigenes, viel kompakteres Transaktionsprotokoll (hands-on
 * nachgefragt: "sollten da nicht eher die transaktionen der kellner und
 * stationen geloggt werden? wäre das im debug fall nicht interessanter?").
 * Beide ergänzen sich: "ist das SYSTEM okay" hier, "was ist PASSIERT" dort.
 *
 * Rotation/Größenbegrenzung/Testverhalten: siehe rotatingFile.ts.
 */

const serverLog = createRotatingFileLog('server.log', 5 * 1024 * 1024);

/**
 * Duck-typed Pino-Stream (`write(chunk): boolean` reicht für
 * `pino.multistream`) -- kein eigenes Writable nötig, Pino ruft synchron
 * genug auf, dass ein einfacher Rückgabewert `true` reicht.
 */
export const fileLogStream = {
	write(chunk: string): boolean {
		serverLog.append(chunk);
		return true;
	}
};

/** Beide Generationen zusammen, ältere zuerst -- für den Download in der Verwaltung (siehe routes/backup.ts). */
export function readCombinedServerLog(): string {
	return serverLog.readCombined();
}
