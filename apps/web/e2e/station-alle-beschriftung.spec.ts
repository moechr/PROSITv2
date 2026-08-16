import { expect, test } from '@playwright/test';
import { thekeOhneAenderungsfenster } from './thekeFenster.js';

/**
 * Beide Sammelknöpfe der Ausgabe heißen "alle" (hands-on gewünscht,
 * 2026-08-15: "warum sollte alle und alle bons drucken nicht dasselbe links
 * und rechts sein?").
 *
 * Der Bezug steckt in der Zeile, nicht im Knopf: links ist die Zeile ein
 * Tisch, rechts ein Produkt. Zwei verschiedene Wörter für denselben Gedanken
 * ("Alle Bons drucken" vs. "alle") haben eher verwirrt.
 *
 * Damit das nicht mehrdeutig wird -- für Screenreader wie für Tests -- trägt
 * jeder Knopf ein eigenes `aria-label`. Genau das prüft diese Datei: gleiche
 * sichtbare Beschriftung, unterscheidbare Bedeutung.
 */

thekeOhneAenderungsfenster();

const TABLE = 'Tisch 4';
const PRODUCT = 'Spezi 0,5l';

test('Links wie rechts steht "alle" -- unterscheidbar bleiben sie über ihr aria-label', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	// Zwei Einheiten: erst ab zwei erscheint der "alle"-Knopf der Gruppe.
	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('tab', { name: 'Getränke', exact: true }).click();
	for (let i = 0; i < 2; i++) await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/, { timeout: 10000 });

	await page.goto('/station');
	await page.getByRole('button', { name: 'Theke', exact: true }).click();
	await page.waitForURL(/\/station\/.+/);

	// Links: der Tisch-Knopf trägt sichtbar "alle", nicht mehr den langen Satz.
	const tischKnopf = page.locator('.print-all').first();
	await expect(tischKnopf).toBeVisible({ timeout: 15000 });
	await expect(tischKnopf).toHaveText(/alle/);
	await expect(tischKnopf).not.toHaveText(/Alle Bons drucken/);
	await expect(tischKnopf).toHaveAttribute('aria-label', /Alle Bons für .+ drucken/);

	// Rechts: derselbe sichtbare Text, eigenes aria-label.
	const gruppenKnopf = page.locator('.print-all-group').first();
	await expect(gruppenKnopf).toHaveText(/alle/);
	await expect(gruppenKnopf).toHaveAttribute('aria-label', /Alle Bons dieser Position/);

	// Und der eigentliche Zweck des aria-labels: trotz gleicher Aufschrift ist
	// jeder Knopf eindeutig ansprechbar -- hier der EINE für diesen Tisch.
	// (Jeder Tisch mit offenen Bestellungen hat einen eigenen; über alle
	// hinweg sind es entsprechend viele.)
	await expect(page.getByRole('button', { name: `Alle Bons für ${TABLE} drucken`, exact: true })).toHaveCount(1);
});
