import { expect, test, type APIRequestContext, type Page } from './fixtures';
import { stelleTischeSicher } from './testDaten';

/**
 * Feedback Weihnachtsfeier 2026-12-19: Bedienungen gingen zum nächsten Tisch
 * und bestellten versehentlich weiter auf den alten, weil die App nach dem
 * Abschicken auf dem gerade abgeschlossenen Tisch stehen blieb. Seit
 * Migration 0057 springt sie zurück zur Tischauswahl (Event-Einstellung
 * `returnToTablesAfterOrder`, Default an) -- ohne Sofortabrechnung nach dem
 * Abschicken, mit Sofortabrechnung nach dem Abkassieren.
 *
 * Die übrige Suite läuft mit ausgeschaltetem Rücksprung (fixtures.ts), weil
 * sie nach dem Senden die Tischseite selbst prüft. Hier wird er deshalb für
 * jeden Test eingeschaltet und danach wieder aus.
 *
 * Eigene Tische (41, 42), damit offene/bezahlte Positionen keiner Zahl-Spec
 * ins Gehege kommen.
 */

const API_BASE = 'http://localhost:3000';
const PRODUCT = 'Radler 0,5l';

async function setzeEvent(request: APIRequestContext, felder: Record<string, unknown>) {
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	const res = await request.patch(`${API_BASE}/event`, { data: { ...event, ...felder } });
	expect(res.ok()).toBe(true);
}

async function anmeldenUndTischOeffnen(page: Page, tisch: string) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('tab', { name: 'Festzelt', exact: true }).click();
	await page.getByRole('button', { name: new RegExp(`${tisch}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
}

async function bestellen(page: Page) {
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
}

test.beforeEach(async ({ request }) => {
	await stelleTischeSicher(request, [41, 42]);
});

test.afterEach(async ({ request }) => {
	await setzeEvent(request, { returnToTablesAfterOrder: false, sofortabrechnungEnabled: false });
});

test('springt nach dem Abschicken zurück zur Tischliste und bestätigt den Tisch', async ({ page, request }) => {
	await setzeEvent(request, { returnToTablesAfterOrder: true, sofortabrechnungEnabled: false });
	await anmeldenUndTischOeffnen(page, 'Tisch 41');
	await bestellen(page);

	await page.waitForURL(/\/tables$/);
	const hinweis = page.getByTestId('abschluss-hinweis');
	await expect(hinweis).toBeVisible();
	await expect(hinweis).toContainText('Abgeschickt');
	await expect(hinweis).toContainText('Tisch 41');
	// Geht von selbst wieder weg.
	await expect(hinweis).not.toBeVisible({ timeout: 8000 });
});

test('Sofortabrechnung: erst kassieren, dann zurück zur Tischliste', async ({ page, request }) => {
	await setzeEvent(request, { returnToTablesAfterOrder: true, sofortabrechnungEnabled: true });
	await anmeldenUndTischOeffnen(page, 'Tisch 42');
	await bestellen(page);

	// Noch am Tisch: Der Zahldialog geht auf, zurück geht es erst danach.
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).toBeVisible({ timeout: 10000 });
	await expect(page).toHaveURL(/\/tables\/.+/);
	await expect(page.locator('.line-tap', { hasText: PRODUCT }).last()).toBeVisible({ timeout: 10000 });
	await page.locator('.total').click();
	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();

	await page.waitForURL(/\/tables$/);
	await expect(page.getByTestId('abschluss-hinweis')).toContainText('Kassiert');
});

test('ausgeschaltet bleibt die App wie bisher am Tisch', async ({ page, request }) => {
	await setzeEvent(request, { returnToTablesAfterOrder: false, sofortabrechnungEnabled: false });
	await anmeldenUndTischOeffnen(page, 'Tisch 41');
	await bestellen(page);

	await expect(page.getByText('Gerade abgeschickt')).toBeVisible({ timeout: 10000 });
	await expect(page).toHaveURL(/\/tables\/.+/);
});
