import { expect, test, type APIRequestContext, type Page } from './fixtures';
import { stelleTischeSicher } from './testDaten';

/**
 * Telemetrie im Betrieb (docs/konzept-telemetrie.md): Das Gerät misst von
 * selbst, sendet nur im Nachgang ohnehin gestellter Anfragen, und die
 * Bedienung merkt nichts davon -- auch dann nicht, wenn die Annahme hängt.
 *
 * Die Zeit läuft über `page.clock`, sonst dauerte ein Paket fünf Minuten.
 */

const API_BASE = 'http://localhost:3000';
const TISCH = 43;

async function messung(request: APIRequestContext, an: boolean) {
	const event = await request.get(`${API_BASE}/event`).then((r) => r.json());
	const res = await request.patch(`${API_BASE}/event`, { data: { ...event, telemetrieEnabled: an } });
	expect(res.ok()).toBe(true);
}

async function anmelden(page: Page) {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');
}

/** Tisch öffnen und zurück: stellt Anfragen, wie es die Bedienung auch täte. */
async function tischAnsehen(page: Page) {
	await page.getByRole('tab', { name: 'Festzelt', exact: true }).click();
	await page.getByRole('button', { name: new RegExp(`Tisch ${TISCH}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.goBack();
	await page.waitForURL(/\/tables$/);
}

const gespeichert = (page: Page) =>
	page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('prosit-tm')).length);

test.beforeEach(async ({ request }) => {
	await stelleTischeSicher(request, [TISCH]);
});

test.afterEach(async ({ request }) => {
	await messung(request, false);
});

test('misst und meldet von selbst, mit Protokoll nach einem Fehler', async ({ page, request }) => {
	await messung(request, true);
	// Alle Meldungen: Das Protokoll geht hinaus, sobald etwas zu senden ist, die Zähler erst nach fünf Minuten.
	const pakete: { id: string; art: string; person: string; bis: number; daten: Record<string, any> }[] = [];
	const offen: string[] = [];
	// Durchreichen statt mitlesen: Nach einem Seitenwechsel ist eine Antwort nicht mehr lesbar.
	await page.route('**/telemetrie', async (route) => {
		if (route.request().method() !== 'POST') return route.continue();
		const antwort = await route.fetch();
		pakete.push(...route.request().postDataJSON().pakete);
		offen.push(...(await antwort.json()).offen);
		await route.fulfill({ response: antwort });
	});
	const paket = (art: string) => pakete.find((p) => p.art === art);

	// Eine Geräteuhr, die eine Stunde vorgeht.
	await page.clock.install({ time: Date.now() + 60 * 60_000 });
	await anmelden(page);
	await expect.poll(() => gespeichert(page)).toBeGreaterThan(0);

	// Nicht per setTimeout: Das gehört hier der künstlichen Uhr, und die schluckt den Fehler.
	await page.evaluate(() => void Promise.reject(new Error('e2e-Probe')));
	await page.clock.fastForward(40_000);
	await tischAnsehen(page);
	for (let i = 0; i < 2; i++) {
		await page.clock.fastForward(7 * 60_000);
		await tischAnsehen(page);
		await page.clock.runFor(2000);
	}

	await expect.poll(() => paket('protokoll')).toBeTruthy();
	await expect.poll(() => paket('zaehler')).toBeTruthy();
	expect(Object.keys(paket('zaehler')!.daten.anfragen)).toContain('GET /menu');
	expect(paket('zaehler')!.daten.geraet.plattform).toContain('Chrome');
	expect(paket('protokoll')!.person).toBe('Christoph');
	expect(JSON.stringify(paket('protokoll')!.daten.ereignisse)).toContain('e2e-Probe');
	// Trotzdem Serverzeit. Der Spielraum deckt die Zeitsprünge dieses Tests ab.
	for (const p of pakete) expect(Math.abs(p.bis - Date.now())).toBeLessThan(20 * 60_000);
	await expect.poll(() => pakete.every((p) => offen.includes(p.id))).toBe(true);
});

test('ausgeschaltet bleibt das Gerät leer und still', async ({ page, request }) => {
	await messung(request, false);
	let meldungen = 0;
	page.on('request', (r) => void (r.url().endsWith('/telemetrie') && meldungen++));
	await page.clock.install();
	await anmelden(page);
	await page.clock.fastForward(12 * 60_000);
	await tischAnsehen(page);
	await page.clock.runFor(2000);
	expect(await gespeichert(page)).toBe(0);
	expect(meldungen).toBe(0);
});

test('eine hängende Annahme hält keine Bestellung auf', async ({ page, request }) => {
	await messung(request, true);
	let angefragt = false;
	await page.route('**/telemetrie', () => void (angefragt = true)); // antwortet nie
	await page.clock.install();
	await anmelden(page);
	await tischAnsehen(page);
	await page.clock.fastForward(6 * 60_000);
	await tischAnsehen(page);
	await page.clock.runFor(1500);
	await expect.poll(() => angefragt).toBe(true);

	await page.getByRole('button', { name: new RegExp(`Tisch ${TISCH}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('button', { name: 'Radler 0,5l', exact: true }).click();
	await page.getByRole('button', { name: 'Warenkorb' }).click();
	const bestellt = page.waitForResponse((r) => r.request().method() === 'POST' && /\/orders/.test(r.url()));
	await page.getByRole('button', { name: 'Bestellung senden' }).click();
	expect((await bestellt).ok()).toBe(true);
});

test('lässt sich in der Verwaltung einschalten', async ({ page, request }) => {
	await messung(request, false);
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Verwaltung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/verwaltung**');
	await page.goto('/verwaltung/event');
	const schalter = page.getByLabel('Messung im Betrieb');
	await expect(schalter).not.toBeChecked();
	await schalter.check();
	if (process.env.BILD) await schalter.locator('xpath=ancestor::div[1]').screenshot({ path: process.env.BILD });
	const speichern = page.getByRole('button', { name: 'Speichern' }).first();
	if (await speichern.isVisible()) await speichern.click();
	await expect
		.poll(async () => (await request.get(`${API_BASE}/event`).then((r) => r.json())).telemetrieEnabled)
		.toBe(true);
});
