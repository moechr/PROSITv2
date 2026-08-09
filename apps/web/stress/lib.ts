import type { StressConfig } from './config.js';

export function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

export function randomInt(min: number, max: number): number {
	return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function randomDelay(cfg: StressConfig): number {
	return randomInt(cfg.minActionDelayMs, cfg.maxActionDelayMs);
}

/** Dieselben drei Namen wie im Dev-Fest-Seed (db/seed.ts) -- die Personalauswahl beim Login ist ein fester Dropdown aus der `staff`-Tabelle, kein Freitext. */
export const STAFF_NAMES = ['Manuel', 'Christian', 'Andrea'];
