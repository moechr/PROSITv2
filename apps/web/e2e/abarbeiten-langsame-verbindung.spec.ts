import { expect, test } from '@playwright/test';
import { thekeOhneAenderungsfenster } from './thekeFenster.js';

/**
 * Wächter für das beobachtbare Verhalten bei langsamer Verbindung (hands-on
 * gemeldet, 2026-08-11): "der spinner stoppt dann und der artikel bleibt noch
 * einige sekunden da bis er dann wirklich verarbeitet wurde".
 *
 * Geprüft wird: eine abgearbeitete Position verschwindet und kommt NICHT
 * wieder -- weder durch eine verspätet eintreffende, veraltete Stationsliste
 * noch durch einen zurückgesetzten optimistischen Abzug.
 *
 * **Was dieser Test NICHT leistet**: die eigentliche Ursache aus dem HAR (das
 * SSE-Ereignis ging mitten in der offenen Transaktion raus, siehe
 * events/bus.ts) lässt sich hier nicht nachstellen -- das Zeitfenster
 * zwischen Melden und Commit liegt im Millisekundenbereich, und mit
 * gedrosselter Leitung trifft die ausgelöste Neuladung erst lange nach dem
 * Commit ein. Nachgeprüft: mit wiederhergestelltem Fehler bleibt dieser Test
 * grün. Die Reihenfolge selbst deckt `apps/server/src/events/bus.test.ts` ab,
 * dort ohne Timing-Abhängigkeit.
 */

const PRODUCT = 'Spezi 0,5l';
/** Grob 3G: reicht, damit ein Rennen zwischen Commit und Neuladen überhaupt sichtbar wird. */
const LATENZ_MS = 300;

// Setzt das Änderungsfenster der Theke auf 0 und stellt es danach wieder her
// -- diese Prüfung braucht die Position sofort an der Ausgabestelle.
thekeOhneAenderungsfenster();

test('Abgearbeitete Position bleibt verschwunden, auch wenn die Verbindung langsam ist', async ({ page }) => {
	const note = `langsam-${Date.now()}`;

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('button', { name: 'Tisch 2' }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('tab', { name: 'Getränke', exact: true }).click();
	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.locator('.cart-line-actions .edit').last().click();
	await page.getByLabel('Sonderwunsch').fill(note);
	await page.getByRole('button', { name: 'Übernehmen' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/, { timeout: 10000 });

	await page.goto('/station');
	await page.getByRole('button', { name: 'Theke', exact: true }).click();
	await page.waitForURL(/\/station\/.+/);

	const row = page.locator('.row', { has: page.locator('.note', { hasText: note }) });
	await expect(row).toBeVisible({ timeout: 10000 });

	// Erst JETZT drosseln -- der Aufbau oben soll schnell bleiben.
	await page.route('**/stations/**/open-lines', async (route) => {
		await new Promise((r) => setTimeout(r, LATENZ_MS));
		await route.continue();
	});
	await page.route('**/order-lines/*/print', async (route) => {
		await new Promise((r) => setTimeout(r, LATENZ_MS));
		await route.continue();
	});

	await row.locator('.print-one').click();

	// Der Kern: nach dem Verschwinden darf die Position NICHT wieder
	// auftauchen. Genau das tat sie, wenn eine vor dem Commit angeforderte
	// Liste verspätet ankam.
	await expect(row).toHaveCount(0, { timeout: 15000 });
	await page.waitForTimeout(3000);
	await expect(row, 'Position kam durch eine veraltete Antwort zurück').toHaveCount(0);
});
