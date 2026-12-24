import { defineConfig } from '@playwright/test';

/**
 * E2E-Klicker gegen die echten, bereits laufenden Dev-Server (apps/web auf
 * :5183, apps/server auf :3000, Postgres via docker-compose) — bewusst kein
 * `webServer`-Autostart, weil hier gegen den ohnehin für die manuelle
 * Session laufenden Stack getestet wird, nicht gegen einen isolierten
 * Test-Build. Deckt genau die Lücke, die dieses Projekt wiederholt nur durch
 * echtes Klicktesten gefunden hat (CORS/PATCH, SSR-Flash, secure-context,
 * unrouteted-product-Bug) — Typecheck/Unit-Tests allein reichen hier nicht.
 */
export default defineConfig({
	testDir: './e2e',
	// Bricht ab, wenn die e2e-Datenbank Lasttest-Altlasten oder einen veralteten Seed hat.
	globalSetup: './e2e/globalSetup.ts',
	timeout: 30_000,
	fullyParallel: false,
	// Alle Specs teilen sich dieselbe laufende Dev-Datenbank (kein isolierter
	// Test-Fixture pro Datei) und greifen z. T. auf dieselben Seed-Datensätze
	// zu (Tisch "Stammtisch", Produkt "Bier 0,5l") — mit >1 Worker liefen zwei
	// Spec-Dateien parallel gegeneinander und ließen Bestellungen der jeweils
	// anderen Datei in die eigene Zähl-Assertion hineinlaufen. Ein Worker
	// macht die Ausführung seriell und damit deterministisch; bei dieser
	// Suitengröße kein spürbarer Zeitverlust.
	workers: 1,
	retries: 0,
	reporter: 'list',
	use: {
		// Zweiter lokaler Stand auf anderen Ports: siehe e2e/fixtures.ts (E2E_API_BASE).
		baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5183',
		trace: 'retain-on-failure',
		// Ein deutsches Gerät, ausdrücklich: Seit der Zweisprachigkeit richtet
		// sich die Oberfläche vor der Anmeldung nach der Browsersprache
		// (lib/i18n), und Playwrights Chromium meldet sich sonst als en-US --
		// dann suchten die Tests deutsche Texte in einer englischen Oberfläche.
		locale: 'de-DE'
	}
});
