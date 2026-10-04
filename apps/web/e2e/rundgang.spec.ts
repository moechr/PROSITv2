import { expect, test } from './fixtures';

/**
 * Der geführte Rundgang (Migration 0051, hands-on gewünscht 2026-10-02: "für
 * die bedienungen möchte ich die option einer geführten rundtour zeigen, wie
 * eine bestellung abläuft ... die bedienung soll dabei selber die
 * bestellungen auslösen können. das darf auch gerne live passieren").
 *
 * Geprüft wird genau das, was ihn von einer Bildergalerie unterscheidet:
 *
 * - Er schaltet weiter, weil die Bedienung in der ECHTEN App etwas tut --
 *   deshalb tippt dieser Test nirgends auf "Weiter", wo es eine Aufgabe gibt,
 *   sondern erledigt sie. Die Bestellung am Ende ist eine echte und wird über
 *   die echte API wieder aufgeräumt.
 * - Er geht aus dem Weg, sobald jemand arbeitet (hands-on gemeldet
 *   2026-10-03: "verdeckt teilweise große bereiche in der mobilen ansicht").
 * - Er FOLGT einem Fehltipp, statt sich zu verhaspeln (hands-on gemeldet,
 *   gleicher Tag: "wenn man sich vertippt ist der rundgang auch asynchron").
 *
 * Die Schrittfolge selbst hängt an reinen Funktionen und ist in
 * src/lib/rundgang/rundgang.test.ts abgedeckt -- hier geht es um das
 * Zusammenspiel mit der laufenden Oberfläche.
 */

const API_BASE = 'http://localhost:3000';
// Eigener Tisch, damit die Zähl-Assertions nicht mit anderen Specs kollidieren
// (gleiche Überlegung wie in quick-pay-access.spec.ts). Getränk ohne
// Bestandsführung, damit wiederholte Läufe nichts leerkaufen.
const TABLE = 'Tisch 6';
const PRODUCT = 'Bier 0,5l';

/** Räumt den Übungstisch über die echte API ab -- vorher wie nachher. */
async function tischAbraeumen(request: import('./fixtures').APIRequestContext) {
	const sitzplan = await request.get(`${API_BASE}/sitzplan`).then((r) => r.json());
	const table = sitzplan.rooms
		.flatMap((r: { tables: { id: string; displayName: string }[] }) => r.tables)
		.find((t: { displayName: string }) => t.displayName === TABLE);
	const bill = await request.get(`${API_BASE}/tables/${table.id}/bill`).then((r) => r.json());
	if (bill.lines.length > 0) {
		const lines = bill.lines.map((l: { lineId: string; openQty: number }) => ({ lineId: l.lineId, qty: l.openQty }));
		await request.post(`${API_BASE}/tables/${table.id}/pay`, { data: { lines, tipAmount: 0 } });
	}
}

async function anmelden(page: import('./fixtures').Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
}

test.beforeEach(async ({ request }) => {
	await tischAbraeumen(request);
});

test.afterEach(async ({ request }) => {
	await tischAbraeumen(request);
});

test('Rundgang: die Bedienung bestellt sich selbst durch -- echt, bis in "Meine Bestellungen"', async ({ page }) => {
	await anmelden(page);

	// Das einmalige Angebot steht über der Tischliste -- ein frisches Gerät
	// hat es noch nicht weggetippt (localStorage leer).
	await expect(page.getByText('Neu hier?')).toBeVisible();
	await page.getByRole('button', { name: 'Rundgang starten' }).click();

	const blase = page.getByRole('dialog', { name: 'Rundgang' });
	const aufklappen = blase.getByRole('button', { name: 'Erklärung zeigen' });
	await expect(blase.getByRole('heading', { name: 'So läuft eine Bestellung' })).toBeVisible();
	await expect(blase.getByText('Schritt 1 von')).toBeVisible();
	// Das Angebot verschwindet, sobald der Rundgang läuft -- sonst stünde es
	// mitten im ersten hervorgehobenen Bereich.
	await expect(page.getByText('Neu hier?')).toBeHidden();

	// Erklärschritt: hier gibt es nichts zu tun. Ein Tipp IN der Blase lässt
	// sie offen -- sie klappt nur weg, wenn jemand die App bedient.
	await blase.getByRole('button', { name: 'Weiter' }).click();
	await expect(blase.getByRole('heading', { name: 'Zuerst der Tisch' })).toBeVisible();
	// Ab hier KEIN "Weiter" mehr, solange es eine Aufgabe gibt -- genau das
	// ist der Prüfgegenstand.
	await expect(blase.getByRole('button', { name: 'Weiter' })).toHaveCount(0);

	// Die Sprechblase steht unten im Bild, dieser Tisch liegt in der langen
	// Liste darunter -- also erst hochscrollen, genau wie eine Bedienung es
	// täte. Dass die Liste dafür überhaupt genug Weg hat, stellt die Reserve
	// am body sicher (--rundgang-reserve, tokens.css). Bewusst nicht der
	// angeleuchtete erste Tisch: Antippbar bleiben muss JEDER.
	const zeile = page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) });
	await zeile.evaluate((el) => el.scrollIntoView({ block: 'center' }));
	await zeile.click();
	await page.waitForURL(/\/tables\/.+/);
	// Neuer Schritt, neuer Text: aufgeklappt, hier wird gelesen.
	await expect(blase.getByRole('heading', { name: 'Artikel aufnehmen' })).toBeVisible();

	// Und sobald wieder gearbeitet wird, ist sie weg: Ein Tipp irgendwo
	// außerhalb der Blase klappt sie auf eine Zeile zusammen und gibt den
	// Bildschirm frei (hands-on gemeldet, 2026-10-03). Die Kategorie zu
	// wechseln ändert am Rundgang nichts -- genau deshalb taugt es hier als
	// Probe. Was zu tun ist, steht weiterhin da.
	await page.getByRole('tab', { name: 'Getränke', exact: true }).click();
	await expect(blase.getByRole('heading', { name: 'Artikel aufnehmen' })).toHaveCount(0);
	await expect(blase.getByText('Tipp einen Artikel an')).toBeVisible();
	await aufklappen.click();
	await expect(blase.getByRole('heading', { name: 'Artikel aufnehmen' })).toBeVisible();

	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await expect(blase.getByRole('heading', { name: 'Der Warenkorb' })).toBeVisible();

	await page.getByRole('button', { name: 'Warenkorb', exact: true }).click();
	await expect(blase.getByRole('heading', { name: 'Prüfen und ändern' })).toBeVisible();

	await blase.getByRole('button', { name: 'Weiter' }).click();
	await expect(blase.getByRole('heading', { name: 'Absenden' })).toBeVisible();

	// Die echte Bestellung. Ab hier steht sie im System, läuft zur
	// Ausgabestelle und wird am Ende dieses Tests wieder abgeräumt.
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(blase.getByRole('heading', { name: 'Unterwegs' })).toBeVisible();

	await blase.getByRole('button', { name: 'Weiter' }).click();
	await expect(blase.getByRole('heading', { name: 'Was macht die Ausgabe?' })).toBeVisible();

	await page.getByRole('button', { name: 'Status öffnen' }).click();
	// Danach kommt "Kassieren" nur, wenn der Server den offenen Betrag schon
	// gemeldet hat (der Überblick wird per SSE/Polling nachgezogen) -- sonst
	// überspringt der Rundgang den Schritt. Beides ist richtig, der Test darf
	// sich an keiner der beiden Reihenfolgen festhalten.
	const kassieren = blase.getByRole('heading', { name: 'Kassieren' });
	const schicht = blase.getByRole('heading', { name: 'Deine ganze Schicht' });
	await expect(kassieren.or(schicht)).toBeVisible();
	if (await kassieren.isVisible()) {
		await blase.getByRole('button', { name: 'Weiter' }).click();
	}
	await expect(schicht).toBeVisible();

	await page.getByRole('link', { name: 'Alle Bestellungen ansehen' }).click();
	await page.waitForURL(/\/my-orders/);
	await expect(blase.getByRole('heading', { name: 'Übungsbestellung aufräumen' })).toBeVisible();

	await blase.getByRole('button', { name: 'Weiter' }).click();
	await expect(blase.getByRole('heading', { name: 'Geschafft' })).toBeVisible();
	await blase.getByRole('button', { name: 'Fertig' }).click();
	await expect(blase).toHaveCount(0);

	// Der Rundgang bleibt über das Menü erreichbar -- das Angebot über der
	// Tischliste ist einmalig, der Einstieg ist es nicht.
	await page.getByRole('button', { name: 'Menü' }).click();
	await expect(page.getByRole('button', { name: 'Rundgang', exact: true })).toBeVisible();
});

test('Rundgang: folgt einem Fehltipp, statt asynchron zu werden', async ({ page }) => {
	// Hands-on gemeldet (2026-10-03): "wenn man sich vertippt ist der rundgang
	// auch asynchron". Seit dem Umbau auf Lagen hängt der Schritt an dem, was
	// auf dem Bildschirm ist -- nicht an dem, was der Rundgang erwartet hat.
	await anmelden(page);
	await page.getByRole('button', { name: 'Rundgang starten' }).click();

	const blase = page.getByRole('dialog', { name: 'Rundgang' });
	await blase.getByRole('button', { name: 'Weiter' }).click();

	const zeile = page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) });
	await zeile.evaluate((el) => el.scrollIntoView({ block: 'center' }));
	await zeile.click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb', exact: true }).click();
	await expect(blase.getByText('Prüfen und ändern')).toBeVisible();

	// Vertippt: Warenkorb wieder zu. Der Rundgang geht mit zurück, statt auf
	// eine Schublade zu zeigen, die nicht mehr offen ist.
	await page.getByRole('button', { name: 'Warenkorb schließen' }).click();
	await expect(blase.getByText('Öffne den Warenkorb')).toBeVisible();

	// Und wieder auf: er zieht erneut nach.
	await page.getByRole('button', { name: 'Warenkorb', exact: true }).click();
	await expect(blase.getByText('Prüfen und ändern')).toBeVisible();

	// Ganz zurück zur Tischliste -- auch das holt den passenden Schritt.
	await page.getByRole('button', { name: 'Zurück zu den Tischen' }).click();
	await page.waitForURL(/\/tables$/);
	await expect(blase.getByText('Tipp einen Tisch an')).toBeVisible();
});

test('Rundgang: das × fragt nach und sagt, wo es weitergeht', async ({ page }) => {
	// Das × sitzt neben dem Fortschritt und ist auf einem Telefon schnell
	// versehentlich getroffen (hands-on gewünscht, 2026-10-03). Ohne Rückfrage
	// wäre der halbe Rundgang weg -- und wer ihn nicht selbst gestartet hat,
	// findet den Weg zurück nicht von allein.
	await anmelden(page);
	await page.getByRole('button', { name: 'Rundgang starten' }).click();

	const blase = page.getByRole('dialog', { name: 'Rundgang' });
	await blase.getByRole('button', { name: 'Weiter' }).click();
	await expect(blase.getByRole('heading', { name: 'Zuerst der Tisch' })).toBeVisible();

	await blase.getByRole('button', { name: 'Rundgang beenden' }).click();
	await expect(blase.getByRole('heading', { name: 'Rundgang wirklich beenden?' })).toBeVisible();
	await expect(blase.getByText('Menü oben links')).toBeVisible();

	// Nein: derselbe Schritt steht wieder da, nicht etwa der erste.
	await blase.getByRole('button', { name: 'Weiter üben' }).click();
	await expect(blase.getByRole('heading', { name: 'Zuerst der Tisch' })).toBeVisible();

	await blase.getByRole('button', { name: 'Rundgang beenden' }).click();
	await blase.getByRole('button', { name: 'Beenden', exact: true }).click();
	await expect(blase).toHaveCount(0);
});

test('Rundgang: ausgeschaltet in der Verwaltung heißt weg -- Angebot wie Menüeintrag', async ({ page, request }) => {
	const event = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, rundgangEnabled: false } });

	try {
		await anmelden(page);
		await expect(page.getByText('Neu hier?')).toBeHidden();
		await page.getByRole('button', { name: 'Menü' }).click();
		await expect(page.getByRole('button', { name: 'Rundgang', exact: true })).toHaveCount(0);
		// Die anderen Menüeinträge stehen weiterhin -- es fällt genau einer weg.
		await expect(page.getByRole('button', { name: 'Restmengen' })).toBeVisible();
	} finally {
		await request.patch(`${API_BASE}/event`, { data: { ...event, rundgangEnabled: true } });
	}
});
