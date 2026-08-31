import { expect, test } from './fixtures';

/**
 * Am Handy gemeldet (2026-08-13): "wenn die app offline gestartet wird, dann
 * sehe ich immer noch das lädt bei den tischen und auch nachdem die
 * verbindung da ist, stehen die tische immer noch auf 'lädt'".
 *
 * Zwei Fehler dahinter:
 *
 * 1. Die Katalog-Abrufe hatten **keine Zeitgrenze**. Ein Aufruf, der ohne
 *    Netz nicht scheitert, sondern hängt (auf iOS der Normalfall), lässt
 *    `load()` nie zurückkehren -- kein Fehler, kein neuer Versuch, ewig
 *    "Lädt…". Jetzt mit `fetchWithTimeout`.
 * 2. Danach fehlte der Auslöser für die Erholung: `online` meldet auf iOS
 *    praktisch nie ehrlich, und wer die App im Vordergrund lässt, löst auch
 *    keinen Sichtbarkeitswechsel aus. Jetzt zieht die wiederhergestellte
 *    SSE-Verbindung den Katalog nach -- der Kanal, der nachweislich zum
 *    Server steht.
 *
 * Dazu: statt eines endlosen "Lädt…" sagt die Liste jetzt, was los ist, und
 * bietet einen Knopf an.
 */

const BLOCKIERT = ['**/menu**', '**/categories**', '**/sitzplan**', '**/stations**', '**/event**'];

test('Ohne Katalog sagt die Tischliste, was los ist -- statt ewig "Lädt…" zu zeigen', async ({ page }) => {
	for (const muster of BLOCKIERT) await page.route(muster, (route) => route.abort());

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await expect(page.getByText(/Sitzplan konnte nicht geladen werden/)).toBeVisible({ timeout: 20000 });
	await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
	await expect(page.getByText('Lädt…')).toHaveCount(0);
});

test('Ein hängender erster Abruf blockiert die Liste nicht dauerhaft', async ({ page }) => {
	// Der zweite, schlimmere Teil der Meldung: die Liste blieb auch dann auf
	// "Lädt…", als der Server längst wieder da war.
	//
	// Nachgestellt wird das HÄNGEN, nicht das saubere Scheitern: eine
	// abgebrochene Anfrage löst sofort den nächsten Versuch aus, den gab es
	// vorher auch schon. Der gemeldete Fall ist der andere -- die Anfrage
	// kehrt nie zurück (ohne Netz auf iOS der Normalfall). Ohne Zeitgrenze
	// wartet die App darauf für immer, und weil `load()` nie zurückkehrt,
	// wird auch nie ein neuer Versuch geplant.
	//
	// Deshalb hängt hier nur der ERSTE Versuch je Adresse; alles Weitere
	// läuft normal durch. Damit hängt der Ausgang allein an der Zeitgrenze:
	// mit ihr erholt sich die Liste, ohne sie nie (nachgeprüft, indem
	// `fetchWithTimeout` im Katalog zurückgedreht wurde -- dann bleibt dieser
	// Test bei "Lädt…" stehen).
	const schonGesehen = new Set<string>();
	for (const muster of BLOCKIERT) {
		await page.route(muster, (route) => {
			const url = route.request().url();
			if (!schonGesehen.has(url)) {
				schonGesehen.add(url);
				return; // hängen lassen, nie beantworten
			}
			route.continue();
		});
	}

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	// Ohne Zutun: kein Neuladen, kein Knopfdruck, kein Ansichtswechsel.
	await expect(page.getByRole('button', { name: 'Stammtisch' })).toBeVisible({ timeout: 45000 });
});

test('Der Knopf holt den Katalog sofort, ohne auf den nächsten Versuch zu warten', async ({ page }) => {
	for (const muster of BLOCKIERT) await page.route(muster, (route) => route.abort());

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	const knopf = page.getByRole('button', { name: 'Erneut versuchen' });
	await expect(knopf).toBeVisible({ timeout: 20000 });

	for (const muster of BLOCKIERT) await page.unroute(muster);
	await knopf.click();

	await expect(page.getByRole('button', { name: 'Stammtisch' })).toBeVisible({ timeout: 20000 });
});
