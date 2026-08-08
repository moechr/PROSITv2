import { expect, test } from '@playwright/test';

/**
 * Deckt die Supervisions-Ansicht ab (Ebene 11, hands-on gemeldet,
 * 2026-08-08: "die supervisions ansicht soll auch mit aufgenommen werden"):
 * "Alle Stationen" kombiniert die offenen Positionen mehrerer echter
 * Stationen in einer Ansicht, mit Stations-Badge pro Zeile, und bleibt dabei
 * genauso handlungsfähig wie eine echte Station (fertig markieren wirkt
 * sich auf die echte Station aus, keine reine Beobachtungs-Ansicht).
 *
 * "Tisch 15"/Festzelt, "Weizen 0,5l" (Theke, sofort freigegeben) +
 * "Schnitzel mit Pommes" (Küche, 30s Freigabefenster) -- bewusst zwei
 * unterschiedliche Stationen, um echte Aggregation nachzuweisen (nicht nur
 * "eine Station, aber über den Umweg 'alle' aufgerufen"). Beide Zeilen
 * bekommen denselben eindeutigen Sonderwunsch (Zeitstempel) -- das geteilte
 * Dev-Fest hat von beiden Produkten längst etliche offene Alt-Positionen
 * angesammelt, `.last()` alleinträfe nach dem Abschließen der eigenen Zeile
 * u. U. eine der übrigen. Läuft länger als der Standard-Timeout wegen des
 * echten 30s-Freigabefensters.
 */

const TABLE = 'Tisch 15';
const FAST_PRODUCT = 'Weizen 0,5l';
const SLOW_PRODUCT = 'Schnitzel mit Pommes';
const NOTE = `e2e-supervision-${Date.now()}`;

test.setTimeout(60000);

test('Supervision: kombiniert offene Positionen mehrerer Stationen, fertig markieren wirkt auf die echte Station', async ({
	page
}) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: TABLE }).click();
	await page.waitForURL(/\/tables\/.+/);

	await page.getByRole('button', { name: FAST_PRODUCT, exact: true }).click();
	await page.getByRole('tab', { name: 'Gerichte', exact: true }).click();
	// Kein exact:true -- bei knappem Bestand hängt der Button-Name um "nur noch
	// N×" an (isLowStock, LOW_STOCK_THRESHOLD in catalog.svelte.ts).
	await page.getByRole('button', { name: SLOW_PRODUCT }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();

	// Beide Zeilen mit demselben eindeutigen Sonderwunsch markieren (Weizen
	// zuerst hinzugefügt -> .first(), Schnitzel danach -> .last()).
	await page.locator('.cart-line-actions .edit').first().click();
	await page.getByLabel('Sonderwunsch').fill(NOTE);
	await page.getByRole('button', { name: 'Übernehmen' }).click();
	await page.locator('.cart-line-actions .edit').last().click();
	await page.getByLabel('Sonderwunsch').fill(NOTE);
	await page.getByRole('button', { name: 'Übernehmen' }).click();

	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/, { timeout: 10000 });

	await page.goto('/station');
	await page.getByRole('button', { name: 'Alle Stationen (Supervision)' }).click();
	await page.waitForURL(/\/station\/.+/);

	// Weizen (Theke, sofort freigegeben) ist sofort da, inkl. Stations-Badge.
	const fastLine = page.locator('.line', { hasText: FAST_PRODUCT }).filter({ hasText: NOTE });
	await expect(fastLine).toBeVisible({ timeout: 10000 });
	await expect(fastLine.locator('.station-badge')).toHaveText('Theke');

	// Schnitzel (Küche, 30s Freigabefenster) braucht länger -- echtes Warten
	// auf das reale Zeitfenster (kein Mock), dann neu laden statt auf den
	// 25s-Poll-Zyklus zu vertrauen: der könnte knapp VOR dem 30s-Fenster
	// liegen und dann erst beim übernächsten Tick (+50s) treffen -- ein
	// expliziter Reload lädt sofort frisch, sobald das Fenster sicher um ist.
	await page.waitForTimeout(31000);
	await page.reload();
	const slowLine = page.locator('.line', { hasText: SLOW_PRODUCT }).filter({ hasText: NOTE });
	await expect(slowLine).toBeVisible({ timeout: 10000 });
	await expect(slowLine.locator('.station-badge')).toHaveText('Küche');

	// Handlungsfähig: von der Supervision aus fertig markieren (druckt + schließt ab).
	await fastLine.getByRole('button', { name: 'Bon drucken und abschließen' }).click();
	await expect(fastLine).not.toBeVisible();

	// Wirkt sich auf die ECHTE Station aus -- Weizen taucht dort jetzt unter
	// "Zuletzt fertig" auf. Eine einzelne (nicht gebündelte) fertige Position
	// rendert als reine `.finished-row`, nicht `.finished-batch` (der wickelt
	// nur mehrere gemeinsam abgeschlossene Zeilen ein) -- Produktname/
	// Sonderwunsch stehen dort als reiner Text, keine eigene `.name`-Klasse
	// wie in "Offene Bestellungen".
	await page.goto('/station');
	await page.getByRole('button', { name: 'Theke', exact: true }).click();
	await page.waitForURL(/\/station\/.+/);
	const finishedRow = page.locator('.finished-row', { hasText: FAST_PRODUCT }).first();
	await expect(finishedRow).toBeVisible({ timeout: 10000 });
});
