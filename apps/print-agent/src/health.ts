/**
 * Verbindungszustand des Agenten (hands-on gefragt, 2026-08-10: "Macht der
 * agent auch auf sich aufmerksam, wenn die verbindung zum server instabil
 * wird? das muss genauso stabil laufen wie das bestellen").
 *
 * Der Agent ist das eine Stück der Kette, das niemand ansieht -- er läuft in
 * einer Ecke auf einem Rechner. Wenn seine Verbindung wegbricht, merkt das
 * sonst erst die Ausgabe, wenn ein Bon fehlt, und dann steht der Gast schon
 * davor. Deshalb wird der Zustand ausdrücklich geführt und in der Oberfläche
 * angezeigt, statt ihn nur aus Logzeilen erschließen zu müssen.
 *
 * Drei Stufen statt zwei: zwischen "läuft" und "weg" liegt der praktisch
 * wichtigere Fall der WACKELIGEN Verbindung -- es geht noch, aber mit
 * Aussetzern. Genau das ist im Festzelt der Normalfall (WLAN am Rand der
 * Reichweite) und genau das soll sichtbar werden, bevor etwas ausfällt.
 */
/**
 * 'unknown' ist der Zustand VOR dem ersten geglückten Abruf. Vorher war das
 * 'ok' -- ein Agent, der noch nie mit dem Server gesprochen hatte, meldete
 * also "Verbindung in Ordnung". Genau diese Aussage stand am 2026-08-13
 * zwei Stunden lang grün auf dem Schirm, während nichts mehr lief.
 */
export type ConnectionState = 'unknown' | 'ok' | 'unstable' | 'down';

/** Ab so vielen Fehlversuchen in Folge gilt die Verbindung als abgerissen. */
export const DOWN_AFTER_FAILURES = 3;
/**
 * So lange wird ein einzelner Aussetzer noch als "wackelig" nachgehalten.
 * Ohne dieses Nachwirken wäre nach dem ersten wieder geglückten Abruf alles
 * sofort wieder grün -- eine Verbindung, die im Minutentakt kurz abreißt,
 * sähe damit dauerhaft gesund aus.
 */
export const UNSTABLE_WINDOW_MS = 120_000;

export interface HealthSnapshot {
	state: ConnectionState;
	/** Fehlversuche in Folge -- 0, sobald wieder etwas geklappt hat. */
	consecutiveFailures: number;
	/** Aussetzer innerhalb des Nachwirk-Fensters. */
	recentFailures: number;
	lastOkAt: number | null;
	lastErrorAt: number | null;
	lastError: string | null;
}

let consecutiveFailures = 0;
let lastOkAt: number | null = null;
let lastErrorAt: number | null = null;
let lastError: string | null = null;
let failureTimes: number[] = [];

export function recordSuccess(): void {
	consecutiveFailures = 0;
	lastOkAt = Date.now();
}

export function recordFailure(message: string): void {
	consecutiveFailures++;
	lastErrorAt = Date.now();
	lastError = message;
	failureTimes.push(lastErrorAt);
}

export function healthSnapshot(now = Date.now()): HealthSnapshot {
	failureTimes = failureTimes.filter((t) => now - t <= UNSTABLE_WINDOW_MS);
	const state: ConnectionState =
		consecutiveFailures >= DOWN_AFTER_FAILURES
			? 'down'
			: failureTimes.length > 0
				? 'unstable'
				: lastOkAt === null
					? 'unknown'
					: 'ok';
	return {
		state,
		consecutiveFailures,
		recentFailures: failureTimes.length,
		lastOkAt,
		lastErrorAt,
		lastError
	};
}

/** Nur für Tests. */
export function resetHealth(): void {
	consecutiveFailures = 0;
	lastOkAt = null;
	lastErrorAt = null;
	lastError = null;
	failureTimes = [];
}
