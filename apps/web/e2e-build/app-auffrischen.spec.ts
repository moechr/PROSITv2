import { expect, test } from '@playwright/test';
import { alsBedienungAnmelden, warteAufServiceWorker } from './pwa-helfer.js';

/**
 * Am Handy gemeldet (2026-08-13): "die app ist nun so super persistent, dass
 * ich diese komplett schließen und öffnen musste. ggfs. auch irgendwo eine
 * Build/Versionsnummer anzeigen lassen".
 *
 * Gehört in die Build-Suite: im Dev-Server gibt es weder Service Worker noch
 * eine Build-Kennung -- genau die beiden Dinge, um die es hier geht.
 *
 * Geprüft wird, was der Betreiber am Gerät tatsächlich braucht: **sehen, auf
 * welchem Stand das Gerät ist**, und **den Stand erneuern können, ohne die
 * App im Betriebssystem zu schließen**.
 */

test('Das Menü zeigt den Stand der App und bietet beide Wege zum Auffrischen', async ({ page }) => {
	await alsBedienungAnmelden(page);
	await warteAufServiceWorker(page);

	await page.getByRole('button', { name: 'Menü' }).click();

	// Kennung: Zeitpunkt plus kurze Build-Kennung, nicht "dev".
	const kennung = page.locator('.build');
	await expect(kennung).toBeVisible();
	await expect(kennung).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} · \w+$/);

	await expect(page.getByRole('button', { name: 'Nach Update suchen' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Alles neu holen' })).toBeVisible();
});

test('"Nach Update suchen" antwortet auch dann, wenn es nichts Neues gibt', async ({ page }) => {
	// Ein Knopf ohne Rückmeldung wäre schlimmer als keiner: man tippt ihn
	// mehrfach und weiß am Ende trotzdem nicht, woran man ist.
	await alsBedienungAnmelden(page);
	await warteAufServiceWorker(page);

	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('button', { name: 'Nach Update suchen' }).click();

	await expect(page.getByText(/Kein neuer Stand|Neuer Stand gefunden/)).toBeVisible({ timeout: 20000 });
});

test('"Alles neu holen" räumt den Gerätespeicher leer und startet die App neu', async ({ page }) => {
	await alsBedienungAnmelden(page);
	await warteAufServiceWorker(page);

	// Vorher: der Service Worker hat etwas abgelegt, und die Speisekarte liegt
	// als lokale Kopie im Gerät.
	const vorher = await page.evaluate(async () => ({
		caches: (await caches.keys()).length,
		katalog: localStorage.getItem('prosit-catalog-cache') !== null
	}));
	expect(vorher.caches).toBeGreaterThan(0);
	expect(vorher.katalog).toBe(true);

	page.on('dialog', (dialog) => dialog.accept());
	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('button', { name: 'Alles neu holen' }).click();

	// Die App kommt von selbst zurück -- und zwar arbeitsfähig, nicht als
	// leere Seite.
	await expect(page.getByRole('button', { name: 'Stammtisch' })).toBeVisible({ timeout: 30000 });

	// Anmeldung und Geräte-Kennung überleben: nach dem Auffrischen soll
	// dasselbe Gerät weiterarbeiten, nicht neu eingerichtet werden müssen.
	//
	// Mit `expect.poll`, weil die Seite hier ein zweites Mal neu lädt: nach
	// dem Abmelden des alten Service Workers übernimmt der frisch
	// installierte, und die App lädt sich dabei planmäßig noch einmal. Ein
	// einzelnes `page.evaluate` fällt genau in dieses Fenster ("Execution
	// context was destroyed") -- hier hineingelaufen.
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
		.toEqual({ angemeldet: 'Manuel', geraeteId: expect.any(String) });
});

test('Noch nicht zugestellte Bestellungen überleben das Auffrischen', async ({ page }) => {
	// Der Fall, der beim Aufräumen wehtun würde: eine Bestellung liegt in der
	// Outbox und ist noch nicht beim Server. Sie darf nicht mit weggeräumt
	// werden, nur weil jemand die Anzeige auffrischt.
	//
	// Das Senden wird gezielt blockiert statt das Gerät offline zu nehmen:
	// "Alles neu holen" braucht selbst eine Verbindung (es holt ja alles neu),
	// die Bestellung soll aber trotzdem hängen bleiben. Die Blockade übersteht
	// das Neuladen.
	await page.route('**/orders', (route) => route.abort());
	await alsBedienungAnmelden(page);
	await warteAufServiceWorker(page);
	await page.getByRole('button', { name: 'Stammtisch' }).click();
	await page.waitForURL(/\/tables\/.+/);

	await page.getByRole('button', { name: 'Bier 0,5l', exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByText('wird gesendet')).toBeVisible({ timeout: 15000 });

	// Die Warnung nennt die Zahl, statt still zu löschen.
	const dialoge: string[] = [];
	page.on('dialog', (dialog) => {
		dialoge.push(dialog.message());
		dialog.accept();
	});
	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('button', { name: 'Alles neu holen' }).click();

	await expect(page.getByRole('button', { name: 'Bier 0,5l', exact: true })).toBeVisible({ timeout: 30000 });
	expect(dialoge.join(' ')).toMatch(/noch nicht zugestellt/);

	// Und die Bestellung steht nach dem Neuladen immer noch da.
	await expect(page.getByText('wird gesendet')).toBeVisible({ timeout: 20000 });
});
