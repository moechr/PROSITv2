import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * Deckt den Abholschein-Druck an der POS-Kasse ab (Ebene 11, hands-on
 * gemeldet, 2026-08-10: "Per option in der verwaltung soll es auf jedenfall
 * möglich sein, dass an der POS-Kasse direkt die Abholscheine gedruckt
 * werden können. pro Abholstation dann ein bon - oder auch nur einer
 * (konfigurierbar)"). Beide Modi voll durchgespielt: Verkauf an der
 * POS-Kasse -> Zahlung -> Job(s) tauchen in der richtigen Drucker-
 * Warteschlange in der Verwaltung auf, mit dem erwarteten Inhalt.
 *
 * "Radler 0,5l" (Theke) und "Bier 0,5l" (Theke) -- beide an derselben
 * Station, damit der "pro Ausgabestelle"-Test genau EINEN Job erwartet
 * (zwei verschiedene Produkte derselben Station gehören auf denselben
 * Abholschein).
 */

const API_BASE = 'http://localhost:3000';
const PRODUCT_A = 'Radler 0,5l';
const PRODUCT_B = 'Bier 0,5l';

async function setEventPatch(request: APIRequestContext, patch: Record<string, unknown>) {
	const { id, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, ...patch } });
}

// Über den Testlauf hinweg gesammelt, damit `afterEach` sie IMMER aufräumt
// (nicht erst am Ende jedes Testkörpers) -- ein Fehlschlag mitten im Test
// würde sonst den Aufräum-Aufruf am Ende überspringen und einen Test-
// Drucker mit fest verdrahtetem Namen für den nächsten Lauf hinterlassen
// (real passiert: zwei "Theke-Testdrucker (e2e)"-Instanzen gleichzeitig,
// Locator danach nicht mehr eindeutig).
let createdInstanceIds: string[] = [];

async function createPrintInstance(request: APIRequestContext, name: string): Promise<string> {
	const res = await request.post(`${API_BASE}/print-instances`, { data: { name } });
	const id = (await res.json()).id;
	createdInstanceIds.push(id);
	return id;
}

async function assignStation(request: APIRequestContext, stationName: string, printInstanceId: string | null) {
	const stations = await request.get(`${API_BASE}/stations`).then((r) => r.json());
	const station = stations.stations.find((s: { name: string }) => s.name === stationName);
	await request.patch(`${API_BASE}/stations/${station.id}/print-instance`, { data: { printInstanceId } });
}

/**
 * Zuordnung VOR dem Test merken und danach exakt wiederherstellen.
 *
 * Vorher setzte das afterEach die Theke hart auf "kein Drucker" -- ein Wert,
 * den dieser Test sich ausgedacht hatte, nicht der vorgefundene. Die
 * Zuordnung ist aber geteilter Zustand der Dev-Datenbank: nach jedem
 * e2e-Lauf stand die Theke ohne Drucker da, was den manuellen Betrieb
 * lahmlegte und spätere Specs je nach Reihenfolge kippen ließ (2026-08-11
 * beim Nachgehen wiederkehrender, wechselnder Fehlschläge gefunden).
 *
 * Seit 2026-08-16 auch `bonMode`/`releaseDelaySeconds`: Dieser Test verlässt
 * sich darauf, dass die Theke im normalen "fertigstellung"-Modus arbeitet
 * ("dort läuft nur der normale Arbeitsbon beim Fertigmarkieren"). Stand sie
 * durch einen ANDEREN Test (arbeitsbon-storno.spec.ts, das seinerseits
 * korrekt auf seinen eigenen Ausgangszustand zurücksetzt) bereits im
 * Arbeitsbon-Modus "eingang", druckte schon das bloße Bestellen einen
 * 'ticket'-Job an den hier zugewiesenen Testdrucker -- die Erwartung "an der
 * eigenen Druckerzuordnung landet nichts" war dann falsch, nicht wegen
 * dieses Tests, sondern wegen des Ausgangszustands, auf den er sich
 * verlassen hatte. Explizit setzen statt den Standard anzunehmen -- exakt
 * die Regel, die docs/architecture.md für diese Suite aufstellt.
 */
let thekePrinterBefore: string | null = null;
let thekeBonModeBefore: string | null = null;
let thekeReleaseDelayBefore: number | null = null;

test.beforeEach(async ({ request }) => {
	const stations = await request.get(`${API_BASE}/stations`).then((r) => r.json());
	const theke = stations.stations.find((s: { name: string }) => s.name === 'Theke');
	thekePrinterBefore = theke?.printInstanceId ?? null;
	thekeBonModeBefore = theke?.bonMode ?? null;
	thekeReleaseDelayBefore = theke?.releaseDelaySeconds ?? null;
	await request.patch(`${API_BASE}/stations/${theke.id}`, {
		data: { name: theke.name, bonMode: 'fertigstellung', releaseDelaySeconds: 0 }
	});
});

test.afterEach(async ({ request }) => {
	await setEventPatch(request, { direktverkaufEnabled: false, posKasseReceiptMode: 'aus', posKassePrintInstanceId: null });
	await assignStation(request, 'Theke', thekePrinterBefore);
	if (thekeBonModeBefore !== null) {
		const stations = await request.get(`${API_BASE}/stations`).then((r) => r.json());
		const theke = stations.stations.find((s: { name: string }) => s.name === 'Theke');
		await request.patch(`${API_BASE}/stations/${theke.id}`, {
			data: { name: theke.name, bonMode: thekeBonModeBefore, releaseDelaySeconds: thekeReleaseDelayBefore }
		});
	}
	for (const id of createdInstanceIds) await request.delete(`${API_BASE}/print-instances/${id}`).catch(() => {});
	createdInstanceIds = [];
});

async function buyAtPosKasse(page: import('@playwright/test').Page, products: string[]) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('link', { name: 'POS-Kasse', exact: true }).click();
	await page.waitForURL('**/kasse');

	for (const product of products) {
		await page.getByRole('button', { name: product, exact: true }).click();
	}
	await page.getByRole('button', { name: /^Kassieren/ }).click();
	await page.locator('.ticket-hint').waitFor({ timeout: 10000 });
	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.getByRole('heading', { name: /^Bon Nr\./ })).toBeVisible({ timeout: 10000 });
}

async function openQueue(page: import('@playwright/test').Page, instanceName: string) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung');
	await page.getByRole('link', { name: 'Drucker' }).click();

	const row = page.locator('.instance-item', { has: page.locator('.instance-row', { hasText: instanceName }) });
	await row.getByRole('button', { name: /Warteschlange/ }).click();
	return row;
}

test('Abholscheine "pro Ausgabestelle": ein Bon für die betroffene Station, an EINEM konfigurierten Drucker -- NICHT an der eigenen Druckerzuordnung der Station', async ({
	page,
	request
}) => {
	// Theke bekommt einen EIGENEN Drucker zugewiesen, der aber für den
	// Abholschein-Druck keine Rolle spielen darf (Korrektur 2026-08-10: "es
	// geht hier nichts ums drucken direkt an der Station") -- die Station
	// druckt an diesem nur ihren normalen Arbeitsbon, siehe unten.
	const thekeOwnPrinterId = await createPrintInstance(request, 'Theke-Eigener-Testdrucker (e2e)');
	await assignStation(request, 'Theke', thekeOwnPrinterId);

	const posKassePrinterId = await createPrintInstance(request, 'POS-Kasse-Sammel-Testdrucker (e2e)');
	await setEventPatch(request, {
		direktverkaufEnabled: true,
		posKasseReceiptMode: 'pro_station',
		posKassePrintInstanceId: posKassePrinterId
	});

	await buyAtPosKasse(page, [PRODUCT_A, PRODUCT_B]);

	const posKasseRow = await openQueue(page, 'POS-Kasse-Sammel-Testdrucker (e2e)');
	const jobs = posKasseRow.locator('.job-preview');
	await expect(jobs).toHaveCount(1, { timeout: 8000 });
	await expect(jobs.first()).toContainText('Abholung: Theke');
	await expect(jobs.first()).toContainText(PRODUCT_A);
	await expect(jobs.first()).toContainText(PRODUCT_B);

	// An der eigenen Druckerzuordnung der Station darf KEIN Abholschein-Job
	// landen -- dort läuft (unverändert, separates Feature) nur der normale
	// Arbeitsbon beim Fertigmarkieren, hier gar nicht erst ausgelöst.
	const thekeRow = await openQueue(page, 'Theke-Eigener-Testdrucker (e2e)');
	await expect(thekeRow.getByText('Nichts in der Warteschlange.')).toBeVisible({ timeout: 8000 });
});

test('Abholscheine "Einzelbon": genau ein Sammelbon am zugewiesenen POS-Kassendrucker', async ({ page, request }) => {
	const instanceId = await createPrintInstance(request, 'POS-Testdrucker (e2e)');
	await setEventPatch(request, {
		direktverkaufEnabled: true,
		posKasseReceiptMode: 'einzelbon',
		posKassePrintInstanceId: instanceId
	});

	await buyAtPosKasse(page, [PRODUCT_A, PRODUCT_B]);

	const row = await openQueue(page, 'POS-Testdrucker (e2e)');
	const jobs = row.locator('.job-preview');
	await expect(jobs).toHaveCount(1, { timeout: 8000 });
	await expect(jobs.first()).toContainText('Abholschein -- alle Positionen');
	await expect(jobs.first()).toContainText(PRODUCT_A);
	await expect(jobs.first()).toContainText(PRODUCT_B);
});

test('Modus "Aus" (Default): kein Abholschein-Job beim Kassieren', async ({ page, request }) => {
	const instanceId = await createPrintInstance(request, 'Ungenutzt-Testdrucker (e2e)');
	await assignStation(request, 'Theke', instanceId);
	await setEventPatch(request, { direktverkaufEnabled: true, posKasseReceiptMode: 'aus' });

	await buyAtPosKasse(page, [PRODUCT_A]);

	const row = await openQueue(page, 'Ungenutzt-Testdrucker (e2e)');
	// Kein "fertig"-Vorgang an einer Station in diesem Test -> auch kein
	// 'ticket'-Job zu erwarten, die Warteschlange muss also komplett leer sein.
	await expect(row.getByText('Nichts in der Warteschlange.')).toBeVisible({ timeout: 8000 });
});
