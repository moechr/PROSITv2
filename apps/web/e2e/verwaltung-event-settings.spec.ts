import { expect, test, type APIRequestContext } from './fixtures';

const API_BASE = 'http://localhost:3000';

/**
 * Den VORGEFUNDENEN Stand merken und exakt wiederherstellen.
 *
 * Vorher endete dieser Test bewusst "im Standardzustand (alle aus)" -- also
 * in einem selbst gewaehlten Wert statt dem angetroffenen. Die
 * Event-Einstellungen sind aber geteilter Zustand: nach jedem e2e-Lauf stand
 * "Unbedruckte Positionen bleiben sichtbar" wieder auf aus, und damit war im
 * manuellen Betrieb das Sicherheitsnetz gegen "Bon kam nie" abgeschaltet
 * (2026-08-12 beim Nachgehen genau dieser Beobachtung gefunden -- derselbe
 * Fehler wie zuvor bei der Drucker-Zuordnung in pos-kasse-abholscheine).
 */
let eventVorher: Record<string, unknown> | null = null;

test.beforeEach(async ({ request }: { request: APIRequestContext }) => {
	eventVorher = await request.get(`${API_BASE}/event`).then((r) => r.json());
});

test.afterEach(async ({ request }: { request: APIRequestContext }) => {
	if (!eventVorher) return;
	const { id, verwaltungPinSet, ...rest } = eventVorher;
	await request.patch(`${API_BASE}/event`, { data: rest });
});

/**
 * Deckt die Verwaltung → Event-Seite ab (Ebene 11, hands-on gemeldet,
 * 2026-08-08: "das sind alles einstellungen die in die verwaltung sollen...
 * die direktabrechnug soll global eingestellt werden können und nicht
 * tischweise"): die vier vormals geräte-lokalen bzw. tischweisen Schalter
 * (Sofortabrechnung, Rückgeld als Trinkgeld, Halte-Pause, Unbedruckte
 * Positionen bleiben sichtbar) lassen sich hier für das ganze Event auf
 * einmal setzen und überleben ein Neuladen der Seite. Der vorgefundene Stand
 * wird danach wiederhergestellt (siehe oben) -- geteilte Dev-DB.
 */

test('Verwaltung Event: die vier globalen Einstellungen speichern und überleben ein Neuladen', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');

	await page.getByRole('link', { name: 'Event' }).click();
	await page.waitForURL('**/verwaltung/event');

	const sofort = page.getByLabel('Sofortabrechnung', { exact: true });
	const tip = page.getByLabel('Rückgeld darf als Trinkgeld verbucht werden');
	const grace = page.getByLabel('Kurze Halte-Pause vor dem Nachrücken');
	const keepUnprinted = page.getByLabel('Unbedruckte Positionen bleiben sichtbar');
	const prepTime = page.getByLabel('Geschätzte Zubereitungsdauer an der Artikel-Kachel zeigen');
	const priceOverride = page.getByLabel('Preis pro Position darf angepasst werden');

	await sofort.check();
	await tip.check();
	await grace.check();
	await keepUnprinted.check();
	await prepTime.check();
	await priceOverride.check();
	await page.locator('form').getByRole('button', { name: 'Speichern' }).click();
	await expect(page.getByText('Gespeichert.')).toBeVisible();

	await page.reload();
	await expect(sofort).toBeChecked();
	await expect(tip).toBeChecked();
	await expect(grace).toBeChecked();
	await expect(keepUnprinted).toBeChecked();
	await expect(prepTime).toBeChecked();
	await expect(priceOverride).toBeChecked();

	// Zurück auf den Standardzustand -- keine Test-Nachlässe in der geteilten Dev-DB.
	await sofort.uncheck();
	await tip.uncheck();
	await grace.uncheck();
	await keepUnprinted.uncheck();
	await prepTime.uncheck();
	await priceOverride.uncheck();
	await page.locator('form').getByRole('button', { name: 'Speichern' }).click();
	await expect(page.getByText('Gespeichert.')).toBeVisible();

	await page.reload();
	await expect(sofort).not.toBeChecked();
	await expect(tip).not.toBeChecked();
	await expect(grace).not.toBeChecked();
	await expect(keepUnprinted).not.toBeChecked();
	await expect(prepTime).not.toBeChecked();
	await expect(priceOverride).not.toBeChecked();
});
