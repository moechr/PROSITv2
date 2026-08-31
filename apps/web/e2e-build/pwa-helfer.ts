import { expect, type Page } from '@playwright/test';

/**
 * Wartet, bis der Service Worker die Seite wirklich kontrolliert UND die
 * Shell samt Programmcode im Precache liegt. Vorher sagt jeder Offline-Test
 * nichts aus: das Installieren lädt gut hundert Dateien, und wer mittendrin
 * offline geht, prüft nur, dass ein halb gefüllter Cache nicht reicht.
 *
 * Bewusst `expect.poll` statt `page.waitForFunction`: dessen Rückgabewert
 * wird auf Wahrheit geprüft, BEVOR ein Promise aufgelöst ist -- eine
 * `async`-Prüffunktion liefert dort also immer sofort "wahr". Genau darauf
 * bin ich hier hereingefallen (2026-08-12): der Test lief los, während der
 * Worker noch installierte, und meldete einen Fehler, den es nicht gab.
 */
export async function warteAufServiceWorker(page: Page): Promise<void> {
	await expect
		.poll(
			async () =>
				page.evaluate(async () => {
					const reg = await navigator.serviceWorker.getRegistration();
					if (!reg?.active || !navigator.serviceWorker.controller) return false;
					const namen = await caches.keys();
					const precache = namen.find((n) => n.startsWith('workbox-precache'));
					if (!precache) return false;
					const eintraege = await (await caches.open(precache)).keys();
					const pfade = eintraege.map((r) => new URL(r.url).pathname);
					// Die Shell selbst (nicht nur JS/CSS) und der Einstiegscode.
					return pfade.includes('/') && pfade.some((p) => p.includes('/entry/start'));
				}),
			{ timeout: 45_000, message: 'Service Worker hat die Seite nicht übernommen' }
		)
		.toBe(true);
}

/** Anmelden als Bedienung -- gleicher Weg wie in der Dev-Suite. */
export async function alsBedienungAnmelden(page: Page, name = 'Christoph'): Promise<void> {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: name });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await stelleTischlisteSicher(page);
}

/**
 * Die Tischauswahl kann per Event-Einstellung mit dem Zahlenfeld aufgehen
 * (Migration 0026); dann ist die Tischliste ausgeblendet, und jeder Test, der
 * einen Tisch antippt, scheitert an einem Zustand, den er nie hergestellt
 * hat. Hier gerätelokal umschalten statt die geteilte Einstellung
 * anzufassen -- die gehört dem Betrieb, nicht dem Test.
 */
export async function stelleTischlisteSicher(page: Page): Promise<void> {
	const zurListe = page.getByRole('tab', { name: 'Tischliste' });
	if ((await zurListe.count()) > 0 && (await zurListe.getAttribute('aria-selected')) === 'false') {
		await zurListe.click();
	}
}
