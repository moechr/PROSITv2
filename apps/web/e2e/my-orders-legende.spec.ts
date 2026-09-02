import { expect, test } from './fixtures';

/**
 * Legende auf der geöffneten "Meine Bestellungen"-Seite (hands-on gewünscht,
 * 2026-08-27: "im geöffneten Meine bestellungen sollen die einzelnen icons
 * auch nochmals mit erklärendem kurztext und den anzahlen abgebildet
 * werden").
 *
 * Der Bottom-Nav-Knopf zeigt dieselben Marker nur als blankes Symbol -- genug
 * um "hier steht was an" zu signalisieren, zu wenig für einen Laien ohne
 * Erklärung.
 *
 * Eigene Person statt einer bestehenden (Anna/Christoph): Der Verlauf ist auf
 * 50 Bestellungen gedeckelt (`GET /waiters/:name/orders`), und über viele
 * Sitzungen hinweg stehen für die üblichen Testpersonen weit mehr als 50
 * offene Positionen aus früheren Läufen. Eine neue Bestellung verdrängt dann
 * nur die älteste aus dem 50er-Fenster -- die Summe offener Zeilen bleibt
 * zufällig gleich, und ein Zuwachs-um-eins-Test wäre strukturell unmöglich.
 * Eine frische Person hat keine Vorgeschichte, der Zähler startet bei 0.
 */

test('Eine frische Bestellung erscheint in der Legende als "in Zubereitung"', async ({ page, request }) => {
	const name = `E2E-Legende-${Date.now()}`;
	const { id: staffId } = await request
		.post('http://localhost:3000/staff', {
			data: { name, role: 'kellner', allowedViews: ['bedienung'] }
		})
		.then((r) => r.json());

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: name });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: /Stammtisch(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: 'Bier 0,5l', exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	// Kein Bottom-Nav mehr -- der Weg zum tischübergreifenden Verlauf führt
	// jetzt über den Status-Knopf dieses Tisches (siehe
	// tables/[id]/+page.svelte).
	await page.getByRole('button', { name: 'Status öffnen' }).click();
	await page.getByRole('link', { name: 'Alle Bestellungen ansehen' }).click();
	await page.waitForURL(/\/my-orders/);

	// Die Legende steht VOR der Verlaufsliste -- kein `.history`-Scope, sonst
	// träfe der Locator versehentlich die (identisch beschrifteten) Zeilen
	// dort statt der Legende selbst.
	const zubereitungsZeile = page.locator('.legende li').filter({ hasText: 'Zubereitung' });
	await expect(zubereitungsZeile).toBeVisible({ timeout: 10000 });
	// Kurztext UND Anzahl -- ein bloßes Icon wäre genau das gemeldete Problem.
	await expect(zubereitungsZeile).toContainText('1 Position noch in Zubereitung');

	await request.delete(`http://localhost:3000/staff/${staffId}`);
});
