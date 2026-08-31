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

	// Und der Indikator gehört genau dieser Box: sie endet oberhalb der Leiste.
	const regionBox = (await region.boundingBox())!;
	const navBox = (await page.locator('.bottom-nav').boundingBox())!;
	expect(Math.round(regionBox.y + regionBox.height)).toBeLessThanOrEqual(Math.round(navBox.y) + 1);

	// Die Leiste muss GANZ sichtbar sein (hands-on gemeldet, 2026-08-29: "das
	// bottom-nav ist nun halb abgeschnitten") -- passiert, sobald die Shell
	// auch nur ein paar Pixel höher ist als die sichtbare Fläche, weil die
	// Leiste als letztes Kind dann unten herausrutscht.
	expect(Math.round(navBox.y + navBox.height), 'Bedienleiste ragt unten heraus').toBeLessThanOrEqual(700);
	expect(navBox.height, 'Bedienleiste ist gestaucht').toBeGreaterThanOrEqual(56);
});

test('Startbildschirm: Sheets sitzen weiterhin genau auf der Bedienleiste auf', async ({ page }) => {
	// Die Leiste ist hier `position: static` statt `fixed` -- die Sheets docken
	// aber unverändert über `--bottom-nav-total-height` an. Diese Rechnung muss
	// zur tatsächlichen Leistenhöhe passen, sonst verschwindet "Bestellung
	// senden" wieder darunter (am 2026-08-29 schon einmal passiert).
	await anmelden(page, true);
	await page.getByRole('button', { name: /Stammtisch(?!\d)/ }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: 'Bier 0,5l', exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();

	const nav = (await page.locator('.bottom-nav').boundingBox())!;
	const senden = (await page.getByRole('button', { name: 'Bestellung senden' }).boundingBox())!;
	expect(Math.round(senden.y + senden.height), '"Bestellung senden" ragt in die Leiste').toBeLessThanOrEqual(
		Math.round(nav.y) + 1
	);
});

test('Startbildschirm: auch Bestellungen hat einen festen Kopf und eine eigene Scroll-Box', async ({ page }) => {
	await anmelden(page, true);
	await page.getByRole('link', { name: /Bestellungen/ }).click();
	await page.waitForURL('**/my-orders');

	const region = page.locator('.scroll-region');
	await expect(region).toBeVisible();
	const doc = await page.evaluate(() => ({
		sh: document.documentElement.scrollHeight,
		ch: document.documentElement.clientHeight
	}));
	expect(doc.sh, 'Das Dokument scrollt trotzdem').toBeLessThanOrEqual(doc.ch + 1);

	const regionBox = (await region.boundingBox())!;
	const navBox = (await page.locator('.bottom-nav').boundingBox())!;
	expect(Math.round(regionBox.y + regionBox.height)).toBeLessThanOrEqual(Math.round(navBox.y) + 1);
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

	// Die Bedienleiste muss im sichtbaren Bereich liegen und anklickbar sein.
	const nav = (await page.locator('.bottom-nav').boundingBox())!;
	expect(nav.y + nav.height).toBeLessThanOrEqual(700 + 1);
	await page.getByRole('link', { name: /Bestellungen/ }).click();
	await page.waitForURL('**/my-orders');
	await page.getByRole('link', { name: /Tische/ }).click();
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

	// Der Warenkorb-Knopf im Kopf muss trotz Backdrop klickbar bleiben
	// (2026-08-29 genau hier gebrochen: Kopf ohne eigenen Stapelkontext).
	await page.getByRole('button', { name: 'Warenkorb' }).click();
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

test('Startbildschirm: die Verbindungs-Warnung schiebt die Bedienleiste nicht mehr aus dem Bild', async ({ page }) => {
	// Der ursprünglich gemeldete Fehler (2026-08-29): "die verbindung instabil
	// meldung ... schiebt nun auch die bottom-nav raus". Ursache war, dass der
	// Streifen im Root-Layout VOR der Shell steht und im Startbildschirm-Modus
	// zusätzlich Platz beanspruchte, während die Shell weiterhin die volle
	// Body-Höhe belegte. Behoben, indem `body` dort eine Flex-Spalte ist und
	// die Shell nur noch den Rest nimmt (siehe (bedienung)/+layout.svelte).
	await anmelden(page, true);

	// Echtes Offline löst den Streifen sofort aus (die 15s-Staffelung gilt nur
	// für die wacklige Serververbindung, siehe connectionStatus.svelte.ts).
	await page.evaluate(() => window.dispatchEvent(new Event('offline')));
	await expect(page.locator('.banner').first()).toBeVisible({ timeout: 10000 });

	const nav = (await page.locator('.bottom-nav').boundingBox())!;
	expect(Math.round(nav.y + nav.height), 'Bedienleiste ragt trotz Warnung unten heraus').toBeLessThanOrEqual(700);
	expect(nav.height, 'Bedienleiste ist gestaucht').toBeGreaterThanOrEqual(56);
	await expect(page.getByRole('link', { name: /Tische/ })).toBeVisible();
});
