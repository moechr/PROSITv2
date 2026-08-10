import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * Deckt die Meldung bei Druckerproblemen samt Nachdruck ab (Ebene 8,
 * hands-on gewünscht 2026-08-10: "eine nachricht, wenn der drucker einen
 * fehler hat der dann die wiederholung ermöglicht").
 *
 * Hintergrund: ein Druck gilt schon als erfolgreich, sobald das
 * Betriebssystem den Auftrag angenommen hat. Ist der Drucker aus oder ohne
 * Papier, fehlen die Bons still -- serverseitig sieht alles gedruckt aus.
 * Der lokale Agent erkennt das und meldet es; an der Ausgabestelle muss
 * daraus eine sichtbare Meldung samt Nachdruck werden.
 */

const API_BASE = 'http://localhost:3000';
const STATION = 'Theke';

let createdInstanceId: string | null = null;
let agentToken: string | null = null;
let agentId: string | null = null;
let previousPrinterId: string | null | undefined;

async function stationId(request: APIRequestContext): Promise<string> {
	const { stations } = await request.get(`${API_BASE}/stations`).then((r) => r.json());
	return stations.find((s: { name: string }) => s.name === STATION).id;
}

test.beforeEach(async ({ request }) => {
	const { stations } = await request.get(`${API_BASE}/stations`).then((r) => r.json());
	previousPrinterId = stations.find((s: { name: string }) => s.name === STATION)?.printInstanceId ?? null;

	createdInstanceId = (
		await request.post(`${API_BASE}/print-instances`, { data: { name: `Nachdruck-Test (e2e)` } }).then((r) => r.json())
	).id;
	await request.patch(`${API_BASE}/print-instances/${createdInstanceId}`, {
		data: { transport: 'agent', host: null, port: null }
	});
	await request.patch(`${API_BASE}/stations/${await stationId(request)}/print-instance`, {
		data: { printInstanceId: createdInstanceId }
	});

	// Ein Agent muss sich ausweisen, um einen Fehler melden zu dürfen.
	const { code } = await request.post(`${API_BASE}/print-agents/pairing-code`).then((r) => r.json());
	const paired = await request
		.post(`${API_BASE}/print-agents/pair`, { data: { code, name: 'Nachdruck-Test-Agent (e2e)' } })
		.then((r) => r.json());
	agentToken = paired.token;
	agentId = paired.agentId;
});

test.afterEach(async ({ request }) => {
	await request
		.patch(`${API_BASE}/stations/${await stationId(request)}/print-instance`, {
			data: { printInstanceId: previousPrinterId ?? null }
		})
		.catch(() => {});
	if (createdInstanceId) await request.delete(`${API_BASE}/print-instances/${createdInstanceId}`).catch(() => {});
	if (agentId) await request.delete(`${API_BASE}/print-agents/${agentId}`).catch(() => {});
	createdInstanceId = null;
	agentId = null;
	agentToken = null;
});

test('Druckerfehler erscheint an der Ausgabestelle und lässt sich nachdrucken', async ({ page, request }) => {
	// Eine Bestellung aufgeben und an der Theke abschließen -- erzeugt einen
	// Druck-Job, den der (hier nicht laufende) Agent nie abholt.
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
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
	const line = openLines.find((e: { line: { status: string } }) => e.line.status === 'offen');
	expect(line, 'eine offene Position an der Theke').toBeTruthy();

	await request.post(`${API_BASE}/order-lines/${line.line.lineId}/print`, { data: { scope: 'all' } });
	// Als "gedruckt" bestätigen -- genau der heikle Zustand: serverseitig
	// erledigt, in Wirklichkeit kam nichts heraus.
	const jobs = await request
		.get(`${API_BASE}/print-instances/${createdInstanceId}/next-jobs`)
		.then((r) => r.json());
	expect(jobs.jobs.length).toBeGreaterThan(0);
	for (const job of jobs.jobs) await request.delete(`${API_BASE}/print-jobs/${job.id}`);

	// Jetzt meldet der Agent den Gerätefehler.
	const reported = await request.post(`${API_BASE}/print-instances/${createdInstanceId}/status`, {
		headers: { Authorization: `Bearer ${agentToken}` },
		data: { state: 'error', detail: 'Papier leer' }
	});
	expect(reported.ok()).toBe(true);

	// An der Ausgabestelle muss das sichtbar werden.
	await page.goto('/station');
	await page.getByRole('button', { name: STATION, exact: true }).click();
	await page.waitForURL(/\/station\/.+/);

	const alarm = page.locator('.printer-alarm');
	await expect(alarm).toBeVisible({ timeout: 15000 });
	await expect(alarm).toContainText('Papier leer');
	await expect(alarm).toContainText('Nachdruck-Test (e2e)');

	// ... und der Nachdruck muss die betroffenen Bons erneut einreihen.
	await page.getByRole('button', { name: /erneut drucken/ }).click();
	await expect(alarm).toHaveCount(0, { timeout: 10000 });

	const after = await request.get(`${API_BASE}/print-instances/${createdInstanceId}/next-jobs`).then((r) => r.json());
	expect(after.jobs.length, 'nachgedruckte Bons stehen wieder in der Warteschlange').toBeGreaterThan(0);
});

test('ohne Token darf niemand einen Druckerfehler melden', async ({ request }) => {
	// Der Melde-Endpunkt ist die einzige Druck-Route, die einen Agenten
	// zwingend voraussetzt -- sonst könnte jeder im Netz Alarm auslösen.
	const res = await request.post(`${API_BASE}/print-instances/${createdInstanceId}/status`, {
		data: { state: 'error', detail: 'erfunden' }
	});
	expect(res.status()).toBe(401);
});
