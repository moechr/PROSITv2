import { expect, test } from './fixtures';

/**
 * Übersicht in "Meine Bestellungen" (umgebaut 2026-11-19, hands-on: "die
 * 'meine bestellungen' ansicht ist auch noch unübersichtlich. die bedienung
 * will einfach schnell wissen, was los ist"). Die frühere Zähler-Legende
 * (2026-08-27) ist entfallen -- sie wiederholte nur die Abschnitte darunter.
 * Eine frische Bestellung steht jetzt als eine Zeile im Verlauf, mit dem
 * Stand je Ausgabestelle ("· in Arbeit") und dem offenen Betrag; weil noch
 * etwas offen ist, erscheint KEIN "Alles angekommen, nichts offen".
 *
 * Eigene Person statt einer bestehenden (Anna/Christoph): Der Verlauf ist auf
 * 50 Bestellungen gedeckelt (`GET /waiters/:name/orders`), und über viele
 * Sitzungen hinweg stehen für die üblichen Testpersonen weit mehr als 50
 * offene Positionen aus früheren Läufen. Eine neue Bestellung verdrängt dann
 * nur die älteste aus dem 50er-Fenster -- die Summe offener Zeilen bleibt
 * zufällig gleich, und ein Zuwachs-um-eins-Test wäre strukturell unmöglich.
 * Eine frische Person hat keine Vorgeschichte, der Zähler startet bei 0.
 */

test('Eine frische Bestellung steht als eine Zeile im Verlauf, ohne Legende', async ({ page, request }) => {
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

	const zeile = page.locator('.history section.order').first().locator('.order-summary');
	await expect(zeile).toContainText('1× Bier 0,5l', { timeout: 10000 });
	await expect(zeile).toContainText(/· in Arbeit/);
	await expect(zeile).toContainText(/offen/);
	await expect(page.locator('.legende')).toHaveCount(0);
	await expect(page.getByText('Alles angekommen, nichts offen')).toHaveCount(0);

	await request.delete(`http://localhost:3000/staff/${staffId}`);
});
