import type { PrinterMapping } from './config.js';
import { queueStatus, type PrinterQueueStatus } from './printers.js';

/**
 * Überwacht die Warteschlange des Betriebssystems (hands-on gefragt,
 * 2026-08-10: "kann die windows/linux warteschlange auch überwacht
 * werden?").
 *
 * Das schließt die ehrliche Lücke des Druckens: `printRaw()` gilt als
 * erfolgreich, sobald das Drucksystem den Auftrag ANGENOMMEN hat -- nicht,
 * wenn Papier herauskam. Ein ausgeschalteter oder klemmender Drucker nimmt
 * Aufträge weiter an, PROSIT verbucht sie als gedruckt, und die Bons fehlen
 * still. Genau so vorgefunden: ein Testdruck hing stundenlang unbemerkt mit
 * Fehlerzustand in der Windows-Warteschlange.
 *
 * Gemeldet wird nur bei ÄNDERUNG, nicht bei jedem Durchlauf -- ein Drucker,
 * der eine Stunde lang kein Papier hat, soll das Protokoll nicht fluten.
 */

/** Ab so vielen wartenden Aufträgen gilt die Warteschlange als auffällig gestaut. */
export const BACKLOG_WARN = 5;

export interface QueueWatchDeps {
	fetch: () => Promise<PrinterQueueStatus[]>;
	log: (message: string, printer: string | null) => void;
	/**
	 * Meldet den Zustand an den Server -- nur so erfährt die Ausgabestelle
	 * davon und kann nachdrucken. Fehler hier sind belanglos: die Meldung ist
	 * eine Zusatzleistung, der Druckbetrieb haengt nicht daran.
	 */
	report?: (printInstanceId: string, state: 'ok' | 'error', detail: string | null) => Promise<void>;
}

export interface QueueIssue {
	printer: string;
	kind: 'fehler' | 'stau' | 'ok';
	message: string;
}

/**
 * Vergleicht den aktuellen Zustand mit dem zuletzt gemeldeten und liefert
 * die Änderungen. Reine Funktion -- deshalb ohne Zeitgeber und ohne
 * Seiteneffekte testbar.
 */
export function diffQueueState(
	current: PrinterQueueStatus[],
	watched: PrinterMapping[],
	previous: Map<string, string>
): { issues: QueueIssue[]; next: Map<string, string> } {
	const next = new Map<string, string>();
	const issues: QueueIssue[] = [];

	// Nur die Drucker, die dieser Agent auch wirklich bedient -- der Rechner
	// hat oft ein Dutzend weitere (PDF, Fax, Bürodrucker), deren Zustand hier
	// niemanden interessiert.
	const relevant = new Set(
		watched.filter((m) => m.target.startsWith('os:')).map((m) => m.target.slice('os:'.length))
	);

	for (const printer of current) {
		if (!relevant.has(printer.name)) continue;

		const state =
			printer.state === 'error'
				? `fehler:${printer.detail ?? ''}`
				: printer.jobs >= BACKLOG_WARN
					? `stau:${printer.jobs}`
					: 'ok';
		next.set(printer.name, state);
		if (previous.get(printer.name) === state) continue; // unverändert -> nicht erneut melden

		if (printer.state === 'error') {
			issues.push({
				printer: printer.name,
				kind: 'fehler',
				message: `Drucksystem meldet einen Fehler${printer.detail ? ` (${printer.detail})` : ''}${
					printer.jobs > 0 ? ` -- ${printer.jobs} Auftrag/Aufträge warten` : ''
				}. Bons gelten als gedruckt, kommen aber möglicherweise nicht heraus.`
			});
		} else if (printer.jobs >= BACKLOG_WARN) {
			issues.push({
				printer: printer.name,
				kind: 'stau',
				message: `${printer.jobs} Aufträge stauen sich in der Warteschlange des Betriebssystems -- druckt das Gerät wirklich?`
			});
		} else if (previous.has(printer.name)) {
			issues.push({ printer: printer.name, kind: 'ok', message: 'Drucksystem wieder unauffällig' });
		}
	}

	return { issues, next };
}

/** Läuft neben den Druckschleifen und meldet Änderungen ins Protokoll. */
export async function watchQueues(
	getMappings: () => PrinterMapping[],
	deps: QueueWatchDeps,
	signal: AbortSignal,
	intervalMs: number,
	sleep: (ms: number) => Promise<void>
): Promise<void> {
	let previous = new Map<string, string>();
	while (!signal.aborted) {
		try {
			const current = await deps.fetch();
			const { issues, next } = diffQueueState(current, getMappings(), previous);
			previous = next;
			const mappings = getMappings();
			for (const issue of issues) {
				deps.log(issue.message, issue.printer);
				// Zum gemeldeten lokalen Drucker den Server-Drucker finden --
				// gemeldet wird gegen dessen ID, nicht gegen den lokalen Namen.
				const mapping = mappings.find((m) => m.target === `os:${issue.printer}`);
				if (mapping && deps.report) {
					await deps
						.report(mapping.printInstanceId, issue.kind === 'ok' ? 'ok' : 'error', issue.kind === 'ok' ? null : issue.message)
						.catch(() => {});
				}
			}
		} catch {
			// Der Zustandsabruf ist Beiwerk -- scheitert er (fehlendes lpstat,
			// PowerShell-Richtlinie), darf das den Druckbetrieb nicht stören.
		}
		await sleep(intervalMs);
	}
}
