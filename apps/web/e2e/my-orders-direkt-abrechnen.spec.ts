import { expect, test } from './fixtures';
import { stelleTischSicher } from './testDaten.js';

/**
 * Hands-on gewünscht (2026-08-27): "praktisch wäre es noch aus meine
 * bestellungen auch direkt zur abrechnung eines tisches zu gelangen, wenn
 * posten noch offen sind."
 *
 * Vorher führte der Weg von "Meine Bestellungen" immer über die Tischliste
 * und das Wiederfinden des richtigen Tisches. Jetzt steht oben eine Liste der
 * eigenen Tische mit offenem Betrag, jeder als Direktlink in den Zahldialog
 * (`?pay=1` -- derselbe Einstieg, den die Tischseite schon kennt).
 *
 * "Tisch 14" (Festzelt), um keiner anderen Zahl-Spec ins Gehege zu kommen --
 * jede zahlungsrelevante Spec bekommt hier bewusst ihren eigenen Tisch.
 */

const TISCH = 'Tisch 14';
const PRODUKT = 'Bier 0,5l';

// Der Seed legt nur Festzelt 1-6 und Biergarten 10-13 an -- diese Nummer
// gehört bewusst nicht dazu (siehe testDaten.ts), also selbst anlegen.
test.beforeEach(async ({ request }) => {
	await stelleTischSicher(request, 14);
});

test('Aus "Meine Bestellungen" direkt in den Zahldialog des Tisches', async ({ page }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	// Eine echte, unbezahlte Position erzeugen -- ohne offenen Betrag soll der
	// Abschnitt ja gerade NICHT erscheinen.
	await page.getByRole('tab', { name: 'Festzelt', exact: true }).click();
	await page.getByRole('button', { name: new RegExp(`${TISCH}(?!\\d)`) }).first().click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: PRODUKT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	// Kein Bottom-Nav mehr -- der Weg zum tischübergreifenden Verlauf führt
	// jetzt über den Status-Knopf dieses Tisches (siehe
	// tables/[id]/+page.svelte).
	await page.getByRole('button', { name: 'Status öffnen' }).click();
	await page.getByRole('link', { name: 'Alle Bestellungen ansehen' }).click();
	// Regex statt Glob: der Link hängt bewusst `?tisch=...` an (siehe
	// tables/[id]/+page.svelte) -- ein reines `'**/my-orders'`-Glob matcht
	// dank des Query-Strings nicht mehr.
	await page.waitForURL(/\/my-orders/);

	// Der Tisch taucht mit seinem offenen Betrag auf ... Regex statt Klartext
	// (case-SENSITIV, kein `i`-Flag): "Stammtisch 14.00 €" enthält "tisch 14"
	// als zufälligen, kleingeschriebenen Teilstring -- Playwrights
	// String-`hasText` ist standardmäßig case-insensitiv und träfe das
	// fälschlich mit (real aufgefallen, sobald an einem anderen Tisch
	// gleichzeitig ein offener Betrag mit "...14" endete).
	const zeile = page.locator('.tisch-abrechnen', { hasText: new RegExp(TISCH) });
	await expect(zeile).toBeVisible({ timeout: 15000 });
	await expect(zeile).toContainText('€');

	// ... und ein Tipp darauf führt direkt in den Zahldialog, ohne Umweg über
	// die Tischliste.
	await zeile.click();
	await expect(page.getByRole('heading', { name: 'Bezahlen' })).toBeVisible({ timeout: 15000 });
	await expect(page).toHaveURL(/\/tables\/.+\?pay=1/);
});
