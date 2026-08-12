import { defineConfig } from '@playwright/test';

/**
 * Zweite, kleine Suite -- die einzige, die gegen den **echten Build** läuft
 * statt gegen den Dev-Server (playwright.config.ts).
 *
 * Der Grund: der Service Worker existiert im Dev-Server überhaupt nicht, er
 * entsteht erst beim Bauen. Alles, was die App offlinefähig macht (Ebene 1/9),
 * war damit bis 2026-08-12 ungeprüft -- und war auch prompt kaputt: die Shell
 * lag in keinem Cache, und die Asset-Adressen waren relativ, sodass ein
 * Neuladen ohne Netz auf einer Unterseite eine leere Seite ergab.
 *
 * Eigener Port (4173, nicht 5183): so kann der Dev-Server während der Arbeit
 * weiterlaufen, und vor allem kann diese Suite nicht versehentlich gegen ihn
 * laufen -- gegen den Dev-Server würde sie schweigend das Falsche prüfen.
 *
 * Voraussetzung: laufender API-Server auf :3000 (wie bei der Dev-Suite), und
 * ein aktueller Build via `npm run build:e2e`. `npm run test:e2e:build` macht
 * beides in einem Schritt.
 *
 * `build:e2e` baut mit `--mode e2e` statt normal: Vite lädt dann `.env.e2e`
 * statt `.env.production`, und weil es keine `.env.e2e` gibt, bleibt
 * VITE_API_BASE_URL leer -- die App fällt zur Laufzeit auf denselben Host
 * mit Port 3000 zurück (api.ts). Ohne diesen Kniff zeigte der getestete Build
 * auf die gehostete Demo-Domain aus `.env.production`, und die Prüfungen
 * liefen gegen einen fremden Server.
 */
export default defineConfig({
	testDir: './e2e-build',
	timeout: 60_000,
	fullyParallel: false,
	workers: 1,
	retries: 0,
	reporter: 'list',
	use: {
		baseURL: 'http://localhost:4173',
		trace: 'retain-on-failure'
	},
	webServer: {
		// Eigenes Verzeichnis, nicht `build/` -- dort liegt der ausgelieferte
		// Build (siehe tools/build-e2e.mts).
		command: 'node build-e2e/index.js',
		env: { PORT: '4173' },
		url: 'http://localhost:4173/',
		// Kein Wiederverwenden: eine bereits laufende Instanz könnte einen
		// älteren Build ausliefern -- genau der Fehler, den diese Suite finden
		// soll, wäre dann unsichtbar.
		reuseExistingServer: false,
		stdout: 'ignore',
		stderr: 'pipe'
	}
});
