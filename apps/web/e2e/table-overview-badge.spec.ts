import { expect, test } from '@playwright/test';

/**
 * Deckt die Auf-einen-Blick-Statusanzeige in der Tischliste ab (Ebene 1):
 * eine Positionszahl-Badge zeigt, wie viele Positionen an einem Tisch noch
 * in Bearbeitung sind (offen/in_arbeit), unabhängig vom Bezahlen-Chip.
 * "Tisch 2"/Festzelt (Standard-Tab, kein Raumwechsel nötig), bisher von
 * keiner anderen Spec benutzt.
 *
 * Baseline vor der eigenen Bestellung erfassen statt eine absolute Zahl zu
 * erwarten -- gleiches Prinzip wie bei den anderen Specs, die mit der
 * geteilten, nie zurückgesetzten Dev-DB rechnen müssen.
 *
 * Wichtig: die Badge selbst kann "Tisch 2" fälschlich matchbar machen, wenn
 * z. B. "Stammtisch" gerade eine Badge mit "2" zeigt -- der aggregierte
 * Button-Text wäre dann "Stammtisch 2", was die Teilzeichenkette "tisch 2"
 * enthält und eine lockere Textsuche nach "Tisch 2" fälschlich träfe.
 * Deshalb immer über die `.label`-Span mit ankerndem Regex suchen (die
 * Badge sitzt als Geschwister-Span daneben, nicht darin), nie über den
 * ganzen Button-/Zeilentext.
 */

const API_BASE = 'http://localhost:3000';
const TABLE = 'Tisch 2';
const PRODUCT = 'Bier 0,5l';
const exactLabel = new RegExp(`^${TABLE}$`);

async function readActiveCount(page: import('@playwright/test').Page): Promise<number> {
	const row = page.locator('.table-row').filter({ has: page.locator('.label', { hasText: exactLabel }) });
	const anzeige = row.locator('.in-arbeit');
	if ((await anzeige.count()) === 0) return 0;
	// Steht als "3 in Arbeit" statt als blosse Zahl in einer Farbfläche
	// (umgebaut 2026-08-13, am Handy gewünscht: "die farbliche abtrennung ist
	// auch unnötig"); leer bleibt der Platz reserviert, dann ist es 0.
	const text = (await anzeige.innerText()).trim();
	return Number(text.split(/\s/)[0]) || 0;
}

let sofortabrechnungVorher: boolean | undefined;

test.beforeEach(async ({ request }) => {
	// Sofortabrechnung ist seit Ebene 11 eine globale Event-Einstellung (kein
	// Tisch-Flag mehr) -- könnte von einer früheren Spec (sofortabrechnung.spec.ts)
	// noch auf "an" stehen, falls deren Nachlauf-Reset ausgefallen ist. Der
	// Zahldialog würde sonst nach "Bestellung senden" automatisch aufpoppen
	// und den nachfolgenden "Zurück"-Klick blockieren, mit dieser Spec hier
	// nichts zu tun. `...event` statt jedes Feld einzeln aufzuzählen
	// (Regression gefunden, 2026-08-08: verpasste dabei das später
	// dazugekommene `confirmBeforePayment`, der Server lehnte den PATCH
	// seitdem mit 400 ab) -- robust gegen jedes künftige neue Event-Feld.
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	sofortabrechnungVorher = event.sofortabrechnungEnabled;
	await request.patch(`${API_BASE}/event`, { data: { ...event, sofortabrechnungEnabled: false } });
});

test.afterEach(async ({ request }) => {
	// Nicht mit false weiterleben lassen, was immer diese Spec vorgefunden hat.
	if (sofortabrechnungVorher === undefined) return;
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, sofortabrechnungEnabled: sofortabrechnungVorher } });
});

test('Tischliste: Badge zeigt Anzahl noch offener Positionen, verschwindet sobald fertig', async ({ page, request }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	// Die Übersicht wird asynchron nachgeladen (fetchTableOverview) -- ohne
	// hierauf zu warten, kann die Baseline-Messung fälschlich 0 lesen (noch
	// vor der ersten Antwort), obwohl der Tisch längst reale Alt-Positionen
	// hat. Real beobachtet: lief in einer längeren Testsuite (mehr Last)
	// zuverlässig in diese Race, isoliert lief es meist "zufällig" richtig.
	const overviewLoaded = page.waitForResponse((r) => r.url().includes('/tables/overview') && r.ok());
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await overviewLoaded;

	const baseline = await readActiveCount(page);

	// Die ganze Zeile IST der Knopf (am Handy gewünscht, 2026-08-13: "die
	// tischauswahl soll dennoch auf der ganzen breite klickbar bleiben").
	const tableButton = page.locator('.table-row').filter({ has: page.locator('.label', { hasText: exactLabel }) });
	await tableButton.click();
	await page.waitForURL(/\/tables\/.+/);
	const tableId = page.url().match(/\/tables\/([^/?]+)/)?.[1];

	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();

	await page.getByRole('button', { name: 'Zurück' }).click();
	await page.waitForURL('**/tables');

	await expect.poll(() => readActiveCount(page), { timeout: 15000 }).toBe(baseline + 1);

	// Position direkt über die API auf "fertig" setzen (Stations-Aktion,
	// hier nicht die UI dafür durchklicken) -- die Badge muss danach wieder
	// auf den Ausgangswert zurückfallen.
	const orders = await request.get(`${API_BASE}/tables/${tableId}/orders`).then((r) => r.json());
	const newestLine = orders
		.flatMap((o: { lines: { lineId: string; name: string; orderedAt: number }[] }) => o.lines)
		.filter((l: { name: string }) => l.name === PRODUCT)
		.sort((a: { orderedAt: number }, b: { orderedAt: number }) => b.orderedAt - a.orderedAt)[0];
	await request.patch(`${API_BASE}/order-lines/${newestLine.lineId}`, { data: { status: 'fertig' } });

	await expect.poll(() => readActiveCount(page), { timeout: 15000 }).toBe(baseline);
});
