import { expect, test, type APIRequestContext } from './fixtures';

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
	// Die Tests gehen vom klassischen Tischbon aus (Tisch, Linie, Artikel, Preis,
	// Zeiten). Der Standard ist seit 2026-12-04 der kompakte Arbeitsbon -- das
	// Ausgangslayout wird deshalb hier gesetzt, statt vom Zufall der Datenbank
	// abzuhängen. afterEach gibt den vorgefundenen Stand zurück.
	const b = (typ: string, extra: Record<string, unknown> = {}) => ({ typ, groesse: 1, fett: false, ausrichtung: 'left', ...extra });
	await request.patch(`${API_BASE}/bon-settings`, {
		data: {
			...vorher,
			blocks: [
				b('tisch', { groesse: 2, fett: true, ausrichtung: 'center' }),
				b('linie'),
				b('artikel', { fett: true }),
				b('anmerkung'),
				b('preis'),
				b('kennung'),
				b('bestellzeit'),
				b('druckzeit')
			]
		}
	});
});

test.afterEach(async ({ request }: { request: APIRequestContext }) => {
	// Geteilte Dev-Datenbank: den vorgefundenen Stand zurückgeben.
	if (vorher) await request.patch(`${API_BASE}/bon-settings`, { data: vorher });
});

async function zumBonEditor(page: import('@playwright/test').Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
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

/** Position einer Zeile in der Vorschau -- die Vorschau ist eine Zeilenliste, kein Textblock. */
async function zeilenNummer(page: import('@playwright/test').Page, inhalt: string): Promise<number> {
	const texte = await page.locator('.preview .zeile').allInnerTexts();
	return texte.findIndex((z) => z.includes(inhalt));
}

test('Ein Baustein nach oben schieben ändert die Reihenfolge auf dem Bon', async ({ page }) => {
	await zumBonEditor(page);

	expect(await zeilenNummer(page, 'Tisch 7')).toBeLessThan(await zeilenNummer(page, 'Currywurst'));

	// Den Artikel-Baustein an den Anfang holen.
	const artikelBlock = page.locator('.block', { hasText: 'Artikel' }).first();
	await artikelBlock.getByRole('button', { name: 'Nach oben' }).click();
	await artikelBlock.getByRole('button', { name: 'Nach oben' }).click();
	await page.waitForTimeout(800);

	expect(await zeilenNummer(page, 'Currywurst'), 'Reihenfolge hat sich nicht geändert').toBeLessThan(
		await zeilenNummer(page, 'Tisch 7')
	);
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

test('Größe und Ausrichtung wirken je Baustein und sind in der Vorschau zu sehen', async ({ page }) => {
	// Die Vorschau ist seit 2026-08-14 eine echte Darstellung (Papierstreifen
	// mit richtigen Größen), keine Textskizze mit Sternchen mehr -- geprüft
	// wird deshalb die Darstellung der Zeile, nicht ein Textmuster.
	await zumBonEditor(page);
	const artikelZeile = page.locator('.preview .zeile', { hasText: 'Currywurst' });
	await expect(artikelZeile).not.toHaveClass(/sehr-gross/);

	const artikelBlock = page.locator('.block', { hasText: 'Artikel' }).first();
	await artikelBlock.getByLabel('Größe').selectOption('3');
	await expect(artikelZeile).toHaveClass(/sehr-gross/, { timeout: 15000 });

	await artikelBlock.getByLabel('Ausrichtung').selectOption('center');
	await expect(artikelZeile).toHaveCSS('text-align', 'center', { timeout: 15000 });
});

test('Unterstreichen, Invers und Doppeldruck wirken je Baustein', async ({ page }) => {
	// Hands-on gewünscht 2026-08-14: "es sollen sämtliche gängige escpos
	// formatierungen möglich sein". Geprüft wird die Wirkung in der Vorschau --
	// dieselbe Kette, die auch die Bytes für den Drucker baut.
	await zumBonEditor(page);
	const artikelZeile = page.locator('.preview .zeile', { hasText: 'Currywurst' });
	await expect(artikelZeile).not.toHaveClass(/invers/);

	const artikelBlock = page.locator('.block', { hasText: 'Artikel' }).first();
	await artikelBlock.getByLabel('Unterstrichen').selectOption('2');
	await expect(artikelZeile).toHaveClass(/dick-unterstrichen/, { timeout: 15000 });

	await artikelBlock.getByRole('checkbox', { name: 'Invers' }).check();
	await expect(artikelZeile).toHaveClass(/invers/, { timeout: 15000 });

	await artikelBlock.getByRole('checkbox', { name: 'Doppeldruck' }).check();
	await expect(artikelZeile).toHaveClass(/doppelt/, { timeout: 15000 });
});

test('Ein QR-Code lässt sich hinzufügen und verschlüsselt ohne Zutun die Bon-Kennung', async ({ page }) => {
	// Der Fall, für den ein Code auf einem Bon überhaupt Sinn ergibt:
	// Abholschein einscannen statt Nummer abtippen.
	await zumBonEditor(page);
	await page.locator('#neuer-baustein').selectOption('qr');
	await page.getByRole('button', { name: 'Baustein hinzufügen' }).click();

	const codeZeile = page.locator('.preview .zeile.code');
	await expect(codeZeile).toBeVisible({ timeout: 15000 });
	await expect(codeZeile).toContainText('QR-Code');
	// Die Beispiel-Kennung aus der Vorschau, ohne dass etwas eingetragen wurde.
	await expect(codeZeile).toContainText('A3F2');

	// Ein eigener Text ersetzt die Kennung.
	await page.locator('.block', { hasText: 'QR-Code' }).last().getByLabel('Inhalt des Codes').fill('https://beispiel.test');
	await expect(codeZeile).toContainText('https://beispiel.test', { timeout: 15000 });
});

test('Der zusammengeklickte Bon überlebt Speichern und Neuladen', async ({ page }) => {
	await zumBonEditor(page);

	await page.locator('.block', { hasText: 'Bestellzeit' }).first().getByRole('button', { name: 'Entfernen' }).click();
	const vorherAnzahl = await page.locator('.block').count();

	// Zwei Knöpfe heißen inzwischen "Speichern": der im Formular und der
	// in der Speicher-Leiste (SpeicherLeiste.svelte, 2026-08-16). Das
	// Formular ist eindeutig.
	await page.locator('form').getByRole('button', { name: /Speichern|Gespeichert/ }).click();
	await expect(page.locator('form').getByRole('button', { name: 'Gespeichert ✓' })).toBeVisible({ timeout: 15000 });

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

/**
 * Eigene Zettel für den Direktverkauf (Migration 0048, hands-on: "der dv bon
 * soll ein eigenes layout bekommen. ist auch ein ganz anderer bon typ" -- auf
 * Rückfrage: Arbeitsbon UND Abholschein, Sammelzettel konfigurierbar).
 */
test('Direktverkauf hat eigene Zettel -- jeder mit seiner eigenen Vorschau', async ({ page }) => {
	await zumBonEditor(page);
	const vorschau = page.locator('.preview');
	await expect(vorschau).toContainText('Tisch 7');

	await page.getByRole('radio', { name: 'DV-Arbeitsbon' }).click();
	await expect(vorschau).toContainText('DIREKTVERKAUF');
	await expect(vorschau).toContainText('DV-9013');
	await expect(vorschau).not.toContainText('Tisch 7');

	await page.getByRole('radio', { name: 'DV-Abholschein' }).click();
	await expect(vorschau).toContainText('Summe');
	await expect(vorschau).toContainText('Abholnummer');

	// Zurück: der Tischbon ist unverändert da.
	await page.getByRole('radio', { name: 'Tischbon' }).click();
	await expect(vorschau).toContainText('Tisch 7');
	await expect(vorschau).not.toContainText('DIREKTVERKAUF');
});

test('Sammelzettel und DV-Layout überleben Speichern und Neuladen -- ohne den Tischbon anzufassen', async ({ page }) => {
	await zumBonEditor(page);
	const tischBausteine = await page.locator('.block').count();

	await page.getByRole('radio', { name: 'DV-Arbeitsbon' }).click();
	await page.getByLabel('Ein Sammelzettel je Bestellung und Ausgabestelle').check();
	await expect(page.locator('.preview')).toContainText('2x Bratwurst');
	await expect(page.locator('.preview')).toContainText('3 Teile');
	await page.locator('.block', { hasText: 'Anzahl Teile' }).getByRole('button', { name: 'Entfernen' }).click();
	await expect(page.locator('.preview')).not.toContainText('3 Teile');

	await page.locator('form').getByRole('button', { name: /Speichern|Gespeichert/ }).click();
	await expect(page.locator('form').getByRole('button', { name: 'Gespeichert ✓' })).toBeVisible({ timeout: 15000 });

	await page.reload();
	await expect(page.locator('.preview')).not.toBeEmpty({ timeout: 15000 });
	// Nach dem Neuladen steht der Editor wieder auf dem Tischbon -- der ist
	// unverändert, obwohl im selben Formular gespeichert wurde.
	await expect(page.locator('.block')).toHaveCount(tischBausteine);

	await page.getByRole('radio', { name: 'DV-Arbeitsbon' }).click();
	await expect(page.getByLabel('Ein Sammelzettel je Bestellung und Ausgabestelle')).toBeChecked();
	await expect(page.locator('.preview')).toContainText('2x Bratwurst');
	await expect(page.locator('.preview')).not.toContainText('3 Teile');
	await expect(page.locator('.blocks')).not.toContainText('Anzahl Teile');
});
