import { expect, test } from './fixtures';

/**
 * Deckt die Default-Umkehr in LineEditor.svelte ab (hands-on gemeldet,
 * 2026-08-28: "sollte bei der Sonderwunscheingabe default nur ein Artikel
 * abgeändert werden. Alternativ können auch Stückzahlen größer 1
 * gleichermaßen editiert werden."):
 *
 * - Bei mehreren gleichen Einheiten im Warenkorb wirkt eine Sonderwunsch-
 *   Änderung standardmäßig nur auf EINE ab (spaltet sie ab), nicht mehr auf
 *   alle -- ohne dass man dafür etwas ankreuzen müsste.
 * - Bei genau einer Einheit gibt es nichts abzuspalten: dort erscheint
 *   weiterhin der normale Mengen-Stepper, kein irreführender Abspalt-
 *   Hinweis (Regressionsanker für den qty>1-Guard, s. LineEditor.svelte).
 * - Über den Schalter lässt sich weiterhin auf "alle Einheiten ändern"
 *   umstellen.
 *
 * Reiner Warenkorb-Vorgang (vor dem Senden), kein Bill-Cleanup nötig.
 */

const TABLE = 'Tisch 4';
const PRODUCT = 'Bier 0,5l';

test.beforeEach(async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
});

test('Bei mehreren Einheiten spaltet die Sonderwunsch-Änderung standardmäßig nur eine ab', async ({ page }) => {
	// Zweimal antippen -> eine Warenkorbzeile mit qty 2 (addUnit merged, cart.ts).
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();

	const cartLine = page.locator('.cart-line', { hasText: PRODUCT });
	await expect(cartLine.locator('.line-title')).toHaveText(`2× ${PRODUCT}`);

	await page.getByRole('button', { name: `${PRODUCT} bearbeiten` }).click();

	// Default: Schalter an, Abspalt-Hinweis ZUSÄTZLICH zum Stepper (nicht
	// mehr statt ihm, siehe der Test unten -- hands-on gemeldet, 2026-09-01),
	// Button "Für 1 übernehmen".
	await expect(page.getByRole('checkbox')).toBeChecked();
	await expect(page.locator('.split-hint')).toHaveText(
		'1 Einheit wird mit diesen Angaben abgespalten, 1 behalten die bisherigen Angaben.'
	);
	await expect(page.locator('.stepper')).toBeVisible();

	await page.getByLabel('Sonderwunsch').fill('ohne Schaum');
	await page.getByRole('button', { name: 'Für 1 übernehmen' }).click();

	// Ergebnis: zwei getrennte Zeilen -- eine unverändert (1x, kein Sonderwunsch),
	// eine abgespalten (1x, "ohne Schaum") -- statt einer gemeinsamen 2x-Zeile.
	const unchanged = page.locator('.cart-line', { hasText: PRODUCT }).filter({ hasNotText: 'ohne Schaum' });
	const split = page.locator('.cart-line', { hasText: 'ohne Schaum' });
	await expect(unchanged.locator('.line-title')).toHaveText(`1× ${PRODUCT}`);
	await expect(split.locator('.line-title')).toHaveText(`1× ${PRODUCT}`);
	await expect(split.locator('.note')).toHaveText('ohne Schaum');
});

test('Bei genau einer Einheit gibt es keinen Abspalt-Hinweis, sondern den normalen Stepper', async ({ page }) => {
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: `${PRODUCT} bearbeiten` }).click();

	// qty === 1: kein Schalter (Guard "qty > 1"), normaler Stepper, normaler Button.
	await expect(page.getByRole('checkbox')).toHaveCount(0);
	await expect(page.locator('.split-hint')).toHaveCount(0);
	await expect(page.locator('.stepper')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Übernehmen', exact: true })).toBeVisible();
});

test('Der Stepper bleibt bedienbar, auch sobald der Abspalt-Hinweis erscheint (echter Fund, 2026-09-01)', async ({
	page
}) => {
	// Genau der gemeldete Vorgang: Menge 1, dann per + auf 2 hochstellen --
	// vorher schloss der dabei auftauchende Abspalt-Hinweis den Stepper
	// (`{#if showSplitUi}...{:else}`) komplett aus, sodass +/- unter dem
	// eigenen Tap verschwanden.
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: `${PRODUCT} bearbeiten` }).click();

	await expect(page.locator('.split-hint')).toHaveCount(0);
	await expect(page.locator('.stepper')).toBeVisible();

	await page.getByRole('button', { name: 'Mehr' }).click();

	// Der Abspalt-Hinweis kommt jetzt dazu -- der Stepper bleibt trotzdem da
	// UND lässt sich weiter bedienen, nicht nur sichtbar.
	await expect(page.locator('.split-hint')).toBeVisible();
	await expect(page.locator('.stepper')).toBeVisible();
	await expect(page.locator('.value')).toHaveText('2');

	await page.getByRole('button', { name: 'Mehr' }).click();
	await expect(page.locator('.value')).toHaveText('3');
	await expect(page.locator('.split-hint')).toHaveText(
		'1 Einheit wird mit diesen Angaben abgespalten, 2 behalten die bisherigen Angaben.'
	);
});

test('Der Schalter lässt sich auf "alle Einheiten ändern" umstellen', async ({ page }) => {
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: `${PRODUCT} bearbeiten` }).click();

	await page.getByRole('checkbox').uncheck();
	await expect(page.locator('.stepper')).toBeVisible();
	await expect(page.getByText('Ändert alle 2 Einheiten dieser Position.')).toBeVisible();

	await page.getByLabel('Sonderwunsch').fill('extra kalt');
	await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();

	// Beide Einheiten bleiben EINE gemeinsame Zeile, jetzt mit dem Sonderwunsch.
	const cartLine = page.locator('.cart-line', { hasText: PRODUCT });
	await expect(cartLine).toHaveCount(1);
	await expect(cartLine.locator('.line-title')).toHaveText(`2× ${PRODUCT}`);
	await expect(cartLine.locator('.note')).toHaveText('extra kalt');
});
