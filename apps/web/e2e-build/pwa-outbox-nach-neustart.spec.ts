import { expect, test } from '@playwright/test';
import { alsBedienungAnmelden, warteAufServiceWorker } from './pwa-helfer.js';

/**
 * Der härteste Fall, den die Outbox verspricht (Ebene 1) -- und der einzige,
 * der sich im Dev-Server nicht ehrlich prüfen lässt, weil die App dort ohne
 * Netz gar nicht erst wieder startet:
 *
 * Ohne Netz bestellen, die App **neu starten** (Kioskbrowser neu, Tablet aus
 * dem Standby), immer noch ohne Netz -- die Bestellung muss den Neustart
 * überleben und nach der Rückkehr des Netzes von selbst zugestellt werden.
 *
 * Die Dev-Suite (e2e/offline-scenarios.spec.ts) deckt den Abbruch ohne
 * Neustart ab; hier kommt der Neustart dazu, den erst der Service Worker
 * möglich macht.
 */

const TISCH = 'Stammtisch';
const PRODUKT = 'Bier 0,5l';

test('Ohne Netz aufgegebene Bestellung überlebt einen Neustart der App und wird danach zugestellt', async ({
	page,
	context
}) => {
	await alsBedienungAnmelden(page);
	await page.getByRole('button', { name: TISCH }).click();
	await page.waitForURL(/\/tables\/.+/);
	await warteAufServiceWorker(page);

	await context.setOffline(true);
	await page.getByRole('button', { name: PRODUKT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByText('wird gesendet')).toBeVisible();

	// Neustart der App -- weiterhin ohne Netz. Ohne Service Worker endete das
	// hier auf der Browser-Fehlerseite, die Bestellung wäre unsichtbar in
	// IndexedDB liegen geblieben.
	await page.reload({ waitUntil: 'domcontentloaded' });
	await expect(page.getByRole('button', { name: PRODUKT, exact: true })).toBeVisible({ timeout: 20_000 });
	await expect(page.getByText('wird gesendet'), 'Bestellung nach dem Neustart nicht mehr sichtbar').toBeVisible({
		timeout: 15_000
	});

	await context.setOffline(false);
	await expect(page.getByText('bestätigt')).toBeVisible({ timeout: 20_000 });
});
