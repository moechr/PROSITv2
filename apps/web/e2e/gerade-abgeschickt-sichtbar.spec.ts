import { expect, test } from '@playwright/test';

/**
 * Am Handy gemeldet (2026-08-13): "das gerade abgeschickt feld verschwindet
 * und es muss gescrollt werden, bis man es ganz sieht."
 *
 * Nach dem Senden schließt sich der Warenkorb -- und die Bestätigung stand
 * unterhalb der langen Artikelliste, also außerhalb des Bildschirms.
 * Ausgerechnet in dem Moment, in dem die Bedienung wissen will, ob es
 * geklappt hat.
 *
 * Geprüft wird deshalb die Bildschirmgeometrie, nicht bloß "ist im DOM":
 * der Kasten muss VOLLSTÄNDIG im sichtbaren Bereich liegen, ohne zu scrollen.
 */

// Handy-Format wie im gemeldeten Fall -- auf einem breiten Desktop-Fenster
// wäre der Fehler nie aufgefallen.
test.use({ viewport: { width: 390, height: 844 } });

const TISCH = 'Stammtisch';
const PRODUKT = 'Bier 0,5l';

test('Die Bestätigung "Gerade abgeschickt" steht nach dem Senden vollständig im Bild', async ({ page, context }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: TISCH }).click();
	await page.waitForURL(/\/tables\/.+/);

	// Ohne Netz senden: der Eintrag bleibt als "wird gesendet" stehen, statt
	// nach der Bestätigung von selbst zu verschwinden -- so lässt sich seine
	// Lage überhaupt messen. Der gemeldete Fall ist derselbe.
	await context.setOffline(true);
	await page.getByRole('button', { name: PRODUKT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	const kasten = page.locator('.orders');
	await expect(kasten).toBeVisible();
	await expect(kasten).toContainText('Gerade abgeschickt');
	await expect(kasten).toContainText('wird gesendet');

	// Der eigentliche Punkt: der GANZE Kasten liegt im Bild, ohne dass der
	// Test irgendwo scrollt -- und zwar weit oben, nicht gerade noch am
	// unteren Rand. (Die App selbst verschiebt beim Schließen des Warenkorbs
	// ein Stück, deshalb wird die Lage gemessen und nicht window.scrollY.)
	const box = (await kasten.boundingBox())!;
	const hoehe = page.viewportSize()!.height;
	expect(box.y, 'Kasten beginnt oberhalb des Bildschirms').toBeGreaterThanOrEqual(0);
	expect(
		box.y + box.height,
		`Kasten reicht bis ${Math.round(box.y + box.height)}px, Bildschirm endet bei ${hoehe}px`
	).toBeLessThanOrEqual(hoehe);
	expect(box.y, 'Kasten steht nicht im oberen Drittel, sondern erst weit unten').toBeLessThanOrEqual(hoehe / 3);

	// Die Artikelliste bleibt darunter benutzbar -- der Kasten verdeckt sie nicht.
	await expect(page.getByRole('button', { name: PRODUKT, exact: true })).toBeVisible();

	await context.setOffline(false);
	await expect(kasten).toContainText('bestätigt', { timeout: 20000 });
});
