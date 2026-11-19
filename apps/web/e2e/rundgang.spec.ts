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
 * - Er erklärt mit festen Beispielen statt mit Live-Daten, deckt bei
 *   "Unterwegs" nicht den Kasten zu und führt über den Zahldialog, wenn der
 *   als Vollbild aufgeht (hands-on gemeldet 2026-10-04).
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

/**
 * Die Dev-Datenbank ist geteilter Zustand: Andere Specs schalten
 * Sofortabrechnung um und geben sie nicht immer so zurück, wie sie sie fanden.
 * Der Rundgang verzweigt aber genau daran (Zahldialog-Schritt), also setzt jeder
 * Test hier seinen Ausgangswert ausdrücklich und stellt den alten danach wieder her.
 */
let eventVorher: Record<string, unknown> | null = null;

async function setzeSofortabrechnung(request: import('./fixtures').APIRequestContext, an: boolean) {
	const event = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, sofortabrechnungEnabled: an } });
}

/**
 * Holt eine Tischzeile in den freien Streifen zwischen dem festen Kopf der Liste
 * und der Sprechblase -- so, wie es eine Bedienung täte.
 *
 * Mittig scrollen (`scrollIntoView({ block: 'center' })`) reicht nicht mehr: Mit
 * dem Beispielbild nimmt die Blase im Lesezustand gut die Hälfte des
 * Bildschirms, und die Mitte liegt dann darunter. Antippen lässt sich jede
 * Zeile trotzdem -- sie muss nur im sichtbaren Streifen stehen.
 */
async function zeileInsBild(zeile: import('./fixtures').Locator) {
	// Erst den Rundgang seinen eigenen Scroll machen lassen: 60 ms nach jedem
	// Schrittwechsel holt er sein Ziel (hier die ERSTE Tischzeile) sanft in den
	// Streifen, wenn es draußen liegt. Scrolle ich vorher los, steht dieses Ziel
	// oben außer Sicht, er scrollt dagegen an, und die Zeile wandert unter dem
	// Klick (Log: "element is not stable", mal vom Kopf, mal von der Blase
	// abgefangen). Eine Bedienung liest erst und scrollt dann -- der Test auch.
	await zeile.page().waitForTimeout(150);
	// Nachsteuern statt einmal scrollen: Der Platzhalter am Seitenende
	// (--rundgang-reserve) entsteht erst, nachdem die Blase gemessen wurde. Ist
	// das Dokument beim ersten Scrollen noch zu kurz, wird der Scroll
	// abgeschnitten und die Zeile landet in der Blase (zeitabhängig, deshalb mal
	// ja, mal nein). Solange wiederholen, bis sie im freien Streifen steht.
	await expect(async () => {
		const steht = await zeile.evaluate((el) => {
			const kopf = document.querySelector('.sticky-head')?.getBoundingClientRect().bottom ?? 0;
			const blase =
				document.querySelector('[role="dialog"][aria-label="Rundgang"]')?.getBoundingClientRect().top ??
				window.innerHeight;
			const r = el.getBoundingClientRect();
			if (r.top >= kopf && r.bottom <= blase) return true;
			window.scrollBy(0, r.top - kopf - 8);
			return false;
		});
		expect(steht).toBe(true);
	}).toPass({ timeout: 5000 });
}

test.beforeEach(async ({ request }) => {
	eventVorher = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await setzeSofortabrechnung(request, false);
	await tischAbraeumen(request);
});

test.afterEach(async ({ request }) => {
	await tischAbraeumen(request);
	if (eventVorher) await request.patch(`${API_BASE}/event`, { data: eventVorher });
});

/** Führt bis zum Schritt "Absenden" -- der Warenkorb ist gefüllt und offen. */
async function bisZumAbsenden(page: import('./fixtures').Page) {
	await anmelden(page);
	await page.getByRole('button', { name: 'Rundgang starten' }).click();
	const blase = page.getByRole('dialog', { name: 'Rundgang' });
	await blase.getByRole('button', { name: 'Weiter' }).click();

	const zeile = page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) });
	await zeileInsBild(zeile);
	await zeile.click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb', exact: true }).click();
	await expect(blase.getByRole('heading', { name: 'Prüfen und ändern' })).toBeVisible();
	await blase.getByRole('button', { name: 'Weiter' }).click();
	await expect(blase.getByRole('heading', { name: 'Absenden' })).toBeVisible();
	return blase;
}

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
	// Das Beispiel steht fest in der Blase (hands-on gemeldet, 2026-10-04: "die
	// beispiele ... sieht man bei einer blanko demo nicht"): Die Tischzeile samt
	// "in Arbeit"-Angabe und €-Zeichen, unabhängig davon, ob an irgendeinem
	// Tisch gerade etwas los ist.
	await expect(blase.getByText('Beispiel', { exact: true })).toBeVisible();
	await expect(blase.getByText('Tisch 12')).toBeVisible();
	await expect(blase.getByText('3 in Arbeit').first()).toBeVisible();
	// Ab hier KEIN "Weiter" mehr, solange es eine Aufgabe gibt -- genau das
	// ist der Prüfgegenstand.
	await expect(blase.getByRole('button', { name: 'Weiter' })).toHaveCount(0);

	// Die Sprechblase steht unten im Bild, dieser Tisch liegt in der langen
	// Liste darunter -- also erst hochscrollen, genau wie eine Bedienung es
	// täte. Dass die Liste dafür überhaupt genug Weg hat, stellt die Reserve
	// am body sicher (--rundgang-reserve, tokens.css). Bewusst nicht der
	// angeleuchtete erste Tisch: Antippbar bleiben muss JEDER.
	const zeile = page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) });
	await zeileInsBild(zeile);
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
	// Der echte Kasten "Gerade abgeschickt" ist nach zwei Sekunden weg -- das
	// Beispiel in der Blase bleibt (hands-on gemeldet, 2026-10-04: "bei
	// unterwegs sieht man nicht, dass es abgeschickt wurde").
	await expect(blase.getByText('Gerade abgeschickt', { exact: true })).toBeVisible();
	await expect(blase.getByText('wird gesendet', { exact: true })).toBeVisible();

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
	await zeileInsBild(zeile);
	await zeile.click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb', exact: true }).click();
	await expect(blase.getByText('Prüfen und ändern')).toBeVisible();

	// Vertippt: Warenkorb wieder zu. Der Rundgang geht mit zurück, statt auf
	// eine Schublade zu zeigen, die nicht mehr offen ist.
	// Seit 2026-11-19 ist die Kopfzeile bei offenem Warenkorb gesperrt
	// (lib/modal.ts) -- geschlossen wird über Escape bzw. den Hintergrund.
	await page.keyboard.press('Escape');
	await expect(blase.getByText('Öffne den Warenkorb')).toBeVisible();

	// Und wieder auf: er zieht erneut nach.
	await page.getByRole('button', { name: 'Warenkorb', exact: true }).click();
	await expect(blase.getByText('Prüfen und ändern')).toBeVisible();

	// Ganz zurück zur Tischliste -- auch das holt den passenden Schritt.
	await page.keyboard.press('Escape');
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

test.describe('auf dem Telefon', () => {
	// Die drei Fehler vom 2026-10-04 zeigten sich alle erst auf einem schmalen
	// Bildschirm: Breit sitzt die Blase klein in der Mitte und deckt kaum etwas.
	test.use({ viewport: { width: 390, height: 844 } });

	test('"Unterwegs" deckt den Kasten "Gerade abgeschickt" nicht zu', async ({ page }) => {
		// Hands-on gemeldet (2026-10-04): "bei unterwegs sieht man nicht, dass es
		// abgeschickt wurde, das ist überdeckt". Ursache: Nach "Absenden" (Ziel
		// unten) saß die Blase OBEN -- und blieb dort, weil der Schritt "Unterwegs"
		// keinen Platz neu bestimmte. Genau dort steht aber der Kasten.
		const blase = await bisZumAbsenden(page);
		await expect(blase).toHaveClass(/\boben\b/); // Voraussetzung: sie sitzt oben

		await page.getByRole('button', { name: 'Bestellung senden' }).click();
		await expect(blase.getByRole('heading', { name: 'Unterwegs' })).toBeVisible();
		await expect(blase).not.toHaveClass(/\boben\b/);

		// Und sie liegt tatsächlich am UNTEREN Rand, nicht im Kopfbereich, in dem
		// der Kasten erscheint. Gemessen wird die Unterkante: Wie hoch die Blase
		// ist, hängt vom Text ab (mit Beispielbild gut die Hälfte), wo sie endet
		// nicht.
		const box = await blase.boundingBox();
		expect(box!.y + box!.height).toBeGreaterThan(844 - 40);
	});

	test('"Unterwegs" sitzt auch dann unten, wenn der Kasten schon wieder weg ist', async ({ page }) => {
		// Der echte Kasten räumt sich zwei Sekunden nach der Bestätigung selbst weg
		// (outbox.svelte.ts) -- im schnellen Normalfall fehlt er also, sobald der
		// Rundgang ihn messen will. Der Test oben läuft, solange er noch steht, und
		// würde die Korrektur deshalb gar nicht bemerken: Dann bestimmt der Kasten
		// selbst den Platz der Blase. Hier verschwindet er absichtlich sofort, wie
		// in dem Fall, den die Bedienung gemeldet hat (2026-10-04).
		const blase = await bisZumAbsenden(page);
		await expect(blase).toHaveClass(/\boben\b/); // Voraussetzung: sie sitzt oben

		await page.evaluate(() => {
			// Der Kasten verliert sein Ziel-Attribut, sobald er auftaucht -- für den
			// Rundgang ist er damit "nicht da". Der Beobachter läuft vor dem nächsten
			// Bild und damit vor der nächsten Messung.
			new MutationObserver(() => {
				document.querySelectorAll('[data-rundgang="gerade-abgeschickt"]').forEach((el) => el.removeAttribute('data-rundgang'));
			}).observe(document.body, { subtree: true, childList: true });
		});

		await page.getByRole('button', { name: 'Bestellung senden' }).click();
		await expect(blase.getByRole('heading', { name: 'Unterwegs' })).toBeVisible();
		await expect(blase).not.toHaveClass(/\boben\b/);
	});

	test('mit Sofortabrechnung führt der Rundgang über den Zahldialog -- dahinter ist nichts klickbar', async ({
		page,
		request
	}) => {
		// Hands-on gemeldet (2026-10-04): "was macht die ausgabe ist je nach konfig
		// nicht klickbar da das bezahlen fenster überlagert ist". Der Zahldialog
		// ist ein VOLLBILD-Sheet; mit Sofortabrechnung geht er nach jedem Absenden
		// von allein auf und begräbt den Status-Knopf.
		await setzeSofortabrechnung(request, true);
		const blase = await bisZumAbsenden(page);

		await page.getByRole('button', { name: 'Bestellung senden' }).click();
		await expect(blase.getByRole('heading', { name: 'Der Zahldialog' })).toBeVisible();

		// Die Voraussetzung, damit der Test etwas beweist: Der Status-Knopf ist
		// jetzt wirklich nicht erreichbar.
		await expect(
			page.getByRole('button', { name: 'Status öffnen' }).click({ trial: true, timeout: 1500 })
		).rejects.toThrow();

		// Der Rundgang zeigt aufs Kreuz, und das ist antippbar.
		await page.locator('[data-rundgang="zahldialog-schliessen"]').click();
		await expect(blase.getByRole('heading', { name: 'Unterwegs' })).toBeVisible();

		await blase.getByRole('button', { name: 'Weiter' }).click();
		await expect(blase.getByRole('heading', { name: 'Was macht die Ausgabe?' })).toBeVisible();
		// Und nun lässt sich der Status-Knopf wirklich tippen.
		await page.getByRole('button', { name: 'Status öffnen' }).click();
		await expect(
			blase.getByRole('heading', { name: 'Kassieren' }).or(blase.getByRole('heading', { name: 'Deine ganze Schicht' }))
		).toBeVisible();
	});

	test('ohne Sofortabrechnung gibt es den Zahldialog-Schritt gar nicht', async ({ page }) => {
		const blase = await bisZumAbsenden(page);
		await page.getByRole('button', { name: 'Bestellung senden' }).click();
		// Direkt zu "Unterwegs", ohne Umweg über einen Dialog, den es nicht gibt.
		await expect(blase.getByRole('heading', { name: 'Unterwegs' })).toBeVisible();
		await expect(blase.getByRole('heading', { name: 'Der Zahldialog' })).toHaveCount(0);
	});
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
