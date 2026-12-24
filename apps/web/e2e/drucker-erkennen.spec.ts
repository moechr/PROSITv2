import { expect, test, type APIRequestContext, type Page } from './fixtures';

/**
 * „Erkennen“ in Verwaltung › Geräte (Migration 0060): Die gemeldeten
 * Warteschlangen stehen mit ganzer Seriennummer und USB-Anschluss da, und ein
 * Knopf lässt den Druck-Agenten einen Zettel auf eine davon drucken, auch
 * ohne Zuordnung.
 *
 * Der Druck-Agent ist hier ein erfundener: Der Test meldet mit einem echten
 * Agent-Token über dieselbe Route wie apps/print-agent (erkennen.ts) und holt
 * sich den Auftrag mit der nächsten Meldung ab.
 */

const API_BASE = 'http://localhost:3000';
const QUEUE = 'EPSON_TM-T20_123456';
const SERIAL = 'X0Y0000123456';

const aufraeumen: (() => Promise<unknown>)[] = [];

// Anmelden plus erster Aufruf der Geräteseite dauert bei kaltem Dev-Server
// allein schon um die 20 Sekunden.
test.describe.configure({ timeout: 60_000 });

test.afterEach(async () => {
	for (const schritt of aufraeumen.splice(0).reverse()) await schritt().catch(() => {});
});

async function anmelden(page: Page, ziel: string) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung**');
	await page.goto(ziel);
}

/** Profil und Agent mit demselben Namen, wie die Provisionierung sie anlegt. */
async function geraetMitAgent(request: APIRequestContext, hostname: string): Promise<string> {
	const profil = await request.put(`${API_BASE}/device-profiles/${hostname}`, {
		data: { role: 'station', stationId: null, agentEnabled: true, label: null, staffId: null, printers: [] }
	});
	expect(profil.ok()).toBe(true);
	aufraeumen.push(() => request.delete(`${API_BASE}/device-profiles/${hostname}`));

	const { code } = await request.post(`${API_BASE}/print-agents/pairing-code`).then((r) => r.json());
	const paired = await request.post(`${API_BASE}/print-agents/pair`, { data: { code, name: hostname } }).then((r) => r.json());
	aufraeumen.push(() => request.delete(`${API_BASE}/print-agents/${paired.agentId}`));
	return paired.token as string;
}

function melden(request: APIRequestContext, token: string, erkannt?: { auftrag: string; ok: boolean; fehler: string | null }) {
	return request
		.post(`${API_BASE}/print-agents/me/printers`, {
			headers: { Authorization: `Bearer ${token}` },
			data: {
				printers: [{ name: QUEUE, detail: 'idle', serial: SERIAL, usbPort: '1-3.2', uri: `usb://EPSON/TM-T20?serial=${SERIAL}` }],
				...(erkannt ? { erkannt } : {})
			}
		})
		.then((r) => r.json() as Promise<{ erkennen: { auftrag: string; queue: string } | null }>);
}

/** Meldet wie der Agent, bis ein Auftrag dabei ist. */
async function auftragAbholen(request: APIRequestContext, token: string) {
	let auftrag: { auftrag: string; queue: string } | null = null;
	await expect
		.poll(async () => (auftrag = (await melden(request, token)).erkennen), { timeout: 15000, message: 'kein Auftrag beim Agenten' })
		.not.toBeNull();
	return auftrag!;
}

test('Erkennen: Warteschlange mit ganzer Seriennummer und USB-Anschluss, Zettel ohne Zuordnung', async ({ page, request }) => {
	const hostname = `erkennen-e2e-${Date.now()}`;
	const token = await geraetMitAgent(request, hostname);
	expect((await melden(request, token)).erkennen).toBeNull();

	await anmelden(page, '/verwaltung/geraete');
	const eintrag = page.locator('.gemeldet-zeile', { hasText: QUEUE });
	await expect(eintrag).toBeVisible({ timeout: 15000 });
	await expect(eintrag.getByText(`Seriennummer ${SERIAL}`)).toBeVisible();
	await expect(eintrag.getByText('USB-Anschluss 1-3.2')).toBeVisible();

	await eintrag.getByRole('button', { name: 'Erkennen' }).click();
	await expect(eintrag.getByText(/Auftrag gestellt/)).toBeVisible();
	const auftrag = await auftragAbholen(request, token);
	expect(auftrag.queue).toBe(QUEUE);

	await melden(request, token, { auftrag: auftrag.auftrag, ok: true, fehler: null });
	await expect(eintrag.getByText('Zettel gedruckt.')).toBeVisible({ timeout: 15000 });
	// Erledigt: Mit der nächsten Meldung kommt kein zweiter Auftrag.
	expect((await melden(request, token)).erkennen).toBeNull();
});

test('Erkennen zeigt, woran der Druck scheiterte', async ({ page, request }) => {
	const hostname = `erkennen-fehler-${Date.now()}`;
	const token = await geraetMitAgent(request, hostname);
	await melden(request, token);

	await anmelden(page, '/verwaltung/geraete');
	const eintrag = page.locator('.gemeldet-zeile', { hasText: QUEUE });
	await eintrag.getByRole('button', { name: 'Erkennen' }).click();
	const auftrag = await auftragAbholen(request, token);
	const fehler = `lp: Destination "${QUEUE}" is not accepting jobs.`;
	await melden(request, token, { auftrag: auftrag.auftrag, ok: false, fehler });
	await expect(eintrag.getByText(fehler)).toBeVisible({ timeout: 15000 });
	await expect(eintrag.getByRole('button', { name: 'Erkennen' })).toBeEnabled();
});
