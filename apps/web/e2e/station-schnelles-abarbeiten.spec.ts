import { expect, test } from '@playwright/test';

/**
 * Deckt das schnelle Abarbeiten einer Produktgruppe in "Insgesamt
 * herzustellen" bei langsamer Verbindung ab (hands-on gemeldet, 2026-08-10:
 * "das erste absenden geht sofort mit einem haken einher. beim zweiten
 * tippen erhalte ich dann die meldung, dass der posten schon mal bearbeitet
 * worden sei").
 *
 * Ursache war, dass `printOldest()` immer `group.lines[0]` schickte -- bis
 * die aktualisierte Liste eintraf, zeigte das weiterhin auf die GERADE
 * gedruckte Zeile, jeder weitere Tap ging also an dieselbe lineId und lief
 * in 409 "Position ist bereits abgeschlossen". Genau in dieser Ansicht ist
 * wiederholtes Tippen aber der Normalfall.
 *
 * Der Test drosselt die Verbindung echt (CDP) -- ohne Drosselung trifft die
 * Aktualisierung zwischen zwei Taps ein und der Fehler tritt gar nicht auf.
 */

const STATION = 'Theke';
const PRODUCT = 'Bier 0,5l';
const TAPS = 4;

test('Insgesamt herzustellen: mehrfaches "1×" bei langsamer Verbindung trifft jedes Mal die nächste Einheit', async ({
	page,
	context
}) => {
	// Genug Einheiten anlegen, damit mehrfaches Tippen überhaupt möglich ist.
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('tab', { name: 'Biergarten', exact: true }).click();
	await page.getByRole('button', { name: 'Tisch 10' }).click();
	await page.waitForURL(/\/tables\/.+/);
	for (let i = 0; i < TAPS + 1; i++) {
		await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	}
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await page.waitForTimeout(1500);

	const printed: string[] = [];
	const conflicts: string[] = [];
	page.on('request', (r) => {
		const match = r.url().match(/order-lines\/([^/]+)\/print/);
		if (match) printed.push(match[1]);
	});
	page.on('response', (r) => {
		if (r.url().includes('/print') && r.status() === 409) conflicts.push(r.url());
	});

	await page.goto('/station');
	await page.getByRole('button', { name: STATION, exact: true }).click();
	await page.waitForURL(/\/station\/.+/);

	const panel = page.locator('.panel', { hasText: 'Insgesamt herzustellen' }).first();
	const oneButton = panel.locator('button.print-one').first();
	await expect(oneButton).toBeVisible({ timeout: 15000 });

	// "als Nächstes" zeigt die Einheit, die der nächste Tap trifft (hands-on
	// gemeldet, 2026-08-10) -- und muss beim Abarbeiten mitwandern, sonst
	// zeigte sie dauerhaft auf eine längst gedruckte Zeile.
	const firstNextUp = panel.locator('.next-up').first();
	await expect(firstNextUp).toBeVisible();
	await expect(firstNextUp).toContainText('als Nächstes', { ignoreCase: true });
	const nextUpBefore = await firstNextUp.innerText();

	// Echte Drosselung -- der Fehler hängt genau daran, dass die Antwort
	// später kommt als der nächste Tap.
	const cdp = await context.newCDPSession(page);
	await cdp.send('Network.enable');
	await cdp.send('Network.emulateNetworkConditions', {
		offline: false,
		latency: 1200,
		downloadThroughput: (60 * 1024) / 8,
		uploadThroughput: (30 * 1024) / 8
	});

	for (let i = 0; i < TAPS; i++) {
		await oneButton.click({ noWaitAfter: true, force: true });
		// Warten, bis die eigene Anfrage durch ist (Sperre löst sich) -- genau
		// der Zustand, in dem vorher erneut dieselbe Zeile geschickt wurde.
		await page.waitForTimeout(1800);
	}
	await page.waitForTimeout(2000);

	await cdp.send('Network.emulateNetworkConditions', {
		offline: false,
		latency: 0,
		downloadThroughput: -1,
		uploadThroughput: -1
	});

	// Der Kern: jeder Tap traf eine ANDERE Einheit, keine Doppelsendung.
	expect(printed.length).toBeGreaterThan(1);
	expect(new Set(printed).size).toBe(printed.length);
	expect(conflicts).toEqual([]);

	// Die Anzeige ist mitgewandert -- sie zeigt jetzt eine andere Einheit als
	// vor dem Abarbeiten (die erste Kennung wurde ja gerade gedruckt).
	await expect(firstNextUp).not.toHaveText(nextUpBefore);
});
