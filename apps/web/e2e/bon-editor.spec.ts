import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * Deckt den Bon-Editor als Baukasten ab (Migration 0029, hands-on gewünscht
 * 2026-08-13: "ein fenster bei dem ich die einzelnen bausteine
 * zusammenklicken kann und dann eine vorschau gezeigt wird, wie der fertige
 * bon aussieht").
 *
 * Der Editor ist nur so viel wert wie seine Vorschau -- die läuft über
 * denselben Renderer wie der echte Druck. Geprüft wird deshalb durchgehend
 * die WIRKUNG in der Vorschau, nicht das Vorhandensein von Bedienelementen.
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

test('Der Editor beginnt mit dem Bon, der gerade gedruckt wird -- nicht mit einem leeren Blatt', async ({ page }) => {
	await zumBonEditor(page);
	// Tisch, Artikel, Preis, Kennung, Zeiten: die tatsächlich wirksame Liste.
	await expect(page.locator('.block')).not.toHaveCount(0);
	await expect(page.locator('.blocks')).toContainText('Tisch / Bon-Nummer');
	await expect(page.locator('.blocks')).toContainText('Artikel');
});

test('Ein Baustein nach oben schieben ändert die Reihenfolge auf dem Bon', async ({ page }) => {
	await zumBonEditor(page);
	const vorschau = page.locator('.preview');
	const artikelZeile = /Currywurst/;
	const tischZeile = /TISCH/;

	const vorherText = await vorschau.innerText();
	expect(vorherText.search(tischZeile)).toBeLessThan(vorherText.search(artikelZeile));

	// Den Artikel-Baustein an den Anfang holen.
	const artikelBlock = page.locator('.block', { hasText: 'Artikel' }).first();
	await artikelBlock.getByRole('button', { name: 'Nach oben' }).click();
	await artikelBlock.getByRole('button', { name: 'Nach oben' }).click();
	await page.waitForTimeout(600);

	const nachher = await vorschau.innerText();
	expect(nachher.search(artikelZeile), 'Reihenfolge hat sich nicht geändert').toBeLessThan(nachher.search(tischZeile));
});

test('Ein Baustein lässt sich entfernen und ein neuer hinzufügen', async ({ page }) => {
	await zumBonEditor(page);
	const vorschau = page.locator('.preview');
	await expect(vorschau).toContainText('gedruckt');

	// Druckzeit weg.
	await page.locator('.block', { hasText: 'Druckzeit' }).first().getByRole('button', { name: 'Entfernen' }).click();
	await expect(vorschau).not.toContainText('gedruckt', { timeout: 15000 });

	// Freien Text hinzufügen und beschriften.
	// Genau das Auswahlfeld unten, nicht die Bausteine selbst -- deren
	// Kopfzeilen tragen ebenfalls das Wort.
	await page.locator('#neuer-baustein').selectOption('text');
	await page.getByRole('button', { name: 'Baustein hinzufügen' }).click();
	const neuerBlock = page.locator('.block', { hasText: 'Freier Text' }).last();
	await neuerBlock.getByLabel('Text des Bausteins').fill('Guten Appetit!');
	await expect(vorschau).toContainText('Guten Appetit!', { timeout: 15000 });
});

test('Größe und Ausrichtung wirken je Baustein', async ({ page }) => {
	await zumBonEditor(page);
	const vorschau = page.locator('.preview');

	const artikelBlock = page.locator('.block', { hasText: 'Artikel' }).first();
	await artikelBlock.getByLabel('Größe').selectOption('3');

	// Die Vorschau stellt große Schrift gesperrt dar -- so wird sichtbar, wie
	// breit die Zeile auf dem Papier wird.
	await expect(vorschau).toContainText('C U R R Y W U R S T', { timeout: 15000 });
});

test('Der zusammengeklickte Bon überlebt Speichern und Neuladen', async ({ page }) => {
	await zumBonEditor(page);

	await page.locator('.block', { hasText: 'Bestellzeit' }).first().getByRole('button', { name: 'Entfernen' }).click();
	const vorherAnzahl = await page.locator('.block').count();

	await page.getByRole('button', { name: /Speichern|Gespeichert/ }).click();
	await expect(page.getByRole('button', { name: 'Gespeichert ✓' })).toBeVisible({ timeout: 15000 });

	await page.reload();
	await expect(page.locator('.preview')).not.toBeEmpty({ timeout: 15000 });
	await expect(page.locator('.block')).toHaveCount(vorherAnzahl);
	await expect(page.locator('.blocks')).not.toContainText('Bestellzeit');
});

test('Papierbreite bestimmt weiterhin die Länge der Trennlinien', async ({ page }) => {
	// Papier und Schrift beschreiben das GERÄT und bleiben eigene Felder --
	// sie gehören nicht in die Bausteinliste.
	await zumBonEditor(page);
	const vorschau = page.locator('.preview');
	await expect(vorschau).toContainText('-'.repeat(32));

	await page.getByRole('radio', { name: '80 mm' }).check();
	await expect(vorschau).toContainText('-'.repeat(48), { timeout: 15000 });
});
