import { expect, test, type Page } from '@playwright/test';

/**
 * Echter Klicker gegen die laufenden Dev-Server statt nur Typecheck/Unit-
 * Tests — genau die Lücke, die dieses Projekt wiederholt nur durch manuelles
 * Klicktesten gefunden hat. Nutzt die reale, seedbasierte "Dev-Fest"-Daten:
 * Tisch "Stammtisch", Produkt "Bier 0,5l" (Station "Theke",
 * release_delay_seconds = 0, also ohne Wartefenster sofort sichtbar).
 */

const TABLE = 'Stammtisch';
const STATION = 'Theke';
const PRODUCT = 'Bier 0,5l';

async function loginAsBedienung(page: Page, name: string) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: name });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
}

async function sendOneUnit(page: Page) {
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
}

test('Bestellung erscheint per SSE fast live an der Station, nicht erst nach dem Poll-Fallback', async ({
	browser
}) => {
	const waiterCtx = await browser.newContext();
	const waiter = await waiterCtx.newPage();
	await loginAsBedienung(waiter, 'Manuel');
	await waiter.getByRole('button', { name: TABLE }).click();
	await waiter.waitForURL(/\/tables\/.+/);

	const stationCtx = await browser.newContext();
	const station = await stationCtx.newPage();
	await station.goto('/station');
	await station.getByRole('button', { name: STATION }).click();
	await station.waitForURL(/\/station\/.+/);
	// Kein eigener "Nach Tisch"-Modus mehr (hands-on gemeldet, 2026-08-06,
	// "kann ganz raus") -- der Default-Modus "Beides" zeigt StationOpenOrders
	// (inkl. .table-group/.line, siehe unten) direkt mit, kein Umschalten nötig.

	// Auf die Stammtisch-Gruppe scopen, nicht global suchen: der Dev-Fest-
	// Seed sammelt durch frühere manuelle/automatisierte Testsessions bereits
	// jede Menge offene Positionen an (u. a. auch "Bier 0,5l" an anderen
	// Tischen), die sonst mitgezählt würden. Gegen eine dynamische
	// Baseline statt fester Zahlen prüfen, damit der Test auch bei
	// bereits vorhandenen Alt-Bestellungen an Stammtisch wiederholbar bleibt.
	//
	// Jede Bestellung bleibt eine eigene .line (kein Zusammenfassen gleicher
	// Artikel über mehrere Bestellungen hinweg — das wurde probeweise gebaut,
	// dann wieder verworfen, siehe StationOpenOrders.svelte) — zwei separate
	// Sendevorgänge erzeugen also zwei separate .line-Elemente.
	const stammtischGroup = station.locator('.table-group', {
		has: station.locator('.table-name', { hasText: TABLE })
	});
	const lines = stammtischGroup.locator('.line .name', { hasText: PRODUCT });
	// Nicht sofort als Baseline nehmen (hands-on gemeldet, 2026-08-06, per
	// wiederholtem Testlauf reproduziert): der erste `/open-lines`-Abruf nach
	// der Navigation ist noch nicht zwingend durch, ein zu früh gelesener
	// Wert (oft 0) lässt den späteren Vergleich fehlschlagen, sobald der
	// echte Abruf durchkommt. Vorher ein früherer, impliziter Klick auf den
	// inzwischen entfernten "Nach Tisch"-Button hat dem zufällig genug Zeit
	// gegeben -- jetzt explizit warten, bis sich die Anzahl über zwei
	// Messungen hinweg nicht mehr ändert.
	let baseline = await lines.count();
	await expect
		.poll(
			async () => {
				const current = await lines.count();
				const stable = current === baseline;
				baseline = current;
				return stable;
			},
			{ timeout: 6000 }
		)
		.toBe(true);

	await sendOneUnit(waiter);
	await expect(lines).toHaveCount(baseline + 1, { timeout: 6000 });

	// Zweite Bestellung, während die Stationsseite bereits offen ist: kommt sie
	// binnen weniger Sekunden an (SSE), statt erst nach dem 25s-Poll-Fallback
	// (orderstate/api.ts, POLL_INTERVAL_MS), ist das ein starkes Indiz, dass
	// der Push-Kanal tatsächlich trägt und nicht nur der Fallback greift.
	await sendOneUnit(waiter);
	await expect(lines).toHaveCount(baseline + 2, { timeout: 6000 });

	await waiterCtx.close();
	await stationCtx.close();
});

test('Warenkorb-Entwurf und Kellnername überleben einen Reload', async ({ page }) => {
	await loginAsBedienung(page, 'Christian');
	await page.getByRole('button', { name: TABLE }).click();
	await page.waitForURL(/\/tables\/.+/);

	// Bewusst NICHT abschicken -- genau der Fall, den die Outbox (IndexedDB)
	// nicht schützt, weil die Bestellung den Warenkorb ja noch nicht verlassen hat.
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await expect(page.getByText(`1× ${PRODUCT}`)).toBeVisible();

	await page.reload();

	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await expect(page.getByText(`1× ${PRODUCT}`)).toBeVisible();

	// Kellnername (session.currentUser) übersteht den Reload ebenfalls, auch
	// ohne dass die Login-Seite erneut besucht wurde -- sichtbar an der
	// Kellner-Zuordnung, sobald die Bestellung abgeschickt und im
	// Bestellstatus angezeigt wird.
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await page.getByRole('button', { name: /Status öffnen/ }).click();
	// .first(): wiederholte Testläufe häufen an Stammtisch mehrere
	// Christian-Bestellungen an, hier reicht der Nachweis, dass mindestens
	// eine mit dem persistierten Namen erscheint.
	await expect(page.getByText('Christian').first()).toBeVisible();
});
