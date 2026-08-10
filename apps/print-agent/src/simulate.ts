/**
 * Simulierter Verbindungsabriss (hands-on gemeldet, 2026-08-10: "Was komisch
 * ist, dass ich den druck agent im browser nicht drosseln oder gar offline
 * stellen kann, der funktioniert immer").
 *
 * Der Grund für die Verwunderung ist eine Ebenenverwechslung: die Drosselung
 * in den Entwicklerwerkzeugen wirkt nur auf die Verbindung BROWSER ->
 * Agent-Oberfläche. Die Verbindung AGENT -> PROSIT-Server läuft in einem
 * eigenen Node-Prozess und geht am Browser vorbei -- "offline" im Browser
 * blendet also nur die Anzeige aus, während der Agent weiterdruckt.
 *
 * Damit sich das Verhalten bei Netzproblemen trotzdem ohne Firewall-Regeln
 * oder das Abschießen des Servers prüfen lässt, gibt es diesen Schalter --
 * dasselbe Vorbild wie "Abriss simulieren" in der Stationsansicht.
 *
 * Bewusst NICHT dauerhaft gespeichert: nach einem Neustart des Agenten ist er
 * wieder aus. Ein vergessener Simulationsschalter, der ein Fest lang das
 * Drucken verhindert, wäre ein schlechter Tausch für den Testkomfort.
 */

let offline = false;

export class SimulatedOfflineError extends Error {
	constructor() {
		super('Verbindungsabriss (simuliert)');
	}
}

export function setSimulatedOffline(value: boolean): void {
	offline = value;
}

export function isSimulatedOffline(): boolean {
	return offline;
}

/** Vor jedem Server-Zugriff aufrufen -- wirft, solange die Simulation läuft. */
export function assertNotSimulatedOffline(): void {
	if (offline) throw new SimulatedOfflineError();
}
