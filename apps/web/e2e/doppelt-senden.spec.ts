import { expect, test } from './fixtures';
import { stelleTischSicher } from './testDaten.js';

/**
 * Hands-on gemeldet mit Screenshot (2026-08-27): "wenn ich offline die
 * bestellung absende wird diese nun mehrfach als wird gesendet angezeigt" --
 * zwei identische Blöcke in "Gerade abgeschickt".
 *
 * Ursache war ein zu spät greifender Wächter: `sendOrder()` prüfte
 * `cart.length === 0`, leerte den Warenkorb aber erst NACH
 * `await outbox.createOrder(...)` (ein IndexedDB-Schreibvorgang). In dieser
 * Lücke war der Warenkorb noch gefüllt und der Knopf noch aktiv -- ein
 * Doppeltipp legte eine zweite, identische Bestellung an.
 *
 * Warum das mehr als ein Schönheitsfehler ist: Offline bleiben die zwei
 * Einträge sichtbar stehen, online würden ZWEI echte Bestellungen gebucht
 * und der Gast zahlte doppelt. Die Idempotenz der Outbox schützt davor
 * nicht -- sie verhindert, dass DIESELBE Bestellung doppelt gebucht wird,
 * hier entstehen aber zwei Bestellungen mit je eigener, frisch erzeugter ID.
 *
 * "Tisch 9" (Festzelt), um keiner anderen Zahl-/Status-Spec ins Gehege zu
 * kommen -- jede bekommt hier bewusst ihren eigenen Tisch.
 */

const TISCH = 'Tisch 9';
const PRODUKT = 'Bier 0,5l';

// Der Seed legt nur Festzelt 1-6 und Biergarten 10-13 an -- diese Nummer
// gehört bewusst nicht dazu (siehe testDaten.ts), also selbst anlegen.
test.beforeEach(async ({ request }) => {
	await stelleTischSicher(request, 9);
});

test('Ein Doppeltipp auf "Bestellung senden" erzeugt nur EINE Bestellung', async ({ page, context }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('tab', { name: 'Festzelt', exact: true }).click();
	await page.getByRole('button', { name: new RegExp(`${TISCH}(?!\\d)`) }).first().click();
	await page.waitForURL(/\/tables\/.+/);

	// Ohne Netz senden: Der Eintrag bleibt als "wird gesendet" stehen, statt
	// nach der Bestätigung von selbst zu verschwinden -- nur so ist überhaupt
	// zählbar, wie viele Bestellungen entstanden sind. Der gemeldete Fall ist
	// derselbe.
	await context.setOffline(true);

	await page.getByRole('button', { name: PRODUKT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();

	const senden = page.getByRole('button', { name: /Bestellung senden|Wird gesendet/ });

	// Zweimal tippen, OHNE dazwischen auf irgendetwas zu warten -- genau so
	// passiert es auf einem Handy, wenn das Gerät kurz nicht reagiert.
	await Promise.all([
		senden.click({ force: true }),
		senden.click({ force: true, delay: 0 }).catch(() => {
			// Der zweite Klick darf auch ins Leere gehen (Knopf inzwischen
			// gesperrt oder Warenkorb schon zu) -- genau das ist ja das Ziel.
		})
	]);

	await expect(page.locator('.orders')).toContainText('Gerade abgeschickt');

	// Der eigentliche Punkt: GENAU eine Bestellung, nicht zwei.
	await expect(page.locator('.orders .order'), 'Doppeltipp hat zwei Bestellungen erzeugt').toHaveCount(1);

	// Und auch wirklich nur eine in der Outbox -- die Anzeige könnte theoretisch
	// zusammenfassen, der lokale Bestand ist der ehrlichere Beleg.
	const outboxCount = await page.evaluate(
		() =>
			new Promise<number>((resolve, reject) => {
				const req = indexedDB.open('prosit-outbox');
				req.onerror = () => reject(req.error);
				req.onsuccess = () => {
					const store = req.result.transaction('orders', 'readonly').objectStore('orders');
					const all = store.getAll();
					all.onsuccess = () => resolve(all.result.length);
					all.onerror = () => reject(all.error);
				};
			})
	);
	expect(outboxCount, 'Outbox enthält mehr als eine Bestellung').toBe(1);
});
