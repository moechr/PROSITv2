import { expect, test } from './fixtures';

/**
 * Deckt einen hands-on gemeldeten Punkt ab (2026-08-10): Wartezustände waren
 * nur an den Ausgabestellen sichtbar. Beim Stornieren aus der Bedienung
 * heraus passierte nach dem Bestätigen sichtbar NICHTS, bis Server-Antwort
 * und Neuladen durch waren -- auf einer wackligen Verbindung bis zu acht
 * Sekunden. Der Knopf blieb dabei tippbar, ein ungeduldiger zweiter Tap lief
 * also in "Position ist bereits abgeschlossen".
 *
 * Die Antwort wird künstlich verzögert: ohne Verzögerung ist der Zustand im
 * Dev-Betrieb nach wenigen Millisekunden vorbei und damit nicht beobachtbar.
 * Genau das ist aber der Fall, um den es geht.
 */

const TABLE = 'Tisch 3';
const PRODUCT = 'Spezi 0,5l';
const CANCEL_DELAY_MS = 1500;

test('Stornieren zeigt einen Wartezustand und sperrt den Knopf, solange der Server antwortet', async ({
	page
}) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	// Anker-Regex statt bloßem Text/exact:true: eine lockere Suche nach
	// "Tisch 3" träfe auch "Tisch 30374" & Co. (andere Specs legen eigene
	// Tische mit zeitstempelbasierten Nummern an) -- exact:true wiederum
	// träfe die eigene Zeile nicht mehr, sobald sie ein Aktivitäts-Badge im
	// aria-label trägt ("Tisch 3, 2 in Arbeit", siehe tables/+page.svelte).
	// Nicht am Anfang verankert (Alias-Tische wie "Tisch 1 · Stammtisch" tragen
	// die Bezeichnung erst am Ende) -- stattdessen ein negativer Lookahead:
	// keine Ziffer direkt danach, das schließt "Tisch 30374" & Co. aus, ohne
	// das Badge-Komma vorauszusetzen.
	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('tab', { name: 'Getränke', exact: true }).click();
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/, { timeout: 10000 });

	await page.getByRole('button', { name: 'Status öffnen' }).click();
	// Seit 2026-11-19 eine Zeile pro Bestellung, die neueste oben --
	// aufklappen, dann steht der Storno-Knopf an der Position.
	// Auf die EIGENE Bestellung eingrenzen (die neueste mit diesem Produkt):
	// Tisch 3 ist geteilt, und im Gesamtlauf lag dort eine bezahlte "Bier"-Bestellung
	// einer anderen Spec. Der global erste "stornieren"-Knopf gehörte dann zu ihr,
	// und bei bezahlten Positionen fragt die App im eigenen Dialog nach, den
	// `page.once('dialog')` nicht trifft (2026-12-21, in zwei Gesamtläufen rot,
	// einzeln grün).
	const eigene = page.locator('section.order', { hasText: PRODUCT }).first();
	await eigene.locator('.order-summary').click();

	// Langsame Verbindung nachstellen -- nur für den Storno-Aufruf.
	await page.route('**/order-lines/*/cancel', async (route) => {
		await new Promise((r) => setTimeout(r, CANCEL_DELAY_MS));
		await route.continue();
	});

	page.once('dialog', (dialog) => dialog.accept());
	const cancelButton = eigene.getByRole('button', { name: 'stornieren' }).first();
	await expect(cancelButton).toBeVisible({ timeout: 10000 });
	await cancelButton.click();

	// Währenddessen: sichtbare Rückmeldung UND gesperrt gegen den zweiten Tap.
	// Diese Bestellung hat nur eine Position -- der Storno-Knopf sitzt darum
	// hochgezogen als Tonnen-Icon in der Kopfzeile (`.storno-icon-btn`, hands-on
	// gewünscht 2026-09-03), nicht mehr als beschriftete `.storno-btn`-Pille
	// (die zeigte bisher den Text "storniert…"/"dauert länger…", das
	// Icon-only-Pendant zeigt stattdessen nur den Spinner -- `.spinner` als
	// Nachweis der sichtbaren Rückmeldung). Beide Klassen abgedeckt, falls
	// künftig doch mehrere Positionen an diesem (geteilten) Tisch offen sind.
	const busyButton = eigene
		.locator('button.storno-icon-btn:disabled, button.storno-btn:disabled')
		.filter({ has: page.locator('.spinner') })
		.first();
	await expect(busyButton).toBeVisible({ timeout: 5000 });
	await expect(busyButton).toBeDisabled();

	// Danach ist die Position storniert -- der Wartezustand war kein Selbstzweck.
	// Eine ganz stornierte Bestellung ist erledigt und wandert seit 2026-11-19
	// in die eingeklappte Gruppe "N erledigt anzeigen".
	await page.getByRole('button', { name: /erledigt anzeigen/ }).click({ timeout: 15000 });
	await expect(page.locator('.order-summary').getByText('storniert').first()).toBeVisible({ timeout: 15000 });
});
