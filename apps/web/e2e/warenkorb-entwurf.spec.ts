import { expect, test, type Page } from './fixtures';
import { stelleTischeSicher } from './testDaten';

/**
 * Befund zur Beschwerde "Artikel im Warenkorb, die ich nicht bestellt habe"
 * (Weihnachtsfeier 2026-12-19): Wer einen Tisch ohne Abschicken verließ, ließ
 * den Warenkorb still auf dem Handy liegen. Öffnete später jemand denselben
 * Tisch, standen die alten Artikel kommentarlos im Warenkorb. Siehe
 * lib/warenkorbEntwurf.ts.
 *
 * Eigene Tische (43, 44), damit nichts mit anderen Specs kollidiert.
 */

const PRODUCT = 'Radler 0,5l';

async function anmeldenUndTischOeffnen(page: Page, tisch: string) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await tischOeffnen(page, tisch);
}

async function tischOeffnen(page: Page, tisch: string) {
	await page.getByRole('tab', { name: 'Festzelt', exact: true }).click();
	await page.getByRole('button', { name: new RegExp(`${tisch}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
}

const warenkorbZahl = (page: Page) => page.getByRole('button', { name: 'Warenkorb' }).locator('.badge');

test.beforeEach(async ({ request }) => {
	await stelleTischeSicher(request, [43, 44]);
});

test('Tisch verlassen fragt nach, verworfen ist beim Wiederöffnen nichts mehr da', async ({ page }) => {
	await anmeldenUndTischOeffnen(page, 'Tisch 43');
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await expect(warenkorbZahl(page)).toHaveText('1');

	// Zurück-Knopf: erst die Rückfrage, "Zurück zum Tisch" bleibt hier.
	await page.getByRole('button', { name: 'Zurück zu den Tischen' }).click();
	const rueckfrage = page.getByTestId('verlassen-rueckfrage');
	await expect(rueckfrage).toBeVisible();
	await rueckfrage.getByRole('button', { name: 'Zurück zum Tisch' }).click();
	await expect(rueckfrage).not.toBeVisible();
	await expect(page).toHaveURL(/\/tables\/.+/);
	await expect(warenkorbZahl(page)).toHaveText('1');

	// Verwerfen: zur Tischliste, und beim Wiederöffnen ist der Warenkorb leer.
	await page.getByRole('button', { name: 'Zurück zu den Tischen' }).click();
	await page.getByTestId('verlassen-rueckfrage').getByRole('button', { name: 'Verwerfen' }).click();
	await page.waitForURL(/\/tables$/);
	await tischOeffnen(page, 'Tisch 43');
	await expect(warenkorbZahl(page)).toHaveCount(0);
	await expect(page.getByTestId('alter-entwurf')).toHaveCount(0);
});

test('ein frischer Entwurf übersteht das Neuladen still, ein alter wird nur angeboten', async ({ page }) => {
	await anmeldenUndTischOeffnen(page, 'Tisch 44');
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await expect(warenkorbZahl(page)).toHaveText('1');

	// Neuladen (Absturz, App neu gestartet): ursprünglicher Zweck, still zurück.
	await page.reload();
	await expect(warenkorbZahl(page)).toHaveText('1');
	await expect(page.getByTestId('alter-entwurf')).toHaveCount(0);

	// Derselbe Entwurf, zwei Stunden alt: nicht mehr still geladen, sondern angeboten.
	await page.evaluate(() => {
		const schluessel = Object.keys(localStorage).find((k) => k.startsWith('prosit-cart-draft-'))!;
		const entwurf = JSON.parse(localStorage.getItem(schluessel)!);
		entwurf.geaendertAm = Date.now() - 2 * 60 * 60_000;
		localStorage.setItem(schluessel, JSON.stringify(entwurf));
	});
	await page.reload();
	const angebot = page.getByTestId('alter-entwurf');
	await expect(angebot).toBeVisible();
	await expect(angebot).toContainText('Angefangener Warenkorb');
	await expect(warenkorbZahl(page)).toHaveCount(0);
	await angebot.getByRole('button', { name: 'Übernehmen' }).click();
	await expect(warenkorbZahl(page)).toHaveText('1');

	// Entwurf einer anderen Person: wird gar nicht erst angeboten.
	await page.evaluate(() => {
		const schluessel = Object.keys(localStorage).find((k) => k.startsWith('prosit-cart-draft-'))!;
		const entwurf = JSON.parse(localStorage.getItem(schluessel)!);
		entwurf.person = 'jemand-anderes';
		localStorage.setItem(schluessel, JSON.stringify(entwurf));
	});
	await page.reload();
	await expect(warenkorbZahl(page)).toHaveCount(0);
	await expect(page.getByTestId('alter-entwurf')).toHaveCount(0);
});
