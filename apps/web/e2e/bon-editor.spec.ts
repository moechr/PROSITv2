import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * Deckt den erweiterten Bon-Editor ab (Migration 0028, hands-on gewünscht
 * 2026-08-13: "gehe als nächstes ... den reichhaltigen bon editor an. es soll
 * auch möglich sein können, die font size zu variieren. was auch immer die
 * bondrucker zulassen").
 *
 * Der Editor ist nur so viel wert wie seine Vorschau: sie läuft über
 * denselben Renderer wie der echte Druck. Geprüft wird deshalb, dass eine
 * Änderung sich in der Vorschau NIEDERSCHLÄGT -- und dass sie gespeichert
 * ein Neuladen übersteht.
 */

const API_BASE = 'http://localhost:3000';

let vorher: Record<string, unknown> | null = null;

test.beforeEach(async ({ request }: { request: APIRequestContext }) => {
	vorher = await request.get(`${API_BASE}/bon-settings`).then((r) => r.json());
});

test.afterEach(async ({ request }: { request: APIRequestContext }) => {
	// Geteilte Dev-Datenbank: den vorgefundenen Stand zurückgeben.
	if (vorher) await request.patch(`${API_BASE}/bon-settings`, { data: vorher });
});

async function zumBonEditor(page: import('@playwright/test').Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.getByRole('link', { name: 'Bon-Layout' }).click();
	await page.waitForURL('**/verwaltung/bon');
	await expect(page.locator('.preview')).not.toBeEmpty({ timeout: 15000 });
}

test('Schriftgröße wirkt sich sichtbar auf die Vorschau aus', async ({ page }) => {
	await zumBonEditor(page);
	const vorschau = page.locator('.preview');
	const vorher = await vorschau.innerText();

	await page.getByLabel('Schriftgröße Artikel').selectOption({ label: 'Sehr groß' });

	// Dieselbe Bestellung, sichtbar breiter gesetzt -- genau das war die Bitte.
	await expect(vorschau).not.toHaveText(vorher, { timeout: 15000 });
	await expect(vorschau).toContainText('C U R R Y W U R S T');
});

test('Papierbreite bestimmt die Länge der Trennlinien', async ({ page }) => {
	// Vorher waren 32 Zeichen fest verdrahtet -- auf einem 80-mm-Drucker eine
	// halbe Linie.
	await zumBonEditor(page);
	const vorschau = page.locator('.preview');
	await expect(vorschau).toContainText('-'.repeat(32));

	await page.getByRole('radio', { name: '80 mm' }).check();
	await expect(vorschau).toContainText('-'.repeat(48), { timeout: 15000 });
});

test('Zeitangaben lassen sich abschalten', async ({ page }) => {
	await zumBonEditor(page);
	const vorschau = page.locator('.preview');
	await expect(vorschau).toContainText('gedruckt');

	await page.getByLabel('Druckzeit anzeigen').uncheck();
	await expect(vorschau).not.toContainText('gedruckt', { timeout: 15000 });
	// Die Bestellzeit hängt an einem eigenen Schalter und bleibt stehen.
	await expect(vorschau).toContainText('bestellt');
});

test('Gespeicherte Layout-Einstellungen überleben ein Neuladen', async ({ page }) => {
	await zumBonEditor(page);

	await page.getByLabel('Schriftgröße Tisch/Bon-Nummer').selectOption({ label: 'Normal' });
	await page.getByRole('radio', { name: 'Schmal' }).check();
	await page.getByRole('button', { name: /Speichern|Gespeichert/ }).click();
	await expect(page.getByRole('button', { name: 'Gespeichert ✓' })).toBeVisible({ timeout: 15000 });

	await page.reload();
	await expect(page.locator('.preview')).not.toBeEmpty({ timeout: 15000 });
	await expect(page.getByLabel('Schriftgröße Tisch/Bon-Nummer')).toHaveValue('1');
	await expect(page.getByRole('radio', { name: 'Schmal' })).toBeChecked();
});
