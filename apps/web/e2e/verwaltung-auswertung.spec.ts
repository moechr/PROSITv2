import { expect, test } from './fixtures';
import { stelleTischSicher } from './testDaten.js';

/**
 * Deckt den neuen Auswertungen-Reiter ab (Ebene 11, hands-on gemeldet,
 * 2026-08-08: "ich möchte in Prosit auf wunsch auswertungen machen
 * können... das kann in der verwaltungsseite in einem eigenen reiter
 * sein"): eine Bestellung aufgeben und bezahlen, dann prüfen, dass sie in
 * der Auswertung tatsächlich auftaucht -- der eigentliche Nachweis, dass
 * die neuen Aggregations-Routen wirklich mit echten Bestell-/Zahlungsdaten
 * zusammenspielen, nicht nur mit der isolierten Testdatenbank aus
 * buildReportSummary.test.ts. "Tisch 16"/Festzelt, "Wasser 0,5l" (Theke,
 * unbegrenzter Bestand -- kein Risiko, durch wiederholte Testläufe
 * auszuverkaufen).
 */

const TABLE = 'Tisch 16';
const PRODUCT = 'Wasser 0,5l';

// Der Seed legt nur Festzelt 1-6 und Biergarten 10-13 an -- diese Nummer
// gehört bewusst nicht dazu (siehe testDaten.ts), also selbst anlegen.
test.beforeEach(async ({ request }) => {
	await stelleTischSicher(request, 16);
});

test('Auswertung: eine bezahlte Bestellung taucht in Mengen/Erlös/Kasseneingängen auf', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	// Festzelt ist der Default-Tab, kein Raumwechsel nötig.
	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);

	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/, { timeout: 10000 });

	await page.getByRole('button', { name: /^Bezahlen/ }).click();
	const line = page.locator('.line-tap', { hasText: PRODUCT }).last();
	await expect(line).toBeVisible({ timeout: 10000 });
	await page.locator('.total').click();
	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).not.toBeVisible();

	// Ansicht wechseln statt neu einloggen -- funktioniert ohne erneute
	// Anmeldung (SettingsSheet.svelte), gleiche Session.
	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('link', { name: 'Verwaltung' }).click();
	await page.waitForURL('**/verwaltung');
	await page.getByRole('link', { name: 'Auswertung' }).click();
	await page.waitForURL('**/verwaltung/auswertung');

	const mengenSection = page.locator('section', { has: page.getByRole('heading', { name: 'Mengen', exact: true }) });
	await expect(mengenSection.getByRole('row', { name: new RegExp(PRODUCT) })).toBeVisible({ timeout: 10000 });

	// Nach Bereich gruppiert: erst Kategorie, umschaltbar auf Ausgabestelle,
	// und jeder Bereich lässt sich zuklappen.
	await expect(mengenSection.getByRole('button', { name: /^›?\s*Getränke/ })).toBeVisible();
	await page.getByRole('group', { name: 'Gruppieren nach' }).getByRole('button', { name: 'Ausgabestelle' }).click();
	const theke = mengenSection.getByRole('button', { name: /Theke.*×/ });
	await theke.click();
	await expect(mengenSection.getByRole('row', { name: new RegExp(PRODUCT) })).toHaveCount(0);
	await theke.click();
	await expect(mengenSection.getByRole('row', { name: new RegExp(PRODUCT) })).toBeVisible();

	const kasseSection = page.locator('section', { has: page.getByRole('heading', { name: 'Kasseneingänge pro Bedienung', exact: true }) });
	await expect(kasseSection.getByRole('row', { name: /Christoph/ })).toBeVisible();

	// Erlös pro Produkt steckt hinter <details> -- erst aufklappen.
	const erloesSection = page.locator('section', { has: page.getByRole('heading', { name: 'Erlöse', exact: true }) });
	await erloesSection.locator('summary', { hasText: 'Erlös pro Artikel' }).click();
	await expect(erloesSection.getByRole('row', { name: new RegExp(PRODUCT) })).toBeVisible();
});
