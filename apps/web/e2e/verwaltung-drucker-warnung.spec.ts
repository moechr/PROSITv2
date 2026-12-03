import { expect, test, type APIRequestContext } from './fixtures';

/**
 * Deckt einen hands-on gemeldeten Punkt ab (2026-08-10): eine Ausgabestelle
 * ohne zugewiesenen Drucker sah in der Verwaltung genauso aus wie eine mit --
 * "Kein Drucker" stand unauffällig in einer Auswahlliste. Ihre Bons kommen
 * dann nirgends heraus, und das fällt erst im Betrieb auf, wenn jemand vor
 * dem Drucker steht und wartet.
 *
 * Die Warnung darf aber nur erscheinen, wenn es überhaupt einen Drucker
 * gibt, den man zuweisen KÖNNTE -- ohne angelegte Instanz ist "kein Drucker"
 * der einzig mögliche Zustand, eine Warnung darüber wäre reines Rauschen,
 * das man wegzuklicken lernt.
 */

const API_BASE = 'http://localhost:3000';
const WARNUNG = /Ausgabestelle.*keinen Drucker|Ausgabestellen haben.*keinen Drucker/;

interface Station {
	id: string;
	name: string;
	printInstanceId: string | null;
}

async function stations(request: APIRequestContext): Promise<Station[]> {
	const res = await request.get(`${API_BASE}/stations`);
	return (await res.json()).stations;
}

async function assign(request: APIRequestContext, stationId: string, printInstanceId: string | null) {
	await request.patch(`${API_BASE}/stations/${stationId}/print-instance`, { data: { printInstanceId } });
}

test('Verwaltung warnt vor Ausgabestellen ohne Drucker -- aber nur, wenn es Drucker gibt', async ({
	page,
	request
}) => {
	const vorher = await stations(request);
	expect(vorher.length, 'Test braucht mindestens eine Ausgabestelle').toBeGreaterThan(0);
	const station = vorher[0];

	// Aufräumen ist Pflicht: die Zuordnung ist geteilter Dev-Zustand, den
	// andere Specs (und der manuelle Betrieb) ebenfalls benutzen.
	const wiederherstellen = vorher.map((s) => ({ id: s.id, printInstanceId: s.printInstanceId }));

	// Ein Drucker muss existieren, sonst ist die Warnung absichtlich still.
	const instanz = await request
		.post(`${API_BASE}/print-instances`, { data: { name: `e2e-warnung-${Date.now()}` } })
		.then((r) => r.json());

	try {
		await assign(request, station.id, null);
		// Ohne Anmeldung führt jede Ansicht seit 2026-12-03 zur Anmeldeseite.
		await page.goto('/');
		await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
		await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
		await page.getByRole('button', { name: 'Einloggen' }).click();
		await page.waitForURL('**/verwaltung**');
		await page.goto('/verwaltung');
		await expect(page.getByText(WARNUNG)).toBeVisible({ timeout: 10000 });
		await expect(page.getByText(WARNUNG)).toContainText(station.name);

		// Zuweisen lässt die Warnung für diese Station verschwinden. Andere
		// Stationen können weiterhin unzugeordnet sein -- deshalb wird auf das
		// Verschwinden des NAMENS geprüft, nicht der ganzen Warnung.
		await assign(request, station.id, instanz.id);
		await page.reload();
		await expect(page.locator('.assign-warning', { hasText: station.name })).toHaveCount(0, { timeout: 10000 });
	} finally {
		await request.delete(`${API_BASE}/print-instances/${instanz.id}`);
		for (const s of wiederherstellen) await assign(request, s.id, s.printInstanceId);
	}
});
