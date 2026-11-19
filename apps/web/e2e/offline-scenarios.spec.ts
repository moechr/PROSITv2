import { expect, test, type Page } from './fixtures';

/**
 * Direkte Antwort auf einen realen Nutzerbericht: "wenn das WLAN wegbricht
 * kann ich die Tische nicht mehr öffnen und auch meine Bestellungen nicht
 * mehr antippen." Nutzt Playwrights `context.setOffline()` statt eines
 * simulierten Fehlers, um echte Netzwerk-Abwesenheit nachzubilden.
 */

const TABLE = 'Stammtisch';
const PRODUCT = 'Bier 0,5l';

async function loginAsBedienung(page: Page, name: string) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: name });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
}

test('Navigation zu einer in dieser Sitzung noch nie besuchten Route funktioniert nach einem WLAN-Abbruch', async ({
	page,
	context
}) => {
	await loginAsBedienung(page, 'Christoph');
	// Bewusst NICHT vorher Tisch oder "Meine Bestellungen" geöffnet -- genau
	// der gemeldete Fall. root +layout.svelte lädt den Routen-Code beider
	// Ziele per preloadCode() schon beim App-Start vor, unabhängig davon,
	// was zuerst angeklickt wird.
	await page.waitForTimeout(800); // Zeit fürs Vorladen im Hintergrund

	await context.setOffline(true);

	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	await expect(page.getByText('Internal Error')).not.toBeVisible();
	await expect(page.getByRole('button', { name: PRODUCT, exact: true })).toBeVisible();

	// Kein Bottom-Nav mehr -- der Weg zum tischübergreifenden Verlauf führt
	// jetzt über den Status-Knopf dieses Tisches (siehe
	// tables/[id]/+page.svelte).
	await page.getByRole('button', { name: 'Status öffnen' }).click();
	await page.getByRole('link', { name: 'Alle Bestellungen ansehen' }).click();
	await page.waitForURL(/\/my-orders/);
	await expect(page.getByText('Internal Error')).not.toBeVisible();

	await context.setOffline(false);
});

test('Bestellung bleibt während eines WLAN-Abbruchs sendbar (Outbox) und wird nach Rückkehr automatisch bestätigt', async ({
	page,
	context
}) => {
	await loginAsBedienung(page, 'Christoph');
	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.waitForTimeout(300);

	await context.setOffline(true);

	// Outbox-Prinzip (Ebene 1): das lokale Schreiben nach IndexedDB und damit
	// das Schließen des Warenkorbs hängt an keiner Stelle vom Netz ab.
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	await expect(page.getByText('wird gesendet', { exact: true })).toBeVisible();

	await context.setOffline(false);

	// online-Event triggert sofortiges Retry (kein Warten auf Backoff-Timer),
	// danach räumt die Outbox eine bestätigte Bestellung nach 2s automatisch weg.
	await expect(page.getByText('bestätigt')).toBeVisible({ timeout: 10000 });
	await expect(page.getByText('wird gesendet')).not.toBeVisible({ timeout: 5000 });
});

test('Verbindungs-Warnung erscheint auch dann, wenn navigator.onLine fälschlich "online" bleibt (der gemeldete iPhone-Fall)', async ({
	page
}) => {
	// context.setOffline() kappt auch navigator.onLine korrekt (jedenfalls in
	// Chromium) -- genau das war laut Nutzerbericht auf dem echten iPhone
	// NICHT der Fall (WLAN-Interface bleibt "verbunden", der Server ist aber
	// nicht erreichbar). Nachgebildet, indem gezielt nur /events blockiert
	// wird, ohne den Rest des Netzwerks anzufassen -- navigator.onLine bleibt
	// dabei unberührt, die SSE-Verbindung bricht trotzdem weg.
	await loginAsBedienung(page, 'Christoph');

	const onLineBeforeBlock = await page.evaluate(() => navigator.onLine);
	expect(onLineBeforeBlock).toBe(true);

	// Muster mit Stern: die SSE-Adresse traegt seit der Geraete-Uebersicht
	// Parameter (?deviceId=...&role=...), '**/events' passt dann nicht mehr.
	await page.route('**/events*', (route) => route.abort());
	// Erzwingt einen Reconnect-Versuch der schon laufenden SSE-Verbindung,
	// statt auf den nächsten zufälligen Verbindungsabbruch zu warten.
	await page.evaluate(() => window.dispatchEvent(new Event('online')));

	// Gestaffelt seit 2026-08-30 (hands-on gewünscht): Ein Aussetzer meldet
	// sich SOFORT am orangen Ampelpunkt, aber noch nicht als Streifen -- der
	// beanspruchte Platz und schob im Startbildschirm-Modus die Bedienleiste
	// aus dem Bild. Erst wenn die Störung anhält, kommt er dazu.
	await expect(page.locator('.status-notch.instabil').first()).toBeVisible({ timeout: 10000 });
	await expect(page.getByText('Verbindung instabil')).toHaveCount(0);

	// ... und dann, wenn es eben nicht nur ein Hüpfer war, doch.
	// Timeout über INSTABIL_BANNER_MS (15s) -- der Punkt allein wäre als
	// Nachweis zu schwach: Genau dieser iPhone-Fall soll am Ende auch in
	// Worten dastehen, nicht nur als Farbe.
	await expect(page.getByText('Verbindung instabil')).toBeVisible({ timeout: 25000 });

	// navigator.onLine wurde an keiner Stelle angerührt -- die Warnung kommt
	// ausschließlich vom SSE-Signal, nicht von einem (hier nie fehlgeschlagenen) Sendeversuch.
	expect(await page.evaluate(() => navigator.onLine)).toBe(true);
});
