import { expect, test } from '@playwright/test';

/**
 * Zwei Korrekturen an Räume & Tische, hands-on gemeldet (2026-08-08):
 * (1) Die Fehlermeldung war bei einem Raum mit vielen Tischen aus dem
 * Blickfeld gescrollt (`.error` steht jetzt `position: sticky`, siehe
 * raeume/+page.svelte). (2) "Tisch anlegen" ist jetzt ein Formular ganz oben
 * mit Raum-Auswahl statt pro Raum eingebettet.
 */

const API_BASE = 'http://localhost:3000';
const ROOM_NAME = `E2E-ErrRaum-${Date.now()}`;

test.afterEach(async ({ request }) => {
	const { rooms } = await request.get(`${API_BASE}/sitzplan`).then((r) => r.json());
	const created = rooms.find((r: { label: string }) => r.label === ROOM_NAME);
	if (created) await request.delete(`${API_BASE}/rooms/${created.id}`);
});

test('Räume & Tische: Tisch über das Kopf-Formular mit Raum-Auswahl anlegen', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');

	await page.getByRole('link', { name: 'Räume & Tische' }).click();
	await page.waitForURL('**/verwaltung/raeume');

	await page.getByLabel('Raumname').fill(ROOM_NAME);
	await page.getByRole('button', { name: '+ Raum' }).click();
	await expect(page.getByRole('heading', { name: ROOM_NAME })).toBeVisible({ timeout: 10000 });

	// Das "Tisch anlegen"-Formular sitzt ganz oben, nicht im Raum-Block --
	// Raum explizit über die Auswahl zuordnen.
	await page.getByLabel('Raum', { exact: true }).selectOption({ label: ROOM_NAME });
	await page.getByLabel('Tischnummer', { exact: true }).fill('980');
	await page.getByLabel('Alias', { exact: true }).fill('Teststisch');
	await page.getByRole('button', { name: '+ Tisch', exact: true }).click();

	const roomBlock = page.locator('.room-block', { has: page.getByRole('heading', { name: ROOM_NAME }) });
	await expect(roomBlock.getByText('Tisch 980 · Teststisch')).toBeVisible({ timeout: 10000 });

	// Nochmal dieselbe Tischnummer im selben Raum -> Fehler (409, Nummer
	// vergeben). Sichtbar prüfen, ohne zu scrollen (sticky).
	await page.getByLabel('Tischnummer', { exact: true }).fill('980');
	await page.getByRole('button', { name: '+ Tisch', exact: true }).click();
	await expect(page.getByText('Diese Tischnummer ist schon vergeben.')).toBeVisible({ timeout: 10000 });
});
