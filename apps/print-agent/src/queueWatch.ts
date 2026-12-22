import type { PrinterMapping } from './config.js';
import type { PrinterQueueStatus } from './printers.js';
import type { LeerenAuftrag, WarteschlangenMeldung } from './server.js';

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
	/**
	 * Meldet die Zahl der wartenden Aufträge und holt damit die Bitte der
	 * Verwaltung ab, eine Warteschlange zu leeren (Festtag-Tests 2026-12-19:
	 * 109 Bons steckten hier fest, weg bekam man sie nur per ssh).
	 */
	reportQueues?: (queues: WarteschlangenMeldung[]) => Promise<LeerenAuftrag[]>;
	/** Leert die Warteschlange eines lokalen Druckers. */
	leeren?: (printer: string) => Promise<void>;
}

/** Die Zahlen je Server-Drucker. Datei- und tcp-Ziele haben keine Warteschlange im System. */
export function warteschlangenMeldung(current: PrinterQueueStatus[], mappings: PrinterMapping[]): WarteschlangenMeldung[] {
	const meldungen: WarteschlangenMeldung[] = [];
	for (const m of mappings) {
		const printer = current.find((p) => m.target === `os:${p.name}`);
		if (printer) meldungen.push({ printInstanceId: m.printInstanceId, jobs: printer.jobs });
	}
	return meldungen;
}

/**
 * Zahlen melden, gewünschte Warteschlangen leeren, Ergebnis melden. Liefert
 * den Stand nach dem Leeren. Gemeldet wird, was danach wirklich noch dasteht,
 * nicht der Rückgabewert des Werkzeugs.
 */
export async function meldenUndLeeren(
	current: PrinterQueueStatus[],
	mappings: PrinterMapping[],
	deps: QueueWatchDeps
): Promise<PrinterQueueStatus[]> {
	if (!deps.reportQueues) return current;
	const auftraege = await deps.reportQueues(warteschlangenMeldung(current, mappings));
	if (auftraege.length === 0 || !deps.leeren) return current;

	const fehler = new Map<string, string>();
	for (const { printInstanceId, auftrag } of auftraege) {
		const name = mappings.find((m) => m.printInstanceId === printInstanceId)?.target.slice('os:'.length);
		if (!name) continue;
		await deps.leeren(name).catch((err: Error) => fehler.set(auftrag, err.message.slice(0, 300)));
	}

	const danach = await deps.fetch();
	const ergebnis = warteschlangenMeldung(danach, mappings).map((m) => {
		const auftrag = auftraege.find((a) => a.printInstanceId === m.printInstanceId)?.auftrag;
		if (!auftrag) return m;
		const mapping = mappings.find((x) => x.printInstanceId === m.printInstanceId)!;
		const vorher = current.find((p) => mapping.target === `os:${p.name}`)?.jobs ?? 0;
		const entfernt = Math.max(0, vorher - m.jobs);
		deps.log(
			`Warteschlange auf Wunsch der Verwaltung geleert: ${entfernt} entfernt, ${m.jobs} übrig${
				fehler.has(auftrag) ? ` (${fehler.get(auftrag)})` : ''
			}`,
			mapping.printInstanceName
		);
		return { ...m, geleert: { auftrag, entfernt, uebrig: m.jobs, fehler: fehler.get(auftrag) ?? null } };
	});
	await deps.reportQueues(ergebnis);
	return danach;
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
			let current = await deps.fetch();
			// Vor dem Vergleich: Nach dem Leeren soll kein Stau mehr gemeldet
			// werden. Kennt der Server die Meldung nicht (älterer Stand) oder ist
			// er weg, läuft die Überwachung ohne sie weiter.
			current = await meldenUndLeeren(current, getMappings(), deps).catch(() => current);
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
