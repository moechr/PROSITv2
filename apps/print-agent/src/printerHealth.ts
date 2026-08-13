/**
 * Zustand der Ausgabe je Drucker -- getrennt vom Zustand der Serververbindung
 * (health.ts).
 *
 * Real passiert (2026-08-13, Demo-Betrieb): das Ziel eines Druckers war
 * stundenlang nicht erreichbar. Die Oberfläche zeigte durchgehend "Verbindung
 * in Ordnung", und sie hatte recht -- die Verbindung ZUM SERVER stand ja. Nur
 * eben die zum Drucker nicht. Die Kette hat zwei Glieder, angezeigt wurde
 * eines. Über 90 Bons liefen in dieser Zeit in die Verfallsgrenze, ohne dass
 * irgendwo etwas rot wurde.
 *
 * Deshalb hier ein eigener Zustand pro Drucker, mit zwei Aufgaben:
 * 1. die Oberfläche zeigt ihn neben dem Verbindungszustand an,
 * 2. der Wechsel (ok -> Fehler und zurück) wird an den SERVER gemeldet --
 *    erst dadurch erfährt die Ausgabestelle davon und kann nachdrucken.
 *
 * `changed` ist der Rückgabewert, auf den es ankommt: gemeldet wird nur bei
 * ÄNDERUNG, nicht bei jedem Versuch. Ein Drucker, dessen Ziel eine Stunde lang
 * tot ist, versucht es alle 5 Sekunden erneut -- das darf weder das Protokoll
 * noch den Server fluten (dieselbe Regel wie in queueWatch.ts).
 */

export interface PrinterOutputHealth {
	printInstanceId: string;
	name: string;
	state: 'ok' | 'error';
	/** Beginn des aktuellen Zustands -- bei einem Fehler also "scheitert seit". */
	since: number;
	/** Fehlertext des letzten Fehlversuchs, `null` wenn alles läuft. */
	detail: string | null;
	/** Wann zuletzt wirklich etwas herauskam. Das ist die Zahl, die im Betrieb zählt. */
	lastPrintedAt: number | null;
}

const zustaende = new Map<string, PrinterOutputHealth>();

function eintrag(printInstanceId: string, name: string): PrinterOutputHealth {
	const vorhanden = zustaende.get(printInstanceId);
	if (vorhanden) return vorhanden;
	const neu: PrinterOutputHealth = {
		printInstanceId,
		name,
		state: 'ok',
		since: Date.now(),
		detail: null,
		lastPrintedAt: null
	};
	zustaende.set(printInstanceId, neu);
	return neu;
}

/** Meldet einen gescheiterten Druckversuch. `true`, wenn sich der Zustand dadurch geändert hat. */
export function setPrinterError(
	printInstanceId: string,
	name: string,
	detail: string,
	now = Date.now()
): boolean {
	const e = eintrag(printInstanceId, name);
	const changed = e.state !== 'error';
	// `since` NUR beim Übergang setzen: der Zeitpunkt markiert den Beginn des
	// Problems. Bei jedem Fehlversuch erneuert, stünde dort dauerhaft "seit
	// gerade eben", obwohl das Gerät seit einer Stunde nichts druckt.
	if (changed) e.since = now;
	e.state = 'error';
	e.name = name;
	e.detail = detail;
	return changed;
}

/**
 * Meldet einen tatsächlich gedruckten Bon. `true`, wenn damit ein Fehler
 * behoben ist.
 *
 * Bewusst nur nach echtem Papier, nicht nach einem geglückten Serverabruf:
 * dass es gerade nichts zu drucken gibt, sagt über den Drucker nichts aus.
 */
export function setPrinterOk(printInstanceId: string, name: string, now = Date.now()): boolean {
	const e = eintrag(printInstanceId, name);
	const changed = e.state !== 'ok';
	if (changed) e.since = now;
	e.state = 'ok';
	e.name = name;
	e.detail = null;
	e.lastPrintedAt = now;
	return changed;
}

export function printerHealthSnapshot(): PrinterOutputHealth[] {
	return [...zustaende.values()];
}

/** Nur für Tests. */
export function resetPrinterHealth(): void {
	zustaende.clear();
}
