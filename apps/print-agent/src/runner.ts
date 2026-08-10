import { mkdir, appendFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { PrinterMapping } from './config.js';
import { printRaw } from './printers.js';
import type { QueuedJob } from './server.js';

/**
 * Die eigentliche Arbeitsschleife je Drucker: Jobs holen -> ausgeben ->
 * bestätigen. Bewusst mit hineingereichten Abhängigkeiten (`Deps`) statt
 * direkter Imports, damit sie sich gegen einen erfundenen Server und ein
 * erfundenes Ausgabeziel testen lässt -- ohne echte Hardware und ohne echten
 * Server.
 */

export interface Deps {
	fetchJobs: (printInstanceId: string, waitMs: number) => Promise<QueuedJob[]>;
	ackJob: (jobId: string) => Promise<void>;
	output: (target: string, bytes: Buffer) => Promise<void>;
	log: (message: string) => void;
	/** Wartezeit nach einem Fehler, bevor es erneut versucht wird. */
	sleep: (ms: number) => Promise<void>;
}

/** So lange hält der Server eine leere Anfrage offen, bevor er leer antwortet. */
export const LONG_POLL_MS = 25_000;
/** Nach einem Fehler (Server weg, Drucker aus) so lange warten -- nicht in einer Endlosschleife hämmern. */
export const RETRY_DELAY_MS = 5_000;

/**
 * Gibt die Bytes an das konfigurierte Ziel aus.
 * - `os:<Name>`   -> über das Drucksystem (Windows/Linux, siehe printers.ts)
 * - `file:<Pfad>` -> hängt sie an eine Datei an; zum Ausprobieren ohne Drucker
 */
export async function writeToTarget(target: string, bytes: Buffer): Promise<void> {
	if (target.startsWith('file:')) {
		const path = target.slice('file:'.length);
		await mkdir(dirname(path), { recursive: true });
		await appendFile(path, bytes);
		return;
	}
	if (target.startsWith('os:')) {
		await printRaw(target.slice('os:'.length), bytes);
		return;
	}
	throw new Error(`Unbekanntes Druckziel "${target}" -- erwartet wird "os:<Druckername>" oder "file:<Pfad>".`);
}

/**
 * Ein Durchlauf für einen Drucker. Gibt zurück, wie viele Jobs gedruckt
 * wurden -- der Rückgabewert macht die Schleife testbar, ohne auf Logzeilen
 * zu prüfen.
 *
 * Wichtig: **erst drucken, dann bestätigen.** Bricht der Druck ab, bleibt der
 * Job in der Warteschlange und wird erneut versucht. Andersherum wäre ein Bon
 * bei jedem Fehler verloren -- und ein fehlender Bon fällt an der Ausgabe
 * erst auf, wenn der Gast schon davorsteht.
 */
export async function processOnce(mapping: PrinterMapping, deps: Deps): Promise<number> {
	const jobs = await deps.fetchJobs(mapping.printInstanceId, LONG_POLL_MS);
	let printed = 0;
	for (const job of jobs) {
		const bytes = Buffer.from(job.escposBase64, 'base64');
		try {
			await deps.output(mapping.target, bytes);
		} catch (err) {
			// Nicht bestätigen -- der Job soll erhalten bleiben. Abbrechen statt
			// weiterlaufen: ist der Drucker aus, scheitern die folgenden Jobs
			// genauso, und die Reihenfolge der Bons soll erhalten bleiben.
			deps.log(`[${mapping.printInstanceName}] Druck fehlgeschlagen, Job bleibt in der Warteschlange: ${(err as Error).message}`);
			return printed;
		}
		await deps.ackJob(job.id);
		printed++;
		deps.log(`[${mapping.printInstanceName}] gedruckt (Job ${job.id.slice(0, 8)})`);
	}
	return printed;
}

/** Läuft, bis `signal` abgebrochen wird -- eine Schleife pro Drucker, parallel. */
export async function runPrinterLoop(mapping: PrinterMapping, deps: Deps, signal: AbortSignal): Promise<void> {
	while (!signal.aborted) {
		try {
			await processOnce(mapping, deps);
		} catch (err) {
			if (signal.aborted) return;
			deps.log(`[${mapping.printInstanceName}] ${(err as Error).message} -- neuer Versuch in ${RETRY_DELAY_MS / 1000}s`);
			await deps.sleep(RETRY_DELAY_MS);
		}
	}
}
