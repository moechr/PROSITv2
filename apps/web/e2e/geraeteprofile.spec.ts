import { expect, test } from './fixtures';

/**
 * Auto-Provisionierung, Verwaltungs-Oberfläche (Ebene 11).
 *
 * Anders als die Geräte-Übersicht (`geraete-uebersicht.spec.ts`, Browser-
 * Kennung) geht es hier um Geräte, die es noch gar nicht gibt: ein Profil am
 * Hostnamen, das die Werkbank vorbereitet, bevor die Maschine existiert.
 * Server-seitig durchgestochen in `apps/server/src/routes/provisioning.test.ts`
 * und in einer echten VM (siehe Session-Notizen); hier wird nur die
 * Oberfläche selbst geprüft -- kann man ein Profil anlegen, sieht man es
 * danach, lässt es sich wieder löschen.
 */

test('Aufbaufenster öffnen und schließen', async ({ page, request }) => {
	// Ausgangszustand selbst herstellen statt anzunehmen: Ein von Hand
	// geöffnetes Fenster (z. B. aus einem echten Aufbau) darf diesen Test
	// nicht verfälschen -- genau das ist hier einmal passiert.
	await request.post('http://localhost:3000/provisioning-window', { data: { minutes: 0 } });

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.goto('/verwaltung/geraete');

	await expect(page.getByText('Aufbaumodus ist geschlossen')).toBeVisible({ timeout: 15000 });
	await page.getByRole('button', { name: '1 Stunde öffnen' }).click();
	await expect(page.getByText('Aufbaumodus offen')).toBeVisible({ timeout: 10000 });

	await page.getByRole('button', { name: 'Jetzt schließen' }).click();
	await expect(page.getByText('Aufbaumodus ist geschlossen')).toBeVisible({ timeout: 10000 });
});

test('Ein Geräteprofil anlegen, wiederfinden, bearbeiten und löschen', async ({ page, request }) => {
	const hostname = `e2e-station-${Date.now()}`;

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.goto('/verwaltung/geraete');

	try {
		await page.getByRole('button', { name: '+ Neues Geräteprofil' }).click();
		await page.getByPlaceholder('z. B. kueche-pi').fill(hostname);
		await page.getByPlaceholder('z. B. Küchen-Display').fill('E2E-Testdisplay');
		await page.getByLabel('Ansicht').selectOption({ label: 'Ausgabestelle' });

		// Nicht per `hasText` auf dem ganzen <label> filtern: Dessen Textinhalt
		// zählt auch die (unsichtbaren) <option>-Texte des Ansicht-Auswahlfelds
		// mit, und "Ausgabestelle" ist selbst eine der Ansicht-Optionen -- der
		// Filter träfe also zwei Felder statt eines. Der exakte Treffer auf der
		// <span>-Beschriftung selbst umgeht das.
		const stationAuswahl = page
			.locator('.profil-formular label')
			.filter({ has: page.locator('span', { hasText: /^Ausgabestelle$/ }) })
			.locator('select');
		const ersteStation = await stationAuswahl.locator('option').nth(1).textContent();
		await stationAuswahl.selectOption({ index: 1 });
		// Migration 0054: Ansicht beim Einschalten voreinstellen.
		await page.getByLabel('Anzeige beim Einschalten').selectOption({ label: 'Gesamt' });

		await page.getByRole('button', { name: 'Profil speichern' }).click();

		// Wiedergefunden -- per Hostname, nicht per Position: In der geteilten
		// Entwicklungs-Datenbank stehen aus früheren Läufen weitere Profile.
		const zeile = page.locator('.profile li', { hasText: hostname });
		await expect(zeile).toBeVisible({ timeout: 15000 });
		await expect(zeile).toContainText('E2E-Testdisplay');
		await expect(zeile).toContainText('Ausgabestelle');
		if (ersteStation) await expect(zeile).toContainText(ersteStation.trim());
		await expect(zeile).toContainText('noch nicht abgeholt');

		// Serverseitig prüfen, nicht nur im DOM -- das ist der eigentliche Beweis.
		const nachAnlage = await request.get('http://localhost:3000/device-profiles');
		const angelegt = (await nachAnlage.json()).profiles.find((p: { hostname: string }) => p.hostname === hostname);
		expect(angelegt, 'Profil steht nicht in der Datenbank').toBeTruthy();
		expect(angelegt.agentEnabled).toBe(false);
		expect(angelegt.stationAnsicht).toBe('gesamt');
		await expect(zeile).toContainText('(Gesamt)');

		// Bearbeiten: Druck-Agent einschalten.
		await zeile.getByRole('button', { name: 'Bearbeiten' }).click();
		await page.getByRole('checkbox', { name: 'Druck-Agent auf diesem Gerät einrichten' }).check();
		await page.getByRole('button', { name: 'Profil speichern' }).click();
		await expect(zeile).toContainText('Druck-Agent', { timeout: 15000 });

		const nachBearbeitung = await request.get('http://localhost:3000/device-profiles');
		const bearbeitet = (await nachBearbeitung.json()).profiles.find((p: { hostname: string }) => p.hostname === hostname);
		expect(bearbeitet.agentEnabled, 'Bearbeitung kam nicht an -- ein zweites Profil statt einer Aktualisierung?').toBe(
			true
		);
		expect(bearbeitet.stationAnsicht, 'Bearbeiten hat die Ansicht verloren').toBe('gesamt');
	} finally {
		// Aufräumen: geteilte Entwicklungs-Datenbank, ein liegen gebliebenes
		// Testprofil würde künftige Läufe der Liste verfälschen.
		await request.delete(`http://localhost:3000/device-profiles/${hostname}`);
	}

	await page.reload();
	await expect(page.locator('.profile li', { hasText: hostname })).toHaveCount(0, { timeout: 15000 });
});

test('Ein Gerät mit voreingestellter Ansicht springt in die Gesamtübersicht', async ({ page, request }) => {
	// Ein eigener Gerätename je Lauf; `?geraet=` legt ihn im frischen Browser
	// als Gerätekennung fest, genau wie beim Kiosk.
	const geraet = `e2e-ansicht-${Date.now()}`;
	const stationen = await (await request.get('http://localhost:3000/stations')).json();
	const station = (Array.isArray(stationen) ? stationen : stationen.stations)[0];
	const gesetzt = await request.put(`http://localhost:3000/devices/${geraet}/role`, {
		data: { role: 'station', stationId: station.id, name: 'E2E-Ansicht', stationAnsicht: 'gesamt' }
	});
	expect(gesetzt.ok()).toBe(true);

	try {
		await page.goto(`/?geraet=${geraet}`);
		await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
		await page.getByLabel('Ansicht').selectOption({ label: 'Ausgabestelle' });
		await page.getByRole('button', { name: 'Einloggen' }).click();
		await page.waitForURL(`**/station/${station.id}?ansicht=gesamt`, { timeout: 15000 });
		await expect(page.getByRole('tab', { name: 'Gesamt', selected: true })).toBeVisible();
	} finally {
		await request.delete(`http://localhost:3000/devices/${geraet}/role`);
	}
});
