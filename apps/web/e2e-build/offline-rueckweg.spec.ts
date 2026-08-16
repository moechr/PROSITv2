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
 * gibt.
 *
 * Ursache war ursprünglich ein Netzaufruf ohne Zeitgrenze (`fetchEvent` für
 * die damalige globale Verwaltungs-PIN-Sperre): "Lädt…" bis in alle Ewigkeit,
 * kein Rückweg ohne Neustart der App.
 *
 * Seit der Zugriffsverwaltung je Person (Migration 0031, 2026-08-16) ist der
 * ursprüngliche Fehler strukturell nicht mehr möglich: `AnsichtSperre.svelte`
 * prüft nur noch gegen die beim Anmelden mitgelieferten, lokal gespeicherten
 * Rechte (`session.darf()`/`session.pinSet`) -- ganz ohne Netzaufruf. Die
 * Verwaltung öffnet ohne Netz also nicht bloß "irgendwann", sondern SOFORT.
 * Genau das prüft dieser Test jetzt: kein Netzaufruf blockiert mehr, und der
 * Rückweg bleibt trotzdem offen.
 */

test('Ohne Netz öffnet die Verwaltung sofort -- kein Netzaufruf blockiert mehr die Sperre', async ({
	page,
	context
}) => {
	await alsBedienungAnmelden(page); // Manuel: Rolle 'admin', alle vier Ansichten erlaubt.
	await warteAufServiceWorker(page);

	await context.setOffline(true);
	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('link', { name: 'Verwaltung', exact: true }).click();
	await page.waitForURL(/\/verwaltung/, { timeout: 20000 });

	// Keine Ladeanzeige, kein Sperrbildschirm -- die Rechte liegen bereits auf
	// dem Gerät. Kurze Frist statt "sofort": ein Layout-Wechsel braucht einen
	// Frame, kein Netz.
	await expect(page.getByRole('link', { name: 'Speisekarte' })).toBeVisible({ timeout: 3000 });
	await expect(page.getByRole('button', { name: 'Zurück zur Anmeldung' })).toHaveCount(0);

	// Und der Rückweg bleibt offen: über das Menü wieder zur Bedienung.
	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('link', { name: 'Bestellung', exact: true }).click();
	await page.waitForURL(/\/tables/, { timeout: 20000 });
	await expect(page.getByRole('button', { name: 'Menü' })).toBeVisible({ timeout: 20000 });

	await context.setOffline(false);
});

test('Ohne Netz bleibt eine Person ohne Verwaltungsrechte ausgesperrt -- lokal entschieden, mit Rückweg', async ({
	page,
	context
}) => {
	// Andrea darf laut Personalverwaltung nur "Bedienung" -- auch das steht
	// bereits lokal, ganz ohne Netzaufruf zur Prüfzeit.
	await alsBedienungAnmelden(page, 'Andrea');
	await warteAufServiceWorker(page);

	await context.setOffline(true);
	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('link', { name: 'Verwaltung', exact: true }).click();
	await page.waitForURL(/\/verwaltung/, { timeout: 20000 });

	await expect(page.getByRole('heading', { name: 'Kein Zugriff' })).toBeVisible({ timeout: 3000 });
	const zurueck = page.getByRole('button', { name: 'Zurück zur Anmeldung' });
	await expect(zurueck).toBeVisible();

	await zurueck.click();
	await page.waitForURL((url) => !url.pathname.startsWith('/verwaltung'), { timeout: 20000 });
	await expect(page.getByLabel('Personal')).toBeVisible({ timeout: 20000 });

	await context.setOffline(false);
});
