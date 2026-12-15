import { defineConfig } from '@playwright/test';

/**
 * Erzeugt die Bilder für das Benutzerhandbuch (docs/handbuch-benutzer.md).
 *
 * Bewusst ein eigener Lauf und nicht Teil der e2e-Suite: das hier prüft
 * nichts, es fotografiert nur. Ein von Hand geschossener Screenshot veraltet
 * mit dem nächsten Umbau und niemand merkt es -- dieser Lauf lässt sich
 * jederzeit wiederholen und liefert dieselben Bilder zum aktuellen Stand.
 *
 * Voraussetzung sind dieselben laufenden Server wie bei der e2e-Suite
 * (apps/web auf :5183, apps/server auf :3000).
 *
 *     npx playwright test --config playwright.handbuch.config.ts
 *
 * Feste Fenstergröße und `deviceScaleFactor: 2`: die Bilder sollen über
 * mehrere Läufe hinweg gleich aussehen und im Handbuch scharf sein.
 */
export default defineConfig({
	testDir: './handbuch',
	timeout: 60_000,
	fullyParallel: false,
	workers: 1,
	retries: 0,
	reporter: 'list',
	use: {
		baseURL: 'http://localhost:5183',
		// Deutsches Gerät: die Oberfläche richtet sich vor der Anmeldung nach der
		// Browsersprache (lib/i18n), sonst entstünden die Bilder auf Englisch.
		locale: 'de-DE',
		viewport: { width: 1180, height: 900 },
		deviceScaleFactor: 2,
		trace: 'off'
	}
});
