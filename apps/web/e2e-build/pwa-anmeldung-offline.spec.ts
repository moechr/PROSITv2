import { expect, test } from '@playwright/test';
import { stelleTischlisteSicher, warteAufServiceWorker } from './pwa-helfer.js';

/**
 * Am Handy gemeldet (2026-08-12): "die personalübersicht lädt dauerhaft nach
 * dem app killen und öffnen."
 *
 * Der Anmeldebildschirm ist das Erste, was ein Gerät nach einem Neustart
 * zeigt -- und er hing an einem Netzaufruf ohne Zeitgrenze. Ohne Netz blieb
 * er für immer auf "Lädt…" stehen: niemand kam mehr in die App zurück,
 * obwohl alles dahinter (Outbox, Speisekarte) längst offlinefähig ist. Die
 * teuerste Stelle für so einen Fehler, weil sie vor allem anderen liegt.
 *
 * Zwei Dinge zusammen: die Personalliste liegt jetzt lokal vor (staffCache),
 * und der Aufruf hat eine harte Zeitgrenze (fetchStaff → fetchWithTimeout).
 */

test('Anmeldebildschirm zeigt das Personal auch beim Neustart ohne Netz -- ohne hängen zu bleiben', async ({
	page,
	context
}) => {
	await page.goto('/');
	await warteAufServiceWorker(page);
	// Einmal online gesehen -- ab jetzt muss die Liste lokal vorliegen.
	await expect(page.getByLabel('Personal')).toContainText('Christoph', { timeout: 15_000 });

	await context.setOffline(true);
	await page.reload({ waitUntil: 'domcontentloaded' });

	// Der springende Punkt: die Namen stehen da, und zwar zügig. Ohne
	// Zeitgrenze im Netzaufruf blieb hier dauerhaft "Lädt…" stehen.
	await expect(page.getByLabel('Personal')).toContainText('Christoph', { timeout: 15_000 });
	await expect(page.getByText('Lädt…')).toHaveCount(0);
	// Und die App sagt ehrlich, woher die Liste kommt.
	await expect(page.getByText('Ohne Verbindung -- zuletzt bekannte Liste.')).toBeVisible();

	// Und man kommt damit auch wirklich weiter, nicht nur bis zur Anzeige.
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await expect(page.getByRole('button', { name: 'Stammtisch' })).toBeVisible({ timeout: 15_000 });

	await context.setOffline(false);
});
