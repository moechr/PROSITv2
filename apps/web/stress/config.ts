/**
 * Live einstellbare Konfiguration für den sichtbaren Multi-Browser-Stresstest
 * (siehe README.md in diesem Ordner). Ein einfaches In-Memory-Objekt statt
 * einer echten Datenbank/Datei -- der Orchestrator (run.ts) und der
 * Kontrollserver (controlServer.ts) laufen im selben Node-Prozess, ein
 * geteiltes Modul reicht deshalb völlig aus. Die Steuerseite im Browser
 * (control.html) ändert nichts direkt, sondern schickt PATCH-artige Updates
 * über den Kontrollserver, der sie hier per updateConfig() einträgt --
 * run.ts liest den aktuellen Stand einmal pro Sekunde (reconcile()) und
 * gleicht die tatsächlich laufenden Browserfenster daran an.
 */

export type NetworkProfile = 'normal' | 'langsam' | 'flaky';

export interface StressConfig {
	/** Zielzahl gleichzeitig laufender "Kellner"-Fenster (bestellen + gelegentlich kassieren). */
	waiterCount: number;
	/** Zielzahl gleichzeitig laufender "Ausgabestelle"-Fenster (räumen die Supervisions-Ansicht ab). */
	stationWorkerCount: number;
	/** Denkpause zwischen zwei Aktionen eines Kellner-Fensters, in ms. */
	minActionDelayMs: number;
	maxActionDelayMs: number;
	/** Wie viele Artikel eine einzelne Bestellung mindestens/höchstens umfasst. */
	itemsPerOrderMin: number;
	itemsPerOrderMax: number;
	/** Wahrscheinlichkeit (0..1), dass ein Kellner nach dem Bestellen auch gleich kassiert. */
	payProbability: number;
	networkProfile: NetworkProfile;
	/** Alle Fenster pausieren ihre Aktionsschleife, ohne sich abzumelden -- zum kurz Innehalten/Zuschauen. */
	paused: boolean;
}

export const DEFAULT_CONFIG: StressConfig = {
	waiterCount: 6,
	stationWorkerCount: 1,
	minActionDelayMs: 1500,
	maxActionDelayMs: 4000,
	itemsPerOrderMin: 1,
	itemsPerOrderMax: 3,
	payProbability: 0.3,
	networkProfile: 'normal',
	paused: false
};

let config: StressConfig = { ...DEFAULT_CONFIG };

export function getConfig(): StressConfig {
	return config;
}

function clamp(n: number, min: number, max: number): number {
	if (!Number.isFinite(n)) return min;
	return Math.min(max, Math.max(min, n));
}

/** Grobe Plausibilisierung -- die Steuerseite ist die einzige Quelle für Updates, aber ein Tippfehler im Zahlenfeld (z. B. "-5" Fenster) soll den Lauf nicht zum Absturz bringen. */
export function updateConfig(patch: Partial<StressConfig>): StressConfig {
	const next: StressConfig = { ...config };
	if (patch.waiterCount !== undefined) next.waiterCount = clamp(Math.round(patch.waiterCount), 0, 40);
	if (patch.stationWorkerCount !== undefined) next.stationWorkerCount = clamp(Math.round(patch.stationWorkerCount), 0, 10);
	if (patch.minActionDelayMs !== undefined) next.minActionDelayMs = clamp(Math.round(patch.minActionDelayMs), 100, 60_000);
	if (patch.maxActionDelayMs !== undefined) next.maxActionDelayMs = clamp(Math.round(patch.maxActionDelayMs), 100, 60_000);
	if (next.maxActionDelayMs < next.minActionDelayMs) next.maxActionDelayMs = next.minActionDelayMs;
	if (patch.itemsPerOrderMin !== undefined) next.itemsPerOrderMin = clamp(Math.round(patch.itemsPerOrderMin), 1, 10);
	if (patch.itemsPerOrderMax !== undefined) next.itemsPerOrderMax = clamp(Math.round(patch.itemsPerOrderMax), 1, 10);
	if (next.itemsPerOrderMax < next.itemsPerOrderMin) next.itemsPerOrderMax = next.itemsPerOrderMin;
	if (patch.payProbability !== undefined) next.payProbability = clamp(patch.payProbability, 0, 1);
	if (patch.networkProfile !== undefined) next.networkProfile = patch.networkProfile;
	if (patch.paused !== undefined) next.paused = patch.paused;
	config = next;
	return config;
}
