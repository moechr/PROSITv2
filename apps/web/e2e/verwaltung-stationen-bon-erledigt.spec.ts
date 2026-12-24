import { expect, test, type Page } from './fixtures';

/**
 * Haken "Gedruckter Bon gilt als erledigt" (Migration 0055, hands-on
 * 2026-12-12): nur im Modus Arbeitsbon sichtbar und wirksam. Der
 * Abschluss selbst ist serverseitig getestet (druckAbschluss.test.ts).
 */

const API_BASE = 'http://localhost:3000';

async function alsVerwaltung(page: Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.goto('/verwaltung/stationen');
}

test('Haken erscheint nur bei Arbeitsbon und wird gespeichert', async ({ page, request }) => {
	const name = `e2e-Bon-erledigt-${Date.now()}`;
	const { id } = await request
		.post(`${API_BASE}/stations`, { data: { name, bonMode: 'kein', releaseDelaySeconds: 0 } })
		.then((r) => r.json());
	const haken = 'Gedruckter Bon gilt als erledigt (ohne Abhaken am Display)';
	const flagAmServer = async () =>
		(await request.get(`${API_BASE}/stations`).then((r) => r.json())).stations.find((s: { id: string }) => s.id === id)
			.arbeitsbonSchliesstAb;
	try {
		await alsVerwaltung(page);
		await page.locator('.station-item', { hasText: name }).getByRole('button', { name: `${name} bearbeiten` }).click();
		const editForm = page.locator('.edit-form');
		await expect(editForm.getByLabel(haken)).toHaveCount(0);

		await editForm.getByLabel('Bon-Druck').selectOption({ label: 'Arbeitsbon beim Eintreffen' });
		await editForm.getByLabel(haken).check();
		await editForm.getByRole('button', { name: 'Speichern' }).click();
		await expect(page.locator('.station-item', { hasText: name })).toContainText('Bon = erledigt', { timeout: 10000 });
		expect(await flagAmServer()).toBe(true);

		// Zurück auf "Kein Bon": Der Haken wirkt dort nicht und wird nicht mitgeführt.
		await page.locator('.station-item', { hasText: name }).getByRole('button', { name: `${name} bearbeiten` }).click();
		await editForm.getByLabel('Bon-Druck').selectOption({ label: 'Kein Bon (rein digital)' });
		await expect(editForm.getByLabel(haken)).toHaveCount(0);
		await editForm.getByRole('button', { name: 'Speichern' }).click();
		// Erst wenn das Formular zu ist, ist gespeichert (die Zeile zeigt den
		// Hinweis während des Bearbeitens ohnehin nicht).
		await expect(editForm).toHaveCount(0, { timeout: 10000 });
		await expect(page.locator('.station-item', { hasText: name })).not.toContainText('Bon = erledigt', { timeout: 10000 });
		expect(await flagAmServer()).toBe(false);
	} finally {
		await request.delete(`${API_BASE}/stations/${id}`).catch(() => {});
	}
});
