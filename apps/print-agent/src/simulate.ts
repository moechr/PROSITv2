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

/**
 * Wird beim Einschalten ausgelöst, um laufende Anfragen SOFORT abzubrechen.
 *
 * Ohne das wirkte der Schalter erst beim nächsten Abruf -- und der Agent
 * hängt zwischen zwei Abrufen in einem Long-Poll von bis zu 25 Sekunden
 * (`LONG_POLL_MS`). Jede Position, die in dieses Fenster fiel, wurde trotz
 * "Abriss" noch ausgeliefert und gedruckt. Genau das war beim Ausprobieren zu
 * sehen (hands-on gemeldet, 2026-08-12: "wenn ich die agent simulation auf
 * abriss stelle werden die positionen dennoch sofort als
 * verarbeitet/gedruckt gezeigt") -- nachgestellt und bestätigt: mit bereits
 * laufender Schleife bleibt der Auftrag korrekt liegen, nur der offene
 * Long-Poll lieferte noch.
 *
 * Ein simulierter Abriss soll sich wie ein gezogenes Netzkabel verhalten, und
 * das wartet auch nicht 25 Sekunden ab.
 */
let abbruch: AbortController | null = null;

export class SimulatedOfflineError extends Error {
	constructor() {
		super('Verbindungsabriss (simuliert)');
	}
}

export function setSimulatedOffline(value: boolean): void {
	offline = value;
	if (value) {
		abbruch?.abort();
		abbruch = null;
	}
}

export function isSimulatedOffline(): boolean {
	return offline;
}

/**
 * Signal für laufende Server-Anfragen. Wird der Abriss eingeschaltet, brechen
 * sie sofort ab, statt bis zum Ende ihres Long-Polls weiterzulaufen.
 */
export function simulationSignal(): AbortSignal {
	if (!abbruch) abbruch = new AbortController();
	return abbruch.signal;
}

/** Vor jedem Server-Zugriff aufrufen -- wirft, solange die Simulation läuft. */
export function assertNotSimulatedOffline(): void {
	if (offline) throw new SimulatedOfflineError();
}
