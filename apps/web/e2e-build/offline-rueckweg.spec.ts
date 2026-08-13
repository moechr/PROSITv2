import { expect, test } from '@playwright/test';
import { alsBedienungAnmelden, warteAufServiceWorker } from './pwa-helfer.js';

/**
 * Am Handy gemeldet (2026-08-13): "wenn ich offline von der bedien ansicht
 * wegnavigiere ist es schwer bis unmöglich wieder zurück zu kommen, weil das
 * menü fehlt oder nur 'lädt...' dransteht."
 *
 * Gehört in die Build-Suite, nicht in die Dev-Suite: ohne Netz woanders
 * hinnavigieren setzt voraus, dass der Code der Zielroute schon auf dem Gerät
 * liegt -- genau das leistet der Service Worker, den es nur im echten Build
 * gibt. Im Dev-Server endet derselbe Klick bei "500 Internal Error", und der
 * Test würde etwas anderes prüfen als den gemeldeten Fall.
 *
 * Ursache war ein Netzaufruf ohne Zeitgrenze (`fetchEvent` für die
 * PIN-Sperre). Der Maßstab ist nicht Schönheit, sondern: **man kommt aus
 * jeder Ansicht wieder heraus, ohne die App neu zu starten.**
 */

test('Ohne Netz führt der Weg aus der Verwaltung zurück, statt in "Lädt…" zu enden', async ({
	page,
	context
}) => {
	await alsBedienungAnmelden(page);
	await warteAufServiceWorker(page);

	await context.setOffline(true);
	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('link', { name: 'Verwaltung', exact: true }).click();
	await page.waitForURL(/\/verwaltung/, { timeout: 20000 });

	// Innerhalb der Zeitgrenze (8 s) muss eine Entscheidung stehen -- nicht
	// "Lädt…" bis in alle Ewigkeit.
	const zurueck = page.getByRole('button', { name: 'Zurück zur Anmeldung' });
	await expect(zurueck).toBeVisible({ timeout: 25000 });
	// Und der Grund gehört dazu: ein PIN hilft hier nicht weiter, geprüft wird
	// er beim Server.
	await expect(page.getByText(/Keine Verbindung zum Server/)).toBeVisible();

	await zurueck.click();
	await page.waitForURL((url) => !url.pathname.startsWith('/verwaltung'), { timeout: 20000 });
	// Und dort steht wieder eine bedienbare Ansicht, kein leerer Bildschirm.
	await expect(page.getByLabel('Personal')).toBeVisible({ timeout: 20000 });

	await context.setOffline(false);
});
