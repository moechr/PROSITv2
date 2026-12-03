import { expect, test, type Page } from './fixtures';

/**
 * Deckt das Scroll-Modell der Bedienung in BEIDEN Startarten ab.
 *
 * Vorgeschichte, die diese Tests erklärt: Ein erster Anlauf machte die Seite
 * generell bildschirmfest (Commit 6dfbb9e) und wurde zurückgenommen
 * (10379c7), weil iOS Safari im Tab seine Leisten nur einklappt, solange das
 * DOKUMENT scrollt -- die untere Adressleiste lag danach dauerhaft über der
 * Bedienleiste und "Tische" war nicht mehr antippbar. Playwright konnte das
 * strukturell nicht zeigen (keine dynamische Browser-Chrome), der Fehler fiel
 * erst auf dem Gerät auf.
 *
 * Deshalb jetzt zwei Modi, unterschieden über `html[data-standalone]`
 * (gesetzt in routes/+layout.svelte aus `navigator.standalone`/`display-mode`)
 * -- und deshalb ein ATTRIBUT statt einer reinen Media Query: nur so lässt
 * sich der Startbildschirm-Fall hier überhaupt prüfen.
 *
 * Nachtrag 2026-09-02: Das Bottom-Nav ("Tische"/"Bestellungen") ist komplett
 * weg (hands-on gewünscht: "wäre es denkbar, bestellungen mit dem status
 * button zu kombinieren?") -- "Bestellungen" ist jetzt ein Kopf-Knopf auf der
 * Tischliste, "Tische" erreicht man über den Zurück-Pfeil in jeder Ansicht.
 * Die Tests hier prüfen seither, dass `.content` die ganze Shell ALLEIN
 * ausfüllt (kein Geschwister mehr, das sich den Platz teilt) und bis exakt
 * an den unteren Bildschirmrand reicht, statt (wie vorher) an eine Leiste
 * davor.
 */

async function anmelden(page: Page, standalone: boolean) {
	await page.setViewportSize({ width: 390, height: 700 });
	if (standalone) {
		// `navigator.standalone` vortäuschen statt das Attribut selbst zu
		// setzen: so läuft die echte Erkennung aus routes/+layout.svelte mit
		// durch, nicht nur die CSS dahinter. (Das Attribut direkt zu setzen
		// scheiterte zudem daran, dass `addInitScript` läuft, bevor es ein
		// `documentElement` gibt.)
		await page.addInitScript(() =>
			Object.defineProperty(window.navigator, 'standalone', { value: true, configurable: true })
		);
	}
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
}

test('Startbildschirm: nur die Liste scrollt, das Dokument steht fest', async ({ page }) => {
	await anmelden(page, true);

	const doc = await page.evaluate(() => ({
		sh: document.documentElement.scrollHeight,
		ch: document.documentElement.clientHeight
	}));
	expect(doc.sh, 'Das Dokument scrollt trotzdem').toBeLessThanOrEqual(doc.ch + 1);

	const region = page.locator('.scroll-region');
	await expect(region).toBeVisible();
	expect(
		await region.evaluate((el) => el.scrollHeight > el.clientHeight),
		'Die Liste scrollt gar nicht'
	).toBe(true);

	// Der Kopf darf sich beim Scrollen keinen Pixel bewegen.
	const kopfVorher = await page.locator('.sticky-head').boundingBox();
	await region.hover();
	await page.mouse.wheel(0, 2000);
	await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	expect(await page.locator('.sticky-head').boundingBox()).toEqual(kopfVorher);

	// Ohne Bottom-Nav füllt `.content` die ganze Shell allein -- die Liste
	// reicht also bis exakt an den unteren Bildschirmrand, nicht mehr an eine
	// Leiste davor. Die frühere Kernaussage ("Leiste ganz sichtbar, nicht
	// abgeschnitten") gilt jetzt für die Shell selbst.
	const regionBox = (await region.boundingBox())!;
	const shellBox = (await page.locator('.shell').boundingBox())!;
	expect(Math.round(shellBox.y + shellBox.height), 'Inhalt ragt unten heraus').toBeLessThanOrEqual(700);
	expect(
		Math.round(regionBox.y + regionBox.height),
		'Liste endet nicht am unteren Rand der Shell'
	).toBeLessThanOrEqual(Math.round(shellBox.y + shellBox.height) + 1);
});

test('Startbildschirm: Sheets sitzen am unteren Bildschirmrand auf (kein Bottom-Nav mehr im Weg)', async ({ page }) => {
	// `--bottom-nav-total-height` (an das Sheets weiterhin andocken) ist seit
	// dem Wegfall des Bottom-Nav nur noch `--safe-bottom` (siehe
	// (bedienung)/+layout.svelte) -- die Andockstelle ist jetzt schlicht der
	// untere Bildschirmrand, nicht mehr eine Leiste davor.
	await anmelden(page, true);
	await page.getByRole('button', { name: /Stammtisch(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: 'Bier 0,5l', exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();

	const senden = (await page.getByRole('button', { name: 'Bestellung senden' }).boundingBox())!;
	expect(Math.round(senden.y + senden.height), '"Bestellung senden" ragt unten heraus').toBeLessThanOrEqual(700);
});

test('Startbildschirm: auch Bestellungen hat einen festen Kopf und eine eigene Scroll-Box', async ({ page }) => {
	await anmelden(page, true);
	// Kein Bottom-Nav-Link mehr -- der neue Kopf-Knopf auf der Tischliste.
	await page.getByRole('button', { name: 'Meine Bestellungen', exact: true }).click();
	await page.waitForURL('**/my-orders');

	const region = page.locator('.scroll-region');
	await expect(region).toBeVisible();
	const doc = await page.evaluate(() => ({
		sh: document.documentElement.scrollHeight,
		ch: document.documentElement.clientHeight
	}));
	expect(doc.sh, 'Das Dokument scrollt trotzdem').toBeLessThanOrEqual(doc.ch + 1);

	const regionBox = (await region.boundingBox())!;
	const shellBox = (await page.locator('.shell').boundingBox())!;
	expect(Math.round(shellBox.y + shellBox.height), 'Inhalt ragt unten heraus').toBeLessThanOrEqual(700);
	expect(Math.round(regionBox.y + regionBox.height)).toBeLessThanOrEqual(Math.round(shellBox.y + shellBox.height) + 1);
});

test('Startbildschirm: das Dokument ist festgesetzt -- und gibt sich beim Verlassen der Bedienung wieder frei', async ({ page }) => {
	// Der Gummiband-Effekt selbst lässt sich in Chromium nicht nachstellen;
	// prüfbar ist aber, DASS `body` festgesetzt ist (nur das verhindert ihn auf
	// iOS) -- und vor allem, dass die Regel nicht in andere Ansichten
	// durchschlägt: Component-CSS bleibt nach dem Wegnavigieren geladen, eine
	// ungeschützte Regel würde die Verwaltung unscrollbar machen.
	await anmelden(page, true);
	expect(await page.evaluate(() => getComputedStyle(document.body).position)).toBe('fixed');

	// Bewusst CLIENTSEITIG weg (Menü -> Abmelden), nicht per `page.goto`: ein
	// vollständiger Neuaufbau lädt das CSS der Bedienung gar nicht erst mit,
	// das Leck wäre damit gar nicht nachstellbar. Genau das ist beim ersten
	// Anlauf dieses Tests passiert -- er war grün, ohne etwas zu prüfen.
	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('button', { name: 'Abmelden' }).click();
	await page.waitForURL((url) => url.pathname === '/');

	await expect
		.poll(() => page.evaluate(() => getComputedStyle(document.body).position))
		.not.toBe('fixed');
	expect(
		await page.evaluate(() => getComputedStyle(document.documentElement).overflow),
		'Andere Ansichten blieben unscrollbar'
	).not.toBe('hidden');
});

test('Browser-Tab: das Dokument scrollt weiterhin (sonst klappt Safari seine Leisten nie ein)', async ({ page }) => {
	await anmelden(page, false);

	const doc = await page.evaluate(() => ({
		sh: document.documentElement.scrollHeight,
		ch: document.documentElement.clientHeight
	}));
	expect(doc.sh, 'Das Dokument scrollt nicht mehr -- genau der Fehler von 6dfbb9e').toBeGreaterThan(doc.ch);

	// Hin und zurück über die neuen Wege (kein Bottom-Nav mehr): Kopf-Knopf
	// "Bestellungen" auf der Tischliste, Zurück-Pfeil auf `/my-orders`.
	await page.getByRole('button', { name: 'Meine Bestellungen', exact: true }).click();
	await page.waitForURL('**/my-orders');
	await page.getByRole('button', { name: 'Zurück zu den Tischen' }).click();
	await page.waitForURL('**/tables');
});

test('Startbildschirm: ein offenes Sheet sperrt die Liste dahinter und gibt sie danach wieder frei', async ({ page }) => {
	await anmelden(page, true);
	await page.getByRole('button', { name: /Stammtisch(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);

	const region = page.locator('.scroll-region');
	await region.hover();
	await page.mouse.wheel(0, 1200);
	await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	await region.evaluate((el) => (el.scrollTop = 0));

	await page.getByRole('button', { name: 'Bier 0,5l', exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await expect(page.locator('.cart-drawer')).toBeVisible();

	await page.mouse.move(50, 250);
	await page.mouse.wheel(0, 1200);
	await page.waitForTimeout(200);
	expect(await region.evaluate((el) => el.scrollTop), 'Liste scrollt hinter dem Warenkorb mit').toBe(0);

	// Der Warenkorb-Knopf im Kopf muss trotz Backdrop den Warenkorb schließen
	// (2026-08-29 genau hier gebrochen: Kopf ohne eigenen Stapelkontext).
	// Seit 2026-11-19 ist die Kopfzeile bei offenem Warenkorb gesperrt
	// (lib/modal.ts). Ein echter Tipp auf das × des Warenkorb-Knopfs fällt auf
	// den Backdrop durch und schließt den Warenkorb trotzdem -- genau das
	// prüft der Klick auf die Bildschirmposition statt auf den Knopf.
	const knopf = (await page.locator('[data-rundgang="warenkorb-knopf"]').boundingBox())!;
	await page.mouse.click(knopf.x + knopf.width / 2, knopf.y + knopf.height / 2);
	await expect(page.locator('.cart-drawer')).toHaveCount(0);

	await region.hover();
	await page.mouse.wheel(0, 1200);
	await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});

test('Startbildschirm: der Andeutungs-Schatten oben nutzt den echten Listenhintergrund, nicht die Sheet-Fläche', async ({
	page
}) => {
	// Hands-on gewünscht (2026-08-29): "wenn man in der scrollliste nicht ganz
	// oben ist, eine kleine andeutung, dass es weiter oben noch was gibt." Die
	// App hat dafür schon eine fertige, in Sheets bewährte CSS-Utility
	// (`.scroll-shadows`, tokens.css) -- hier nur auf die Hauptlisten
	// angewendet, mit `--scroll-shadow-bg` auf `--color-bg` umgebogen (der
	// Utility-Default `--color-surface` passt nur auf Sheet-Flächen, die
	// Listen liegen aber direkt auf der Seiten-Hintergrundfarbe).
	//
	// Reiner CSS-Mechanismus (background-attachment: local/scroll), von
	// Playwright nicht pixelgenau prüfbar -- verifiziert werden die
	// Voraussetzungen: die Utility ist angewendet, sie liest die richtige
	// Hintergrundfarbe, und die Box ist tatsächlich die scrollende (sonst
	// bliebe der Schatten-Layer regungslos oben liegen und der Effekt zeigt
	// nie etwas).
	await anmelden(page, true);
	const region = page.locator('.scroll-region');
	const bg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-bg').trim());
	const d = await region.evaluate((el) => ({
		hatKlasse: el.classList.contains('scroll-shadows'),
		shadowBg: getComputedStyle(el).getPropertyValue('--scroll-shadow-bg').trim(),
		scrollt: el.scrollHeight > el.clientHeight
	}));
	expect(d.hatKlasse).toBe(true);
	expect(d.shadowBg).toBe(bg);
	expect(d.scrollt, 'Box scrollt nicht -- der Andeutungs-Schatten könnte nie erscheinen').toBe(true);
});

test('Startbildschirm: die Verbindungs-Warnung schiebt den Inhalt nicht aus dem Bild', async ({ page }) => {
	// Der ursprünglich gemeldete Fehler (2026-08-29): "die verbindung instabil
	// meldung ... schiebt nun auch die bottom-nav raus". Das Bottom-Nav selbst
	// ist seit 2026-09-02 komplett weg, das zugrunde liegende Muster (Streifen
	// als Flex-Geschwister VOR der Shell, siehe (bedienung)/+layout.svelte)
	// gilt aber unverändert: die Shell muss dafür Platz abgeben, sonst würde
	// JETZT der untere Teil des Inhalts aus dem Bild geschoben.
	await anmelden(page, true);

	// Echtes Offline löst den Streifen sofort aus (die 15s-Staffelung gilt nur
	// für die wacklige Serververbindung, siehe connectionStatus.svelte.ts).
	await page.evaluate(() => window.dispatchEvent(new Event('offline')));
	await expect(page.locator('.banner').first()).toBeVisible({ timeout: 10000 });

	const shell = (await page.locator('.shell').boundingBox())!;
	expect(Math.round(shell.y + shell.height), 'Inhalt ragt trotz Warnung unten heraus').toBeLessThanOrEqual(700);
	await expect(page.getByRole('button', { name: 'Menü' })).toBeVisible();
});

/**
 * Regression 2026-11-19 (hands-on gemeldet: "die schnellsuche ist wohl
 * defekt, die tastatur kommt erst wenn ich nach unten scrolle"): Der
 * Rundgang-Rahmen um ProduktSchnellsuche hatte die Höhenkette unterbrochen,
 * im Startbildschirm-Modus stand die Bildschirmtastatur dadurch hinter der
 * kompletten Artikelliste (~7000px tiefer). Im Browser-Tab trat es nicht auf.
 */
test('Startbildschirm: die Tastatur der Schnellsuche steht sofort unten im Bild', async ({ page }) => {
	await anmelden(page, true);
	await page.getByRole('button', { name: /Stammtisch(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);
	const umschalter = page.getByRole('button', { name: 'Buchstaben-Suche anzeigen' });
	if (await umschalter.isVisible()) await umschalter.click();

	const dock = page.locator('.dock');
	await expect(dock).toBeVisible();
	const box = (await dock.boundingBox())!;
	expect(Math.round(box.y + box.height), 'Tastatur ragt unten heraus').toBeLessThanOrEqual(700);
	expect(Math.round(box.y), 'Tastatur steht unterhalb des Bildschirms').toBeLessThan(700 - 100);

	const ergebnisse = page.locator('.results');
	expect(
		await ergebnisse.evaluate((el) => el.scrollHeight > el.clientHeight),
		'Die Trefferliste scrollt nicht selbst'
	).toBe(true);
});

/**
 * Regression 2026-12-03 (hands-on gemeldet per iPhone-Screenshot: Tastatur
 * "hängt unten drin", darüber eine Bestellung mit "wartet auf Anmeldung"):
 * Die Suche war im Startbildschirm-Modus genau 100% so hoch wie der
 * Scrollbereich -- stand "Gerade abgeschickt" darüber, ragte die Tastatur um
 * genau diese Höhe unten aus dem Bild.
 *
 * Nebenbei geprüft: eine vom Server als "nicht angemeldet" abgelehnte
 * Bestellung zeigt jetzt einen Weg zur Anmeldung statt nur den Status.
 */
test('Startbildschirm: Tastatur bleibt im Bild, auch wenn "Gerade abgeschickt" darüber steht', async ({ page }) => {
	await anmelden(page, true);
	await page.getByRole('button', { name: /Stammtisch(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);

	// Server lehnt die Bestellung als "nicht angemeldet" ab -> sie bleibt
	// sichtbar in "Gerade abgeschickt" stehen (wie auf dem iPhone).
	await page.route('**/orders', (route) =>
		route.request().method() === 'POST'
			? route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"unauthorized"}' })
			: route.continue()
	);

	const suche = page.getByRole('button', { name: 'Buchstaben-Suche anzeigen' });
	const kacheln = page.getByRole('button', { name: 'Kategorie-Kacheln anzeigen' });
	if (await kacheln.isVisible()) await kacheln.click();
	await page.locator('.product-row').first().click();
	await page.getByRole('button', { name: /Bon prüfen/ }).click();
	await page.getByRole('dialog', { name: 'Warenkorb' }).getByRole('button', { name: 'Bestellung senden' }).click();

	await expect(page.getByText('wartet auf Anmeldung')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Jetzt anmelden' })).toBeVisible();

	await suche.click();
	const dock = page.locator('.dock');
	await expect(dock).toBeVisible();
	const box = (await dock.boundingBox())!;
	expect(Math.round(box.y + box.height), 'Tastatur ragt unten heraus').toBeLessThanOrEqual(700);
	await expect(page.getByText('wartet auf Anmeldung')).toBeVisible();
});
