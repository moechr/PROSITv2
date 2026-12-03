import { expect, test } from './fixtures';

/**
 * Am Handy gemeldet (2026-08-13): "wenn ich offline von der bedien ansicht
 * wegnavigiere ist es schwer bis unmöglich wieder zurück zu kommen, weil das
 * menü fehlt oder nur 'lädt...' dransteht."
 *
 * Zwei Ursachen, beide behoben:
 *
 * 1. Der Zugang zur Verwaltung hing an einem Netzaufruf OHNE Zeitgrenze
 *    (fetchEvent, für die PIN-Sperre). Ohne Netz stand dort dauerhaft
 *    "Lädt…" -- weder Menü noch Zurück. Dieser Teil wird in der
 *    Build-Suite geprüft (`e2e-build/offline-rueckweg.spec.ts`): das
 *    Wegnavigieren ohne Netz setzt voraus, dass der Routen-Code schon im
 *    Gerät liegt -- im Dev-Server ohne Service Worker holt SvelteKit ihn
 *    beim Klick aus dem Netz und zeigt sonst "500 Internal Error".
 * 2. Die Ausgabestellen-Auswahl zeigte "Lädt…", solange der Katalog nie
 *    geladen wurde -- ebenfalls ohne Ende und ohne Angebot. Das lässt sich
 *    hier prüfen, weil dafür nur die API-Aufrufe blockiert werden.
 *
 * Der Maßstab hier ist nicht "sieht hübsch aus", sondern: **man kommt aus
 * jeder Ansicht wieder heraus, ohne die App neu zu starten.**
 */

test('Die Ausgabestellen-Auswahl bietet ohne Katalog einen Ausweg statt eines endlosen "Lädt…"', async ({
	page,
	context
}) => {
	// Frischer Tab, nie geladener Katalog, kein Netz -- der härteste Fall:
	// ein Gerät, das im Zelt zum ersten Mal in diese Ansicht kommt.
	// Angemeldet sein muss es trotzdem (seit 2026-12-03 führt jede Ansicht
	// ohne Anmeldung zur Anmeldeseite). Bewusst NICHT über die Anmeldeseite:
	// die lädt den Katalog, und dann wäre er nicht mehr "nie geladen".
	// Gültig muss das Token hier nicht sein -- gelesen wird ohne.
	await page.addInitScript(() => {
		localStorage.setItem('prosit-session-user', 'Christoph');
		localStorage.setItem('prosit-session-token', 'e2e-nur-fuer-die-ansichtssperre');
	});
	await page.route('**/menu**', (route) => route.abort());
	await page.route('**/stations**', (route) => route.abort());
	await page.route('**/sitzplan**', (route) => route.abort());
	await page.route('**/categories**', (route) => route.abort());
	await page.goto('/station');

	await expect(page.getByText(/konnten nicht geladen werden/)).toBeVisible({ timeout: 20000 });
	await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();

	const zurueck = page.getByRole('button', { name: 'Zurück zur Anmeldung' });
	await expect(zurueck).toBeVisible();
	await zurueck.click();
	await page.waitForURL((url) => url.pathname === '/', { timeout: 15000 });

	await context.setOffline(false);
});
