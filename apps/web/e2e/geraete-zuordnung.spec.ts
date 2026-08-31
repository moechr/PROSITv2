import { expect, test } from './fixtures';
import { stellePersonSicher } from './testDaten.js';

/**
 * Feste Geräte-Zuordnung (Ebene 11, Festprofil).
 *
 * Der Anlass ist der Aufbau: Bis hierher steckte die Ausgabestelle allein in
 * der URL, also im Lesezeichen des jeweiligen Displays -- an jedem Gerät
 * musste sie neu gewählt werden, und beim Umzug ans nächste Fest war sie weg.
 *
 * Geprüft wird das, was der Bediener tatsächlich sieht: In der Verwaltung eine
 * Ausgabestelle zuweisen, danach öffnet dieses Gerät sie von selbst -- und der
 * Weg über die Liste bleibt trotzdem erreichbar (sonst käme man nie mehr an
 * eine andere Station).
 */

/**
 * "Heino" ist eine reine Test-Fixture, kein Teil des Demo-Seeds -- die Spec
 * braucht eine Person, deren Anmeldung sie umstellen darf, ohne die drei
 * Demo-Personen zu verbiegen, auf die andere Specs bauen. Bis 2026-08-31 lag
 * sie zufällig in der geteilten Entwicklungsdatenbank herum, angelegt von
 * einem früheren Lauf; gegen eine frisch aufgebaute Datenbank fiel die Spec
 * deshalb um. Siehe testDaten.ts.
 */
test.beforeEach(async ({ request }) => {
	await stellePersonSicher(request, 'Heino', ['bedienung', 'station'], 'station');
});

test('Ein zugeordnetes Gerät öffnet seine Ausgabestelle von selbst', async ({ page, browser, request }) => {
	// Mehr Zeit als der Standard: Der Test fährt bewusst den ganzen Weg ab --
	// zwei Geräte anmelden, in der Verwaltung zuordnen, das Display zweimal
	// neu öffnen. Ihn zu kürzen hieße, den eigentlichen Betriebsfall
	// wegzulassen.
	test.setTimeout(90_000);

	const { stations } = await request.get('http://localhost:3000/stations').then((r) => r.json());
	const station = stations[0];
	expect(station, 'keine Ausgabestelle im Seed -- Dev-DB prüfen').toBeTruthy();

	// Eigener Kontext = eigene Geräte-Kennung (sie hängt am Browser-Speicher).
	const zweitesGeraet = await browser.newContext();
	const tablet = await zweitesGeraet.newPage();
	try {
		await tablet.goto('/');
		await tablet.getByLabel('Personal').selectOption({ label: 'Heino' });
		await tablet.getByLabel('Ansicht').selectOption({ label: 'Ausgabestelle' });
		await tablet.getByRole('button', { name: 'Einloggen' }).click();
		// Ohne Zuordnung landet es wie bisher in der Auswahlliste.
		await tablet.waitForURL('**/station');
		await expect(tablet.getByRole('heading', { name: 'Ausgabestelle wählen' })).toBeVisible();

		// In der Verwaltung zuweisen -- über die Oberfläche, nicht per API:
		// Genau dieser Handgriff soll beim Aufbau funktionieren.
		await page.goto('/');
		await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
		await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
		await page.getByRole('button', { name: 'Einloggen' }).click();
		await page.waitForURL('**/verwaltung');
		await page.goto('/verwaltung/geraete');

		// Über die Geräte-Kennung statt über den Namen: In der geteilten
		// Entwicklungs-Datenbank steht aus früheren Läufen noch mehr als ein
		// Gerät namens "Heino" in der Liste, und dann würde die Zuordnung am
		// falschen gesetzt -- der Test sähe grün aus, ohne etwas zu prüfen.
		const geraeteId = await tablet.evaluate(() => localStorage.getItem('prosit-device-id'));
		const zeile = page.locator(`.devices li[data-geraet="${geraeteId}"]`);
		await expect(zeile).toBeVisible({ timeout: 15000 });
		await zeile.getByRole('combobox').selectOption({ label: station.name });
		// Serverseitig prüfen, nicht im Auswahlfeld: Dessen Wert setzt der
		// Browser schon beim Antippen -- die Prüfung wäre grün, auch wenn das
		// Speichern fehlschlägt.
		await expect
			.poll(
				async () =>
					(await request.get(`http://localhost:3000/devices/${geraeteId}/role`).then((r) => r.json())).role
						?.stationId,
				{ timeout: 15000 }
			)
			.toBe(station.id);

		// Zuerst der Aufbautag: Das Gerät meldet sich zum ERSTEN Mal an. Auch
		// dann gehört es sofort in seine Ausgabestelle -- sonst wirkte die
		// Zuordnung ausgerechnet beim Einrichten noch nicht, sondern erst beim
		// nächsten Einschalten. (Vom iPhone aus hands-on aufgefallen,
		// 2026-08-27: "das iphone öffnet die zugewiesene seite nicht".)
		await tablet.evaluate(() => localStorage.removeItem('prosit-session-token'));
		await tablet.goto('/');
		await tablet.getByLabel('Personal').selectOption({ label: 'Heino' });
		await tablet.getByLabel('Ansicht').selectOption({ label: 'Ausgabestelle' });
		await tablet.getByRole('button', { name: 'Einloggen' }).click();
		await tablet.waitForURL(`**/station/${station.id}`, { timeout: 15000 });

		// Und danach bei jedem Einschalten -- über die Ausgabe-Übersicht ...
		await tablet.goto('/station');
		await tablet.waitForURL(`**/station/${station.id}`, { timeout: 15000 });

		// ... und genauso über die blanke Serveradresse. Das ist der Fall, den
		// ein Stationsrechner morgens fährt: einschalten, Browser öffnet die
		// Adresse, Ausgabestelle steht da -- ohne einen einzigen Tipper.
		await tablet.goto('/');
		await tablet.waitForURL(`**/station/${station.id}`, { timeout: 15000 });

		// Und der Weg zur Liste bleibt offen -- ein Sprung, der sie unerreichbar
		// macht, wäre schlimmer als gar keiner. Über das Menü, also eine
		// Navigation INNERHALB der App; nur das Einschalten springt.
		//
		// Bewusst NICHT über den Ansichts-Umschalter: Den sieht eine Person mit
		// nur einer freigegebenen Ansicht gar nicht (Entscheidung 2026-08-26)
		// -- und das ist der Normalfall an einem Stationsdisplay. Ohne den
		// eigenen Eintrag wäre so ein Gerät in seiner Station gefangen.
		await tablet.getByRole('button', { name: 'Menü' }).click();
		await tablet.getByRole('link', { name: 'Andere Ausgabestelle wählen' }).click();
		await tablet.waitForURL('**/station');
		// Negative Aussage ("es springt NICHT weg"), deshalb mit Wartezeit: Die
		// Zuordnung wird asynchron geholt. Ohne die Pause wäre die Überschrift
		// auch dann noch da, wenn der Sprung eine Zehntelsekunde später doch
		// käme -- der Test sähe grün aus und prüfte nichts (genau so hat er
		// beim ersten Versuch die entfernte Sperre durchgewunken).
		await tablet.waitForTimeout(2000);
		await expect(tablet).toHaveURL(/\/station$/);
		await expect(tablet.getByRole('heading', { name: 'Ausgabestelle wählen' })).toBeVisible();
	} finally {
		// Aufräumen: Die Zuordnung ist geteilter Zustand und würde sonst
		// nachfolgende Läufe beeinflussen.
		const deviceId = await tablet.evaluate(() => localStorage.getItem('prosit-device-id')).catch(() => null);
		if (deviceId) await request.delete(`http://localhost:3000/devices/${deviceId}/role`);
		await zweitesGeraet.close();
	}
});
