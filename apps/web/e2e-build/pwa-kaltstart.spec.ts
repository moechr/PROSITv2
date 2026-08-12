import { expect, test } from '@playwright/test';
import { alsBedienungAnmelden, warteAufServiceWorker } from './pwa-helfer.js';

/**
 * Der Fall, für den die ganze PWA da ist: das Gerät lädt die App neu,
 * während kein Netz da ist. Im Festzelt passiert das nicht selten -- ein
 * Tablet, das aus dem Standby kommt, ein versehentlicher Reload, ein
 * Kioskbrowser, der sich neu startet.
 *
 * Bis 2026-08-12 war das ungeprüft (der Dev-Server hat gar keinen Service
 * Worker) und kaputt, gleich doppelt:
 *
 * 1. Die Shell lag in keinem Cache. Die Regel dafür war eine
 *    NetworkFirst-Regel für Navigationen -- die aber nie etwas zu speichern
 *    bekam: die erste Navigation läuft vor der Übernahme durch den Service
 *    Worker, und danach routet die App nur noch clientseitig. Neuladen ohne
 *    Netz landete auf der Browser-Fehlerseite.
 * 2. Nach dem Precachen der Shell lud jede Unterseite leer: die Shell
 *    verwies relativ auf ihren Code ("./_app/..."), unter "/tables/<id>"
 *    suchte sie ihn also unter "/tables/_app/...".
 *
 * Beide Prüfungen hier scheitern mit dem jeweils zurückgedrehten Fix
 * (nachgeprüft).
 */

const TISCH = 'Stammtisch';
const PRODUKT = 'Bier 0,5l';

test('Neuladen ohne Netz auf einer Unterseite startet die App aus dem Cache', async ({ page, context }) => {
	await alsBedienungAnmelden(page);
	await page.getByRole('button', { name: TISCH }).click();
	await page.waitForURL(/\/tables\/.+/);
	await warteAufServiceWorker(page);

	await context.setOffline(true);
	await page.reload({ waitUntil: 'domcontentloaded' });

	// Nicht nur "kein Browser-Fehler": die App muss wirklich arbeitsfähig
	// dastehen -- Speisekarte aus dem lokalen Cache, Bestellen möglich.
	await expect(page.getByRole('button', { name: PRODUKT, exact: true })).toBeVisible({ timeout: 20_000 });
	await expect(page.getByText(/Verbindung instabil|Keine Verbindung/)).toBeVisible();

	await context.setOffline(false);
});

test('Ohne Netz lässt sich auch eine Unterseite direkt aufrufen, die dieser Tab nie gesehen hat', async ({
	page,
	context
}) => {
	// Der Fall "Lesezeichen/Startbildschirm-Verknüpfung auf eine Unterseite"
	// -- und zugleich der Nachweis, dass die eine gecachte Shell für jede
	// Route taugt, nicht nur für die zuletzt besuchte.
	await alsBedienungAnmelden(page);
	await page.getByRole('button', { name: TISCH }).click();
	await page.waitForURL(/\/tables\/.+/);
	const tischUrl = page.url();
	await warteAufServiceWorker(page);

	await context.setOffline(true);
	const frischerTab = await context.newPage();
	await frischerTab.goto(tischUrl, { waitUntil: 'domcontentloaded' });

	await expect(frischerTab.getByRole('button', { name: PRODUKT, exact: true })).toBeVisible({ timeout: 20_000 });

	await frischerTab.close();
	await context.setOffline(false);
});

test('Ohne Netz beantwortet der Service Worker keine API-Anfrage mit der HTML-Shell', async ({ page, context }) => {
	// Im Festbetrieb liegt der Server same-origin unter /api (Caddy). Fiele
	// eine API-Anfrage auf die Shell zurück, bekäme die Outbox statt eines
	// Netzfehlers ein "erfolgreiches" HTML -- sie hielte die Bestellung für
	// zugestellt. Genau das verhindert navigateFallbackDenylist.
	await alsBedienungAnmelden(page);
	await warteAufServiceWorker(page);
	await context.setOffline(true);

	const ergebnis = await page.evaluate(async () => {
		try {
			const res = await fetch('/api/event', { headers: { accept: 'application/json' } });
			return { ok: res.ok, typ: res.headers.get('content-type') ?? '', text: (await res.text()).slice(0, 40) };
		} catch (e) {
			return { fehler: (e as Error).message };
		}
	});

	expect(ergebnis.fehler ?? '', `API-Anfrage wurde beantwortet statt zu scheitern: ${JSON.stringify(ergebnis)}`).not.toBe(
		''
	);
	expect(ergebnis.typ ?? '').not.toContain('text/html');

	await context.setOffline(false);
});
