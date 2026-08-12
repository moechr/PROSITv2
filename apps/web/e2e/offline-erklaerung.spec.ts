import { expect, test, type Page } from '@playwright/test';

/**
 * Hands-on gewünscht (2026-08-13): "dem bediener ohne internet deutlich an
 * allen stellen gezeigt werden, was das bedeutet. also keine aktuellen werte,
 * etc. aber er dennoch weitermachen kann. das soll an allen stellen erklärt
 * werden."
 *
 * Geprüft wird deshalb nicht nur, DASS ein Hinweis erscheint, sondern dass er
 * in der jeweiligen Ansicht das Richtige sagt -- an der Ausgabestelle etwas
 * anderes als in der Bedienung.
 */

async function anmelden(page: Page, ansicht: 'Bedienung' | 'Ausgabestelle') {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: ansicht });
	await page.getByRole('button', { name: 'Einloggen' }).click();
}

test('Ohne Verbindung erklärt die Bedienung, dass Bestellen weitergeht und welche Zahlen alt sein können', async ({
	page,
	context
}) => {
	await anmelden(page, 'Bedienung');
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: 'Stammtisch' }).click();
	await page.waitForURL(/\/tables\/.+/);

	await context.setOffline(true);

	const hinweis = page.getByText('Verbindung instabil');
	await expect(hinweis).toBeVisible({ timeout: 20000 });
	// Die Kurzfassung steht schon ohne Aufklappen da -- wer nur hochschaut,
	// muss die Lage sofort einordnen können.
	await expect(hinweis).toContainText('Bestellen geht weiter');

	await page.getByRole('button', { name: 'Was heißt das gerade?' }).click();
	await expect(page.getByText('Läuft weiter')).toBeVisible();
	await expect(page.getByText(/wird auf dem Gerät gespeichert/)).toBeVisible();
	await expect(page.getByText('Kann veraltet sein')).toBeVisible();
	await expect(page.getByText('Geht erst wieder mit Verbindung')).toBeVisible();

	// Und wieder zuklappbar -- am Festabend will das niemand dauerhaft im Weg haben.
	await page.getByRole('button', { name: 'Erklärung ausblenden' }).click();
	await expect(page.getByText('Läuft weiter')).toHaveCount(0);

	await context.setOffline(false);
});

test('An der Ausgabestelle sagt derselbe Hinweis etwas anderes -- Fertigmelden geht gerade nicht', async ({
	page,
	context
}) => {
	await anmelden(page, 'Ausgabestelle');
	await page.waitForURL('**/station');
	await page.getByRole('button', { name: 'Theke', exact: true }).click();
	await page.waitForURL(/\/station\/.+/);

	await context.setOffline(true);
	await expect(page.getByText('Verbindung instabil')).toBeVisible({ timeout: 20000 });
	await page.getByRole('button', { name: 'Was heißt das gerade?' }).click();

	// Der Kern für diese Ansicht: die Liste steht, aber Abarbeiten geht nicht
	// durch -- und neue Bestellungen fehlen, statt dass die Liste "leer" wäre.
	await expect(page.getByText(/Fertig markieren/)).toBeVisible();
	await expect(page.getByText(/Neue Bestellungen fehlen/)).toBeVisible();

	await context.setOffline(false);
});
