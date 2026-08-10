import { mkdir, appendFile, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { PrinterMapping } from './config.js';
import { parseTcpTarget, printRaw, sendRawTcp } from './printers.js';
import { summarizeBon } from './bonSummary.js';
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
	/** `detail` ist der volle Bon-Klartext -- die Oberfläche klappt ihn bei Bedarf auf. */
	log: (message: string, detail?: string) => void;
	/** Wartezeit nach einem Fehler, bevor es erneut versucht wird. */
	sleep: (ms: number) => Promise<void>;
}

/** So lange hält der Server eine leere Anfrage offen, bevor er leer antwortet. */
export const LONG_POLL_MS = 25_000;
/** Nach einem Fehler (Server weg, Drucker aus) so lange warten -- nicht in einer Endlosschleife hämmern. */
export const RETRY_DELAY_MS = 5_000;

/**
 * Gibt die Bytes an das konfigurierte Ziel aus.
 * - `os:<Name>`        -> über das Drucksystem (Windows/Linux, siehe printers.ts)
 * - `tcp:<Adresse>:<Port>` -> roher Socket zum Drucker (Port 9100), ohne im System eingerichteten Drucker
 * - `file:<Pfad>`      -> hängt sie an eine Datei an; zum Ausprobieren ohne Drucker
 */
export async function writeToTarget(target: string, bytes: Buffer): Promise<void> {
	if (target.startsWith('file:')) {
		const path = target.slice('file:'.length);
		// Ein Verzeichnis statt einer Datei ist der wahrscheinlichste Vertipper
		// (real passiert: "D:\dev\Projekt\" eingetragen). `appendFile` meldet das
		// nur mit "EINVAL: invalid argument, write" -- daraus liest niemand, was
		// zu tun ist.
		const stats = await stat(path).catch(() => null);
		if (stats?.isDirectory()) {
			throw new Error(`Druckziel "${path}" ist ein Verzeichnis -- bitte einen vollständigen Dateipfad angeben, z. B. ${path.replace(/[\\/]$/, '')}\\bons.bin`);
		}
		await mkdir(dirname(path), { recursive: true });
		await appendFile(path, bytes);
		return;
	}
	if (target.startsWith('os:')) {
		await printRaw(target.slice('os:'.length), bytes);
		return;
	}
	if (target.startsWith('tcp:')) {
		const { host, port } = parseTcpTarget(target.slice('tcp:'.length));
		await sendRawTcp(host, port, bytes);
		return;
	}
	throw new Error(
		`Unbekanntes Druckziel "${target}" -- erwartet wird "os:<Druckername>", "tcp:<Adresse>:<Port>" oder "file:<Pfad>".`
	);
}

export interface RunResult {
	printed: number;
	/**
	 * true, wenn die Ausgabe scheiterte. Der Aufrufer MUSS daraufhin warten,
	 * bevor er es erneut versucht -- siehe `runPrinterLoop`.
	 */
	failed: boolean;
}

/**
 * Ein Durchlauf für einen Drucker.
 *
 * Wichtig: **erst drucken, dann bestätigen.** Bricht der Druck ab, bleibt der
 * Job in der Warteschlange und wird erneut versucht. Andersherum wäre ein Bon
 * bei jedem Fehler verloren -- und ein fehlender Bon fällt an der Ausgabe
 * erst auf, wenn der Gast schon davorsteht.
 */
export async function processOnce(mapping: PrinterMapping, deps: Deps): Promise<RunResult> {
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
			return { printed, failed: true };
		}
		await deps.ackJob(job.id);
		printed++;
		// Was auf dem Bon stand, statt nur einer abgeschnittenen Job-ID --
		// hinterher soll nachvollziehbar sein, WAS gedruckt wurde.
		deps.log(`[${mapping.printInstanceName}] gedruckt: ${summarizeBon(job.preview, job.id)}`, job.preview);
	}
	return { printed, failed: false };
}

/** Läuft, bis `signal` abgebrochen wird -- eine Schleife pro Drucker, parallel. */
export async function runPrinterLoop(mapping: PrinterMapping, deps: Deps, signal: AbortSignal): Promise<void> {
	while (!signal.aborted) {
		try {
			const { failed } = await processOnce(mapping, deps);
			// Ohne diese Wartezeit drehte die Schleife bei einem kaputten
			// Druckziel frei (real beobachtet, 2026-08-10: mehrere hundert
			// Fehlversuche pro Sekunde, Server und Protokoll geflutet):
			// `processOnce` fängt Ausgabefehler selbst ab und kehrt NORMAL
			// zurück, der catch unten greift also nicht -- und weil noch Jobs
			// warten, antwortet der Long-Poll sofort statt zu blockieren.
			// Deshalb muss der Fehlschlag über den Rückgabewert kommen.
			if (failed) await deps.sleep(RETRY_DELAY_MS);
		} catch (err) {
			if (signal.aborted) return;
			deps.log(`[${mapping.printInstanceName}] ${(err as Error).message} -- neuer Versuch in ${RETRY_DELAY_MS / 1000}s`);
			await deps.sleep(RETRY_DELAY_MS);
		}
	}
}
