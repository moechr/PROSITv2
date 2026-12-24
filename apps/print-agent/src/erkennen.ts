import { erkennungszettel } from './erkennungszettel.js';
import type { LocalPrinter } from './printers.js';

/**
 * „Erkennen“ aus Verwaltung › Geräte (Migration 0060): Der Agent druckt sofort
 * einen Zettel mit dem Namen der Warteschlange, damit man sieht, welcher
 * echte Drucker hinter `EPSON_TM-T20_123456` steckt -- auch bei einer
 * Warteschlange, die noch keinem Drucker in PROSIT zugeordnet ist.
 *
 * Wie beim Leeren der Warteschlange (printing/druckstau.ts am Server) geht die
 * Verbindung immer vom Agenten aus: Er meldet seine Warteschlangen in kurzen
 * Abständen, und die Antwort sagt, ob jemand auf „Erkennen“ getippt hat. Das
 * Ergebnis kommt mit der nächsten Meldung zurück, die gleich danach folgt.
 */

export interface ErkennenAuftrag {
	auftrag: string;
	queue: string;
}

export interface ErkennenErgebnis {
	auftrag: string;
	ok: boolean;
	fehler: string | null;
}

export interface GemeldeterDrucker {
	name: string;
	detail: string | null;
	serial: string | null;
	usbPort: string | null;
	uri: string | null;
}

/** So oft meldet der Agent seine Warteschlangen; so lange wartet man höchstens auf den Zettel. */
export const GERAETE_MELDUNG_MS = 5_000;
/** Nach einem Fehler (Server weg, ältere Fassung ohne diese Route) seltener nachfragen. */
export const GERAETE_MELDUNG_FEHLER_MS = 60_000;

/** So lange darf der Zettel höchstens in der Warteschlange stehen, bevor er als hängend gilt. */
export const ZETTEL_WARTEN_MS = 8_000;
const ZETTEL_TAKT_MS = 500;

export interface ErkennenDeps {
	listPrinters: () => Promise<LocalPrinter[]>;
	report: (drucker: GemeldeterDrucker[], erkannt: ErkennenErgebnis | null) => Promise<ErkennenAuftrag | null>;
	printRaw: (queue: string, bytes: Buffer) => Promise<void>;
	/** Wartende Aufträge der Warteschlange im Betriebssystem, null wenn unbekannt. */
	offeneAuftraege: (queue: string) => Promise<number | null>;
	hostname: string;
	log: (level: 'info' | 'error', message: string, printer: string | null) => void;
	sleep: (ms: number) => Promise<void>;
	now?: () => Date;
}

export function alsMeldung(lokal: LocalPrinter[]): GemeldeterDrucker[] {
	return lokal.map((p) => ({
		name: p.name,
		detail: p.detail ?? null,
		serial: p.serial ?? null,
		usbPort: p.usbPort ?? null,
		uri: p.uri ?? null
	}));
}

/**
 * Wartet, bis die Warteschlange leer ist. Das Drucksystem nimmt einen Auftrag
 * auch an, wenn der Drucker aus oder abgesteckt ist -- ohne diese Prüfung hieße
 * es dann „Zettel gedruckt“, obwohl nichts herauskommt (24.12.2026).
 */
async function zettelHaengt(queue: string, deps: Pick<ErkennenDeps, 'offeneAuftraege' | 'sleep'>): Promise<boolean> {
	for (let gewartet = 0; ; gewartet += ZETTEL_TAKT_MS) {
		const offen = await deps.offeneAuftraege(queue).catch(() => null);
		// Nicht abfragbar heißt nicht fehlgeschlagen: Der Druck selbst ging durch.
		if (offen === null || offen === 0) return false;
		if (gewartet >= ZETTEL_WARTEN_MS) return true;
		await deps.sleep(ZETTEL_TAKT_MS);
	}
}

/** Druckt den Zettel. Wirft nie: Jeder Fehler wird zum Ergebnis, das die Verwaltung anzeigt. */
export async function erkennenAusfuehren(
	auftrag: ErkennenAuftrag,
	lokal: LocalPrinter[],
	deps: Pick<ErkennenDeps, 'printRaw' | 'offeneAuftraege' | 'sleep' | 'hostname' | 'now'>
): Promise<ErkennenErgebnis> {
	// Nur auf Warteschlangen, die es hier wirklich gibt -- der Name kommt vom
	// Server, und der soll diesem Rechner nichts Beliebiges unterschieben.
	const drucker = lokal.find((p) => p.name === auftrag.queue);
	if (!drucker) {
		return { auftrag: auftrag.auftrag, ok: false, fehler: `Warteschlange "${auftrag.queue}" gibt es auf ${deps.hostname} nicht (mehr).` };
	}
	try {
		await deps.printRaw(
			auftrag.queue,
			erkennungszettel({
				queue: auftrag.queue,
				hostname: deps.hostname,
				serial: drucker.serial ?? null,
				usbPort: drucker.usbPort ?? null,
				zeitpunkt: deps.now?.() ?? new Date()
			})
		);
		if (await zettelHaengt(auftrag.queue, deps)) {
			return {
				auftrag: auftrag.auftrag,
				ok: false,
				fehler:
					'Der Zettel hängt in der Warteschlange. Ist der Drucker eingeschaltet, angesteckt und hat er Papier? Sobald er bereit ist, kommt der Zettel heraus.'
			};
		}
		return { auftrag: auftrag.auftrag, ok: true, fehler: null };
	} catch (err) {
		return { auftrag: auftrag.auftrag, ok: false, fehler: (err as Error).message };
	}
}

/**
 * Meldet die Warteschlangen in kurzen Abständen und führt einen anstehenden
 * Erkennen-Auftrag aus. Nach dem Druck meldet sie sofort erneut, damit das
 * Ergebnis nicht erst nach der nächsten Pause in der Verwaltung steht.
 */
export async function runGeraeteMeldung(deps: ErkennenDeps, signal: AbortSignal, intervalMs = GERAETE_MELDUNG_MS): Promise<void> {
	let ergebnis: ErkennenErgebnis | null = null;
	let gemeldetFehler = false;
	while (!signal.aborted) {
		let gleichWieder = false;
		try {
			const lokal = await deps.listPrinters();
			const auftrag = await deps.report(alsMeldung(lokal), ergebnis);
			ergebnis = null;
			gemeldetFehler = false;
			if (auftrag) {
				ergebnis = await erkennenAusfuehren(auftrag, lokal, deps);
				deps.log(
					ergebnis.ok ? 'info' : 'error',
					ergebnis.ok ? 'Erkennungszettel gedruckt.' : `Erkennen fehlgeschlagen: ${ergebnis.fehler}`,
					auftrag.queue
				);
				gleichWieder = true;
			}
		} catch (err) {
			// Einmal ins Protokoll, nicht alle paar Sekunden: Ohne diese Meldung
			// fehlt in der Verwaltung nur eine Auswahlhilfe.
			if (!gemeldetFehler) deps.log('info', `Warteschlangen nicht gemeldet (${(err as Error).message}).`, null);
			gemeldetFehler = true;
		}
		if (signal.aborted) break;
		if (!gleichWieder) await deps.sleep(gemeldetFehler ? GERAETE_MELDUNG_FEHLER_MS : intervalMs);
	}
}
