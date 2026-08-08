import { expect, test } from '@playwright/test';

/**
 * Deckt das Reihe/Tisch-Schema fürs Massenanlegen von Tischen ab (Ebene 11,
 * hands-on gemeldet, 2026-08-08: "beim vereinsfeest werden z.B. bei den
 * zehner/hunderter stellen die reihen angegeben und die einerstelle ist dann
 * der tisch der reihe... diverse tischnummern nach reihe/tisch schema zu
 * erstellen"). Reihe 90 (bewusst weit weg von den Seed-Tischnummern 1-13,
 * kollisionsfrei über wiederholte Testläufe) mit Tischen 1-3 -> erwartet
 * Tischnummern 901/902/903.
 */

const API_BASE = 'http://localhost:3000';
const ROOM_NAME = `E2E-BulkRaum-${Date.now()}`;

test.afterEach(async ({ request }) => {
	const { rooms } = await request.get(`${API_BASE}/sitzplan`).then((r) => r.json());
	const created = rooms.find((r: { label: string }) => r.label === ROOM_NAME);
	if (created) await request.delete(`${API_BASE}/rooms/${created.id}`);
});

test('Räume & Tische: Tische nach Reihe/Tisch-Schema in einem Rutsch anlegen', async ({ page }) => {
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

	const roomBlock = page.locator('.room-block', { has: page.getByRole('heading', { name: ROOM_NAME }) });
	await roomBlock.getByRole('button', { name: '+ Tische nach Reihen-Schema' }).click();

	await roomBlock.getByLabel('Reihe von').fill('90');
	await roomBlock.getByLabel('Reihe bis').fill('90');
	await roomBlock.getByLabel('Tisch von').fill('1');
	await roomBlock.getByLabel('Tisch bis').fill('3');

	await expect(roomBlock.getByText('3 Tische: 901–903')).toBeVisible();
	await roomBlock.getByRole('button', { name: 'Erzeugen' }).click();

	await expect(roomBlock.getByText('3 Tische angelegt.')).toBeVisible({ timeout: 10000 });
	await expect(roomBlock.getByText('Tisch 901')).toBeVisible();
	await expect(roomBlock.getByText('Tisch 902')).toBeVisible();
	await expect(roomBlock.getByText('Tisch 903')).toBeVisible();

	// Formular bleibt nach "Erzeugen" bewusst offen (nächste Reihe direkt
	// anschließen können) -- erneutes Erzeugen mit überlappendem Bereich
	// (90/1-4): 901-903 schon da, nur 904 neu.
	await roomBlock.getByLabel('Tisch bis').fill('4');
	await roomBlock.getByRole('button', { name: 'Erzeugen' }).click();
	await expect(roomBlock.getByText('1 Tisch angelegt.')).toBeVisible({ timeout: 10000 });
	await expect(roomBlock.getByText(/3 schon vorhanden/)).toBeVisible();
});

/**
 * Regression: "Tisch pro Reihe" war ursprünglich starr auf 1-9 begrenzt
 * (Multiplikator fest ×10), hands-on korrigiert 2026-08-08: "sowas sollte
 * keine Einschränkung sein". Reihe 95 mit 12 Tischen (>9) -- der
 * Multiplikator muss sich automatisch auf ×100 verbreitern (9501..9512
 * statt in Reihe 96 hineinzulaufen).
 */
test('Räume & Tische: mehr als 9 Tische pro Reihe verbreitert die Tischnummer-Formel automatisch', async ({ page }) => {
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

	const roomBlock = page.locator('.room-block', { has: page.getByRole('heading', { name: ROOM_NAME }) });
	await roomBlock.getByRole('button', { name: '+ Tische nach Reihen-Schema' }).click();

	await roomBlock.getByLabel('Reihe von').fill('95');
	await roomBlock.getByLabel('Reihe bis').fill('95');
	await roomBlock.getByLabel('Tisch von').fill('1');
	await roomBlock.getByLabel('Tisch bis').fill('12');

	await expect(roomBlock.getByText('12 Tische: 9501–9512')).toBeVisible();
	await roomBlock.getByRole('button', { name: 'Erzeugen' }).click();

	await expect(roomBlock.getByText('12 Tische angelegt.')).toBeVisible({ timeout: 10000 });
	await expect(roomBlock.getByText('Tisch 9501')).toBeVisible();
	await expect(roomBlock.getByText('Tisch 9512')).toBeVisible();
});
