import { expect, test, type APIRequestContext } from '@playwright/test';
import { thekeOhneAenderungsfenster } from './thekeFenster.js';

/**
 * Deckt einen hands-on eingewandten Punkt ab (2026-08-12): "ich habe sorge,
 * dass der operater dann auf den bon wartet, es aber keiner kommt".
 *
 * Zwei Dinge müssen dafür zusammenkommen:
 *
 * 1. Die abgeschlossene Position darf beim Antippen NICHT einfach
 *    verschwinden -- sonst steht niemand mehr davor, wenn kein Papier kommt.
 *    Sie wechselt stattdessen sichtbar in "Bon unterwegs".
 * 2. Sie muss dort bleiben, solange der Bon nicht bestätigt gedruckt ist --
 *    und mit einem Weg heraus, wenn er nie kommt.
 *
 * Geprüft wird der Fall ohne zuständigen Drucker: dort kann per Bauart nie
 * ein Bon kommen. Genau die Lage, in der ein stilles Verschwinden am
 * teuersten wäre.
 */

const API_BASE = 'http://localhost:3000';
const PRODUCT = 'Spezi 0,5l';

async function setEvent(request: APIRequestContext, patch: Record<string, unknown>) {
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, ...patch } });
}

async function theke(request: APIRequestContext) {
	const { stations } = await request.get(`${API_BASE}/stations`).then((r) => r.json());
	return stations.find((s: { name: string }) => s.name === 'Theke') as { id: string; printInstanceId: string | null };
}

// Setzt das Änderungsfenster der Theke auf 0 und stellt es danach wieder her
// -- diese Prüfung braucht die Position sofort an der Ausgabestelle.
thekeOhneAenderungsfenster();

test('Abgeschlossene Position bleibt als "Bon unterwegs" stehen, statt still zu verschwinden', async ({
	page,
	request
}) => {
	const { keepUnprintedVisible: sichtbarVorher } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	const station = await theke(request);
	const druckerVorher = station.printInstanceId;

	try {
		await setEvent(request, { keepUnprintedVisible: true });
		// Kein zuständiger Drucker: es KANN kein Bon kommen.
		await request.patch(`${API_BASE}/stations/${station.id}/print-instance`, { data: { printInstanceId: null } });

		const note = `bon-unterwegs-${Date.now()}`;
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

		const zeile = page.locator('.line', { has: page.locator('.note', { hasText: note }) });
		await expect(zeile).toBeVisible({ timeout: 10000 });

		// Ab hier KEINE frische Liste mehr durchlassen. Ohne diese Sperre
		// erledigte die nachgelieferte Server-Antwort den Zustandswechsel
		// ohnehin -- der Test würde dann auch ohne den sofortigen Wechsel
		// bestehen und nichts beweisen (nachgeprüft).
		await page.route('**/open-lines**', (route) => route.abort());

		await zeile.locator('.print-one').click();

		// Allein aus der Bestätigung des Abschlusses: nicht weg, sondern
		// "Bon unterwegs" -- und kein antippbarer Abschluss-Knopf mehr.
		await expect(zeile.locator('.pending-print')).toBeVisible({ timeout: 10000 });
		await expect(zeile.locator('.print-one')).toHaveCount(0);

		// Und sie BLEIBT stehen.
		await page.waitForTimeout(2000);
		await expect(zeile, 'Position ist verschwunden, obwohl kein Bon kam').toBeVisible();

		// Neu laden: der Zustand kommt jetzt vom Server, nicht mehr aus der
		// lokalen Vormerkung. Die Position steht weiterhin da -- und weil der
		// Server weiß, dass gar kein Auftrag existiert, mit dem Weg heraus.
		await page.unroute('**/open-lines**');
		await page.reload();
		await expect(zeile).toBeVisible({ timeout: 15000 });
		await expect(zeile.locator('.reprint')).toBeVisible({ timeout: 15000 });
	} finally {
		await request.patch(`${API_BASE}/stations/${station.id}/print-instance`, { data: { printInstanceId: druckerVorher } });
		await setEvent(request, { keepUnprintedVisible: sichtbarVorher });
	}
});
