import { expect, test } from '@playwright/test';
import { alsBedienungAnmelden, warteAufServiceWorker } from './pwa-helfer.js';

/**
 * Am Handy gemeldet (2026-08-13): "die app ist nun so super persistent, dass
 * ich diese komplett schließen und öffnen musste. ggfs. auch irgendwo eine
 * Build/Versionsnummer anzeigen lassen".
 *
 * Und der Nachsatz dazu (2026-08-14): "der button zum app neu laden und
 * update checken stört mich. kann die app nicht bei verbindung mit dem server
 * selber abprüfen, ob eine neue version vorliegt und diese dann laden?"
 *
 * Deshalb prüft diese Datei jetzt das Gegenteil von vorher: dass es die
 * Knöpfe NICHT mehr gibt, dass der Stand trotzdem ablesbar bleibt, und dass
 * die App sich selbst um Aktualität kümmert.
 *
 * Gehört in die Build-Suite: im Dev-Server gibt es weder Service Worker noch
 * eine Build-Kennung -- genau die beiden Dinge, um die es hier geht.
 */

test('Das Menü zeigt den Stand der App -- ohne Knöpfe zum Aktualisieren', async ({ page }) => {
	await alsBedienungAnmelden(page);
	await warteAufServiceWorker(page);

	await page.getByRole('button', { name: 'Menü' }).click();

	// Kennung: Zeitpunkt plus kurze Build-Kennung, nicht "dev". Sie bleibt --
	// man muss am Gerät ablesen können, welcher Stand läuft.
	const kennung = page.locator('.build');
	await expect(kennung).toBeVisible();
	await expect(kennung).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} · \w+$/);

	await expect(page.getByRole('button', { name: 'Nach Update suchen' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Alles neu holen' })).toHaveCount(0);
});

test('Die App fragt von selbst nach einem neuen Stand, sobald die Verbindung zurück ist', async ({ page }) => {
	// Der Kern des Wunsches. Gezählt wird `registration.update()` -- genau der
	// Aufruf, mit dem eine PWA beim Server nachfragt, ob es etwas Neues gibt.
	//
	// NICHT über den Netzverkehr: den Abruf von sw.js stößt die Service-Worker-
	// Maschinerie des Browsers an, nicht die Seite, und `page.on('request')`
	// sieht ihn deshalb nie (hier hineingelaufen).
	await page.addInitScript(() => {
		const w = window as unknown as { __updateAufrufe: number };
		w.__updateAufrufe = 0;
		const original = ServiceWorkerRegistration.prototype.update;
		ServiceWorkerRegistration.prototype.update = function (...args) {
			w.__updateAufrufe++;
			return original.apply(this, args);
		};
	});

	await alsBedienungAnmelden(page);
	await warteAufServiceWorker(page);

	const vorher = await page.evaluate(() => (window as unknown as { __updateAufrufe: number }).__updateAufrufe);
	await page.evaluate(() => window.dispatchEvent(new Event('online')));

	await expect
		.poll(() => page.evaluate(() => (window as unknown as { __updateAufrufe: number }).__updateAufrufe), {
			timeout: 20000
		})
		.toBeGreaterThan(vorher);
});

test('Ein bereitstehender Stand wird NICHT geladen, während ein Warenkorb offen ist', async ({ page }) => {
	// Die Absicherung, die den ganzen Automatismus erst verantwortbar macht:
	// ein Neustart mitten im Tippen wäre im Zelt schlimmer als ein alter Stand.
	await alsBedienungAnmelden(page);
	await warteAufServiceWorker(page);
	await page.getByRole('button', { name: 'Stammtisch' }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: 'Bier 0,5l', exact: true }).click();

	// Der Warenkorb ist gespiegelt -- daran erkennt die App "jemand ist
	// mittendrin".
	await expect
		.poll(async () =>
			page.evaluate(() =>
				Object.keys(localStorage).some((k) => k.startsWith('prosit-cart-draft-') && localStorage.getItem(k) !== '[]')
			)
		)
		.toBe(true);

	// Entscheidend fürs Zelt: Auch wenn die App in dieser Zeit nachfragt, lädt
	// sie nicht von selbst neu -- der Warenkorb bleibt stehen. Gemessen an der
	// Seite selbst: ein Neuladen würde den Zähler zurücksetzen.
	await page.evaluate(() => {
		(window as unknown as { __ueberlebt: boolean }).__ueberlebt = true;
		window.dispatchEvent(new Event('online'));
	});
	await page.waitForTimeout(3000);

	expect(await page.evaluate(() => (window as unknown as { __ueberlebt?: boolean }).__ueberlebt === true)).toBe(true);
	await expect(page.getByRole('button', { name: 'Warenkorb' })).toBeVisible();
});

test('Noch nicht zugestellte Bestellungen überstehen einen Neustart der App', async ({ page }) => {
	// Vorher hing dieser Nachweis am Knopf "Alles neu holen". Der ist weg --
	// die Zusage dahinter gilt weiter und wird jetzt über einen echten Neustart
	// geprüft.
	await page.route('**/orders', (route) => route.abort());
	await alsBedienungAnmelden(page);
	await warteAufServiceWorker(page);
	await page.getByRole('button', { name: 'Stammtisch' }).click();
	await page.waitForURL(/\/tables\/.+/);

	await page.getByRole('button', { name: 'Bier 0,5l', exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByText('wird gesendet')).toBeVisible({ timeout: 15000 });

	await page.reload();

	// Anmeldung und Geräte-Kennung überleben ebenso: dasselbe Gerät soll
	// weiterarbeiten, nicht neu eingerichtet werden müssen.
	await expect
		.poll(
			async () =>
				page
					.evaluate(() => ({
						angemeldet: localStorage.getItem('prosit-session-user'),
						geraeteId: localStorage.getItem('prosit-device-id')
					}))
					.catch(() => null),
			{ timeout: 30000 }
		)
		.toEqual({ angemeldet: 'Christoph', geraeteId: expect.any(String) });

	await expect(page.getByText('wird gesendet')).toBeVisible({ timeout: 20000 });
});
