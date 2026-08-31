import { expect, test, type Page } from '@playwright/test';

/**
 * Erzeugt die Bilder für docs/handbuch-benutzer.md.
 *
 * Prüft nichts -- fotografiert nur. Die `expect`-Aufrufe hier sind
 * ausschließlich Wartepunkte: ein Bild von einer halb geladenen Seite wäre
 * schlimmer als keins.
 *
 * WICHTIG: Dieser Lauf arbeitet auf derselben Datenbank wie alles andere.
 * Er darf deshalb nichts speichern, was den vorgefundenen Stand ändert --
 * keine Einstellung sichern, keine Bestellung bezahlen. Wo für ein Bild
 * etwas eingestellt werden muss (Bon-Editor), bleibt es unges­peichert; die
 * Vorschau zeigt es trotzdem.
 */

const BILDER = '../../docs/bilder';

async function anmelden(page: Page, person: string, ansicht: string) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: person });
	await page.getByLabel('Ansicht').selectOption({ label: ansicht });
}

test('01 Anmeldung', async ({ page }) => {
	await anmelden(page, 'Christoph', 'Bedienung');
	await page.screenshot({ path: `${BILDER}/01-anmeldung.png` });
});

test('02 Tischauswahl', async ({ page }) => {
	await anmelden(page, 'Christoph', 'Bedienung');
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await expect(page.locator('.table-row').first()).toBeVisible({ timeout: 15000 });
	await page.screenshot({ path: `${BILDER}/02-tischauswahl.png` });
});

test('03 Bestellen am Tisch', async ({ page }) => {
	await anmelden(page, 'Christoph', 'Bedienung');
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('tab', { name: 'Biergarten', exact: true }).click();
	await page.getByRole('button', { name: 'Tisch 10' }).click();
	await page.waitForURL(/\/tables\/.+/);
	await expect(page.getByRole('button', { name: 'Bier 0,5l', exact: true })).toBeVisible({ timeout: 15000 });
	await page.screenshot({ path: `${BILDER}/03-speisekarte.png` });

	// Warenkorb mit Inhalt -- ohne zu senden.
	await page.getByRole('button', { name: 'Bier 0,5l', exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.waitForTimeout(400);
	await page.screenshot({ path: `${BILDER}/04-warenkorb.png` });
});

test('05 Meine Bestellungen', async ({ page }) => {
	await anmelden(page, 'Christoph', 'Bedienung');
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.goto('/my-orders');
	await page.waitForTimeout(1200);
	await page.screenshot({ path: `${BILDER}/05-meine-bestellungen.png` });
});

test('06 Ausgabestelle', async ({ page }) => {
	await anmelden(page, 'Heino', 'Ausgabestelle');
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/station');
	await expect(page.getByRole('button', { name: 'Theke', exact: true })).toBeVisible({ timeout: 15000 });
	await page.screenshot({ path: `${BILDER}/06-stationswahl.png` });

	await page.getByRole('button', { name: 'Theke', exact: true }).click();
	await page.waitForURL(/\/station\/.+/);
	await page.waitForTimeout(1200);
	await page.screenshot({ path: `${BILDER}/07-ausgabe.png` });
});

test('08 Ausgabe auf dem Handy', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await anmelden(page, 'Heino', 'Ausgabestelle');
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/station');
	await page.getByRole('button', { name: 'Theke', exact: true }).click();
	await page.waitForURL(/\/station\/.+/);
	await expect(page.locator('.columns section').first()).toBeVisible({ timeout: 15000 });
	await page.waitForTimeout(800);
	await page.screenshot({ path: `${BILDER}/08-ausgabe-handy.png` });
});

test('09 POS-Kasse', async ({ page }) => {
	await anmelden(page, 'Christoph', 'Verwaltung');
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.goto('/kasse');
	await page.waitForTimeout(1500);
	await page.screenshot({ path: `${BILDER}/09-kasse.png` });
});

test('10 Verwaltung', async ({ page }) => {
	await anmelden(page, 'Christoph', 'Verwaltung');
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.waitForTimeout(1200);
	await page.screenshot({ path: `${BILDER}/10-verwaltung.png` });
});

test('11 Bon-Editor mit Vorschau', async ({ page }) => {
	await anmelden(page, 'Christoph', 'Verwaltung');
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.getByRole('link', { name: 'Bon-Layout' }).click();
	await page.waitForURL('**/verwaltung/bon');
	await expect(page.locator('.preview')).not.toBeEmpty({ timeout: 15000 });
	await page.waitForTimeout(600);
	await page.screenshot({ path: `${BILDER}/11-bon-editor.png` });

	// Die Vorschau allein, mit allem eingeschaltet, was es gibt --
	// ausdrücklich OHNE zu speichern.
	const artikel = page.locator('.block', { hasText: 'Artikel' }).first();
	await artikel.getByLabel('Unterstrichen').selectOption('2');
	await artikel.getByRole('checkbox', { name: 'Invers' }).check();
	await page.locator('.block', { hasText: 'Tisch / Bon-Nummer' }).first().getByLabel('Größe').selectOption('3');
	await page.locator('#neuer-baustein').selectOption('qr');
	await page.getByRole('button', { name: 'Baustein hinzufügen' }).click();
	await expect(page.locator('.preview .zeile.code')).toBeVisible({ timeout: 15000 });
	await page.waitForTimeout(600);
	await page.locator('.preview').screenshot({ path: `${BILDER}/12-bon-vorschau.png` });
});

test('13 Geräte', async ({ page }) => {
	await anmelden(page, 'Christoph', 'Verwaltung');
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.goto('/verwaltung/geraete');
	await page.waitForTimeout(1500);
	await page.screenshot({ path: `${BILDER}/13-geraete.png` });
});

test('13b Drucker', async ({ page }) => {
	// Eigener Reiter, nicht dasselbe wie "Geräte": hier steht die Technik am
	// Papier, dort die Bediengeräte im Saal.
	await anmelden(page, 'Christoph', 'Verwaltung');
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.getByRole('link', { name: 'Drucker' }).click();
	await page.waitForTimeout(1800);
	await page.screenshot({ path: `${BILDER}/13b-drucker.png` });
});

test('14 Speisekarte in der Verwaltung', async ({ page }) => {
	await anmelden(page, 'Christoph', 'Verwaltung');
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.goto('/verwaltung/speisekarte');
	await page.waitForTimeout(1500);
	await page.screenshot({ path: `${BILDER}/14-speisekarte-verwaltung.png` });
});

test('15 Ohne Netz', async ({ page, context }) => {
	// Der Offline-Zustand, wie ihn die Bedienung sieht. Im Dev-Server gibt es
	// keinen Service Worker -- die Seite muss deshalb GELADEN sein, bevor das
	// Netz weggenommen wird.
	await anmelden(page, 'Christoph', 'Bedienung');
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await expect(page.locator('.table-row').first()).toBeVisible({ timeout: 15000 });

	await context.setOffline(true);
	await page.waitForTimeout(2500);
	await page.screenshot({ path: `${BILDER}/15-offline.png` });
	await context.setOffline(false);
});
