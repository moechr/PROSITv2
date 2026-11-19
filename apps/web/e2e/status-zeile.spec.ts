import { expect, test } from './fixtures';

/**
 * Statusansicht der Bedienung, umgebaut 2026-11-19 (hands-on: "die bedienung
 * will einfach schnell wissen, was los ist. details sollen aber dennoch immer
 * abgerufen werden können"):
 *  - eine Zeile pro Bestellung: Inhalt kurz, Stand je Ausgabestelle, Geld;
 *  - Kennungen, Wartezeit, Stornieren erst nach dem Aufklappen;
 *  - "Bon suchen" findet die Kennung der Bestellung UND jeder Position.
 */

const TABLE = 'Tisch 4';
const PRODUCTS = ['Spezi 0,5l', 'Bier 0,5l'];

test('Eine Zeile pro Bestellung, Einzelheiten erst auf Antippen, Bon-Suche findet die Position', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('tab', { name: 'Getränke', exact: true }).click();
	for (const p of PRODUCTS) await page.getByRole('button', { name: p, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/, { timeout: 10000 });

	await page.getByRole('button', { name: 'Status öffnen' }).click();

	// Neueste Bestellung steht oben: eingeklappt, ohne Kennungen.
	const karte = page.locator('section.order').first();
	const zeile = karte.locator('.order-summary');
	for (const p of PRODUCTS) await expect(zeile).toContainText(`1× ${p}`, { timeout: 10000 });
	await expect(zeile).toContainText(/· in Arbeit/);
	await expect(zeile).toContainText(/offen/);
	await expect(zeile).toHaveAttribute('aria-expanded', 'false');
	await expect(karte.locator('.line-id')).toHaveCount(0);

	// Antippen: Einzelheiten mit Bestell- und Positionskennungen.
	await zeile.click();
	await expect(zeile).toHaveAttribute('aria-expanded', 'true');
	await expect(karte.locator('.order-kennung')).toHaveText(/^Bestellung #[0-9A-F]{4}$/);
	const kennung = (await karte.locator('.line-id').first().textContent())!.replace('#', '').trim();
	expect(kennung).toMatch(/^[0-9A-F]{4}$/);
	await zeile.click();
	await expect(karte.locator('.line-id')).toHaveCount(0);

	// Bon suchen: kleingeschrieben und mit "#" -- wie man es vom Bon abtippt.
	const suche = page.getByPlaceholder(/Bon-Nr\. suchen/);
	await suche.fill(`#${kennung.toLowerCase()}`);
	await expect(page.locator('section.order')).toHaveCount(1);
	await expect(page.locator('section.order .line-id', { hasText: `#${kennung}` })).toBeVisible();

	await suche.fill('ZZZZ');
	await expect(page.getByText('Kein Bon #ZZZZ gefunden.')).toBeVisible();
});
