import { expect, test } from './fixtures';
import { stelleTischSicher } from './testDaten.js';
import { thekeOhneAenderungsfenster } from './thekeFenster.js';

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

const API_BASE = 'http://localhost:3000';

// Der Seed legt nur Festzelt 1-6 und Biergarten 10-13 an -- diese Nummer
// gehört bewusst nicht dazu (siehe testDaten.ts), also selbst anlegen.
test.beforeEach(async ({ request }) => {
	await stelleTischSicher(request, 15);
});

/**
 * Sorgt dafür, dass das Küchengericht überhaupt bestellbar ist.
 *
 * `Schnitzel mit Pommes` hat keinen eigenen Bestand -- seit der Korrektur am
 * 2026-08-12 hängt seine Verfügbarkeit korrekt an den Zutaten (`Schnitzel
 * (roh)`, `Portion Pommes`). Die sind im Demo-Datensatz bewusst knapp
 * bemessen (6 bzw. 12, damit die "nur noch N×"-Warnung überhaupt vorkommt),
 * und wiederholte Testläufe zehren sie auf: das Gericht steht dann auf "Aus"
 * und der Knopf ist deaktiviert.
 *
 * Deshalb vor dem Bestellen auffüllen, statt sich auf einen Restbestand aus
 * vorherigen Läufen zu verlassen -- ein Test darf nicht davon abhängen, wie
 * oft er schon lief.
 */
/**
 * Diese Prüfung beobachtet, dass die Position nach dem Fertigmarkieren
 * VERSCHWINDET. Das gilt nur, wenn "Unbedruckte Positionen bleiben sichtbar"
 * aus ist -- sonst bleibt sie bewusst als "Bon unterwegs" stehen, bis der
 * Druck bestätigt ist. Ausdrücklich setzen statt den Standard annehmen.
 */
let keepUnprintedVorher: boolean | null = null;

// Setzt das Änderungsfenster der Theke auf 0 und stellt es danach wieder her
// -- diese Prüfung braucht die Position sofort an der Ausgabestelle.
thekeOhneAenderungsfenster();

test.beforeEach(async ({ request }) => {
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	keepUnprintedVorher = event.keepUnprintedVisible;
	await request.patch(`${API_BASE}/event`, { data: { ...event, keepUnprintedVisible: false } });
});

test.afterEach(async ({ request }) => {
	if (keepUnprintedVorher === null) return;
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, keepUnprintedVisible: keepUnprintedVorher } });
});

async function ensureStock(request: import('@playwright/test').APIRequestContext) {
	const { products } = await request.get(`${API_BASE}/products`).then((r) => r.json());
	for (const zutat of ['Schnitzel (roh)', 'Portion Pommes']) {
		const p = products.find((x: { name: string }) => x.name === zutat);
		if (!p || p.stock === null || p.stock >= 20) continue;
		const { id, ...rest } = p;
		await request.patch(`${API_BASE}/products/${id}`, { data: { ...rest, stock: 50 } });
	}
}

test.setTimeout(60000);

test('Supervision: kombiniert offene Positionen mehrerer Stationen, fertig markieren wirkt auf die echte Station', async ({
	page,
	request
}) => {
	await ensureStock(request);
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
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
	await page.getByRole('button', { name: 'Alle Ausgabestellen (Supervision)' }).click();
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
