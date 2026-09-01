import { expect, test, type APIRequestContext } from './fixtures';

/**
 * Ungedruckte Bons müssen an der Ausgabestelle sichtbar sein -- auch dort, wo
 * es die einzelne Zeile gar nicht mehr gibt.
 *
 * Hands-on gemeldet (2026-08-14, Demo-Betrieb): "gedruckt wurde auch nichts
 * mehr aber in der stationsansicht wurden die bons abgearbeitet und sofort als
 * gedruckt markiert". Genau so ist es gebaut -- das Abhaken setzt `printed_at`
 * auf der POSITION, das ist der Arbeitsschritt und keine Rückmeldung des
 * Druckers. Ob je Papier kam, steht allein in `printStatus`.
 *
 * Die Anzeige dafür gab es bisher nur je Zeile in "Offene Bestellungen". In
 * der Kiosk-Ansicht ("Gesamt") und in der Spalte "Insgesamt" auf dem Handy
 * existiert diese Zeile nicht -- dort war ein Rückstand unsichtbar. Deshalb
 * jetzt eine Zahl im Kopf der Seite, die in JEDER Ansicht steht.
 */

const API_BASE = 'http://localhost:3000';
const STATION = 'Theke';

let createdInstanceId: string | null = null;
let previousPrinterId: string | null | undefined;

async function stationId(request: APIRequestContext): Promise<string> {
	const { stations } = await request.get(`${API_BASE}/stations`).then((r) => r.json());
	return stations.find((s: { name: string }) => s.name === STATION).id;
}

test.beforeEach(async ({ request }) => {
	const { stations } = await request.get(`${API_BASE}/stations`).then((r) => r.json());
	previousPrinterId = stations.find((s: { name: string }) => s.name === STATION)?.printInstanceId ?? null;

	// Ein Drucker auf "Agent", den niemand abholt: die Aufträge bleiben liegen
	// -- derselbe Zustand wie bei einem toten Druckziel.
	createdInstanceId = (
		await request.post(`${API_BASE}/print-instances`, { data: { name: 'Ungedruckt-Test (e2e)' } }).then((r) => r.json())
	).id;
	await request.patch(`${API_BASE}/print-instances/${createdInstanceId}`, {
		data: { transport: 'agent', host: null, port: null }
	});
	await request.patch(`${API_BASE}/stations/${await stationId(request)}/print-instance`, {
		data: { printInstanceId: createdInstanceId }
	});
});

test.afterEach(async ({ request }) => {
	await request
		.patch(`${API_BASE}/stations/${await stationId(request)}/print-instance`, {
			data: { printInstanceId: previousPrinterId ?? null }
		})
		.catch(() => {});
	if (createdInstanceId) await request.delete(`${API_BASE}/print-instances/${createdInstanceId}`).catch(() => {});
	createdInstanceId = null;
});

test('Ein abgehakter, aber nicht gedruckter Bon bleibt in jeder Ansicht sichtbar', async ({ page, request }) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
	await page.getByRole('tab', { name: 'Biergarten', exact: true }).click();
	await page.getByRole('button', { name: 'Tisch 10' }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: 'Bier 0,5l', exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	await page.waitForTimeout(1200);

	const theke = await stationId(request);
	const openLines = await request.get(`${API_BASE}/stations/${theke}/open-lines`).then((r) => r.json());
	// Nach Produktname UND der jüngsten Bestellzeit gesucht, nicht per
	// bloßem ".find(status === 'offen')" -- die Theke sammelt über sehr
	// viele Testläufe hinweg offene Alt-Positionen an (real angetroffen,
	// 2026-08-17: über 1000 Stück), ein ungezielter erster Treffer griff
	// dadurch praktisch nie die selbst gerade bestellte Position.
	const eigene = (
		openLines as { line: { status: string; name: string; orderedAt: number; lineId: string } }[]
	)
		.filter((e) => e.line.status === 'offen' && e.line.name === 'Bier 0,5l')
		.sort((a, b) => b.line.orderedAt - a.line.orderedAt)[0];
	expect(eigene, 'eine offene Position an der Theke').toBeTruthy();
	const line = eigene;

	// Abhaken: die Position gilt danach als erledigt, der Bon liegt aber nur in
	// der Warteschlange. Genau der Zustand, der bisher wie "gedruckt" aussah.
	await request.post(`${API_BASE}/order-lines/${line.line.lineId}/print`, { data: { scope: 'all' } });

	await page.goto('/station');
	await page.getByRole('button', { name: STATION, exact: true }).click();
	await page.waitForURL(/\/station\/.+/);

	const hinweis = page.locator('.unprinted-banner');
	await expect(hinweis).toBeVisible({ timeout: 15000 });
	await expect(hinweis).toContainText('warten noch auf den Drucker');

	// Der eigentliche Punkt: auch in der Kiosk-Ansicht, in der es die einzelne
	// Zeile mit ihrem Druckstatus gar nicht gibt.
	// `role="tab"` seit dem gleitenden Kissen (2026-09-02, station/[id]/+page.svelte).
	await page.getByRole('tab', { name: 'Gesamt', exact: true }).click();
	await expect(hinweis).toBeVisible();
});

test('Ohne Rückstand steht dort nichts', async ({ page, request }) => {
	// Ein Hinweis, der immer da ist, wird nicht mehr gelesen.
	//
	// Eigene, frisch angelegte Ausgabestelle statt der Theke: Diese Prüfung
	// braucht eine Station OHNE jeden Rückstand, und die Theke trägt, was
	// vorherige Tests dort hinterlassen haben -- auch der Test über diesem.
	//
	// Vorher stand hier die Theke, und es ging jahrelang gut. Aber nur, weil
	// die Dev-Datenbank so voll war, dass die Ansicht (neueste Positionen,
	// gedeckelt) den Rückstand gar nicht mehr zeigte. Auf einer aufgeräumten
	// Datenbank fiel der Test sofort um (2026-08-15). Er hatte also nie das
	// geprüft, was er behauptet.
	const frisch = (
		await request.post(`${API_BASE}/stations`, { data: { name: `Leer-Test ${Date.now()}` } }).then((r) => r.json())
	).id as string;
	try {
		await page.goto(`/station/${frisch}`);
		await expect(page.locator('.columns')).toBeVisible({ timeout: 15000 });
		await expect(page.locator('.unprinted-banner')).toHaveCount(0);
	} finally {
		await request.delete(`${API_BASE}/stations/${frisch}`).catch(() => {});
	}
});
