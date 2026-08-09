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
 *
 * Erweitert (hands-on gemeldet, 2026-08-09: "mir gehts bei dem test auch
 * darum die responsiveness und das verhalten bei instabilen verbindungen zu
 * sehen. Die Ausgabeansichten sollen auch getestet werden. und dann
 * sämtliche ausfallszenarien durchspielen") um: echte Ausgabestellen-Fenster
 * (nicht nur die Supervision), ein eigenes Ausfallszenarien-Bündel
 * (`chaos`, siehe chaos.ts für die Begründung jedes einzelnen Szenarios) und
 * zwei Kollisions-Modi, die Nebenläufigkeits-Bugs gezielt provozieren.
 */

export type NetworkProfile = 'normal' | 'langsam';

export interface ChaosConfig {
	/** Wahrscheinlichkeit (0..1) pro Kellner-Runde, für eine Weile komplett offline zu gehen. */
	disconnectProb: number;
	disconnectMinMs: number;
	disconnectMaxMs: number;
	/** Wahrscheinlichkeit (0..1) pro Runde, NUR die SSE-Verbindung zu kappen (HTTP bleibt an -- der reale "iPhone bleibt WLAN-verbunden, Server unerreichbar"-Fall). */
	sseDropProb: number;
	sseDropMinMs: number;
	sseDropMaxMs: number;
	/** Wahrscheinlichkeit (0..1), exakt beim Absenden/Kassieren offline zu gehen (Request-in-flight-Abbruch statt nur "irgendwann in der Runde"). */
	midSubmitDisconnectProb: number;
	/** Wahrscheinlichkeit (0..1) PRO Bestell-/Zahl-Request, dass der Server künstlich mit 500 antwortet (ohne echten Serverausfall) -- testet Fehleranzeige + Outbox-Retry. */
	serverErrorProb: number;
	/** Wahrscheinlichkeit (0..1), nach dem Warenkorb-Befüllen, aber vor dem Absenden, die Seite neu zu laden (Entwurf-Persistenz-Test). */
	reloadProb: number;
	/** Kellner konzentrieren sich auf eine Handvoll Tische statt sich zu verteilen -- provoziert absichtlich gleichzeitige Bestellungen/Zahlungen am selben Tisch. */
	hotspotMode: boolean;
	/** Kellner bevorzugen knappe Artikel (isLowStock) -- provoziert Bestand-Wettläufe/Ausverkauft-Erkennung. */
	sellOutRaceMode: boolean;
}

export const DEFAULT_CHAOS: ChaosConfig = {
	disconnectProb: 0,
	disconnectMinMs: 2000,
	disconnectMaxMs: 6000,
	sseDropProb: 0,
	sseDropMinMs: 5000,
	sseDropMaxMs: 15000,
	midSubmitDisconnectProb: 0,
	serverErrorProb: 0,
	reloadProb: 0,
	hotspotMode: false,
	sellOutRaceMode: false
};

export interface StressConfig {
	/** Zielzahl gleichzeitig laufender "Kellner"-Fenster (bestellen + gelegentlich kassieren). */
	waiterCount: number;
	/** Zielzahl gleichzeitig laufender Supervisions-Fenster (alle Stationen in einer Ansicht, räumt ab). */
	stationWorkerCount: number;
	/** Zusätzlich ein eigenes Fenster PRO ECHTER Ausgabestelle (Küche/Theke/...) -- testet die echten Einzelansichten, nicht nur die Supervision. */
	realStationWindows: boolean;
	/** Denkpause zwischen zwei Aktionen eines Kellner-Fensters, in ms. */
	minActionDelayMs: number;
	maxActionDelayMs: number;
	/** Wie viele Artikel eine einzelne Bestellung mindestens/höchstens umfasst. */
	itemsPerOrderMin: number;
	itemsPerOrderMax: number;
	/** Wahrscheinlichkeit (0..1), dass ein Kellner nach dem Bestellen auch gleich kassiert. */
	payProbability: number;
	networkProfile: NetworkProfile;
	chaos: ChaosConfig;
	/** Alle Fenster pausieren ihre Aktionsschleife, ohne sich abzumelden -- zum kurz Innehalten/Zuschauen. */
	paused: boolean;
}

export const DEFAULT_CONFIG: StressConfig = {
	waiterCount: 6,
	stationWorkerCount: 1,
	realStationWindows: true,
	minActionDelayMs: 1500,
	maxActionDelayMs: 4000,
	itemsPerOrderMin: 1,
	itemsPerOrderMax: 3,
	payProbability: 0.3,
	networkProfile: 'normal',
	chaos: { ...DEFAULT_CHAOS },
	paused: false
};

let config: StressConfig = { ...DEFAULT_CONFIG, chaos: { ...DEFAULT_CHAOS } };

export function getConfig(): StressConfig {
	return config;
}

function clamp(n: number, min: number, max: number): number {
	if (!Number.isFinite(n)) return min;
	return Math.min(max, Math.max(min, n));
}

function clampChaos(patch: Partial<ChaosConfig>, base: ChaosConfig): ChaosConfig {
	const next: ChaosConfig = { ...base };
	if (patch.disconnectProb !== undefined) next.disconnectProb = clamp(patch.disconnectProb, 0, 1);
	if (patch.disconnectMinMs !== undefined) next.disconnectMinMs = clamp(Math.round(patch.disconnectMinMs), 200, 120_000);
	if (patch.disconnectMaxMs !== undefined) next.disconnectMaxMs = clamp(Math.round(patch.disconnectMaxMs), 200, 120_000);
	if (next.disconnectMaxMs < next.disconnectMinMs) next.disconnectMaxMs = next.disconnectMinMs;
	if (patch.sseDropProb !== undefined) next.sseDropProb = clamp(patch.sseDropProb, 0, 1);
	if (patch.sseDropMinMs !== undefined) next.sseDropMinMs = clamp(Math.round(patch.sseDropMinMs), 200, 120_000);
	if (patch.sseDropMaxMs !== undefined) next.sseDropMaxMs = clamp(Math.round(patch.sseDropMaxMs), 200, 120_000);
	if (next.sseDropMaxMs < next.sseDropMinMs) next.sseDropMaxMs = next.sseDropMinMs;
	if (patch.midSubmitDisconnectProb !== undefined) next.midSubmitDisconnectProb = clamp(patch.midSubmitDisconnectProb, 0, 1);
	if (patch.serverErrorProb !== undefined) next.serverErrorProb = clamp(patch.serverErrorProb, 0, 1);
	if (patch.reloadProb !== undefined) next.reloadProb = clamp(patch.reloadProb, 0, 1);
	if (patch.hotspotMode !== undefined) next.hotspotMode = patch.hotspotMode;
	if (patch.sellOutRaceMode !== undefined) next.sellOutRaceMode = patch.sellOutRaceMode;
	return next;
}

/** Grobe Plausibilisierung -- die Steuerseite ist die einzige Quelle für Updates, aber ein Tippfehler im Zahlenfeld (z. B. "-5" Fenster) soll den Lauf nicht zum Absturz bringen. */
export function updateConfig(patch: Partial<StressConfig>): StressConfig {
	const next: StressConfig = { ...config };
	if (patch.waiterCount !== undefined) next.waiterCount = clamp(Math.round(patch.waiterCount), 0, 40);
	if (patch.stationWorkerCount !== undefined) next.stationWorkerCount = clamp(Math.round(patch.stationWorkerCount), 0, 10);
	if (patch.realStationWindows !== undefined) next.realStationWindows = patch.realStationWindows;
	if (patch.minActionDelayMs !== undefined) next.minActionDelayMs = clamp(Math.round(patch.minActionDelayMs), 100, 60_000);
	if (patch.maxActionDelayMs !== undefined) next.maxActionDelayMs = clamp(Math.round(patch.maxActionDelayMs), 100, 60_000);
	if (next.maxActionDelayMs < next.minActionDelayMs) next.maxActionDelayMs = next.minActionDelayMs;
	if (patch.itemsPerOrderMin !== undefined) next.itemsPerOrderMin = clamp(Math.round(patch.itemsPerOrderMin), 1, 10);
	if (patch.itemsPerOrderMax !== undefined) next.itemsPerOrderMax = clamp(Math.round(patch.itemsPerOrderMax), 1, 10);
	if (next.itemsPerOrderMax < next.itemsPerOrderMin) next.itemsPerOrderMax = next.itemsPerOrderMin;
	if (patch.payProbability !== undefined) next.payProbability = clamp(patch.payProbability, 0, 1);
	if (patch.networkProfile !== undefined) next.networkProfile = patch.networkProfile;
	if (patch.chaos !== undefined) next.chaos = clampChaos(patch.chaos, config.chaos);
	if (patch.paused !== undefined) next.paused = patch.paused;
	config = next;
	return config;
}
