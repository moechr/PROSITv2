import { expect, test } from './fixtures';
import { thekeOhneAenderungsfenster } from './thekeFenster.js';

/**
 * Deckt Direktverkauf/Bon-Verkauf ab (Ebene 11, hands-on gemeldet,
 * 2026-08-08: "dann soll es auch einen direktverkaufsmöglichkeit geben.
 * dies aber nur, wenn es in der konfig aktiviert wird... Der kunde erhält
 * einen Bon, den gibt er an der ausgabe ab"). Voller Ablauf: Feature
 * einschalten -> Artikel wählen -> kassieren -> Bon-Nummer erscheint -> an
 * der zuständigen Ausgabestelle taucht dieselbe Bon-Nummer als offene
 * Position auf (mit Prioritäts-Badge) -> fertig markieren funktioniert
 * normal. "Radler 0,5l" (Theke, sofort freigegeben).
 */


const API_BASE_EVENT = 'http://localhost:3000';

/**
 * Diese Prüfung beobachtet, was NACH dem Abschließen in "Zuletzt fertig"
 * landet. Das ist nur sichtbar, wenn "Unbedruckte Positionen bleiben
 * sichtbar" AUS ist -- sonst bleibt die Position bewusst in "Offene
 * Bestellungen" stehen, bis ihr Bon bestätigt gedruckt ist (Migration 0025 /
 * StationOpenOrders).
 *
 * Deshalb hier ausdrücklich setzen statt den Standard anzunehmen -- und den
 * vorgefundenen Wert danach wiederherstellen. Genau daran ist die Suite schon
 * zweimal gescheitert (Drucker-Zuordnung, Event-Einstellungen).
 */
let keepUnprintedVorher: boolean | null = null;

// Setzt das Änderungsfenster der Theke auf 0 und stellt es danach wieder her
// -- diese Prüfung braucht die Position sofort an der Ausgabestelle.
thekeOhneAenderungsfenster();

test.beforeEach(async ({ request }) => {
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE_EVENT}/event`).then((r) => r.json());
	keepUnprintedVorher = event.keepUnprintedVisible;
	await request.patch(`${API_BASE_EVENT}/event`, { data: { ...event, keepUnprintedVisible: false } });
});

test.afterEach(async ({ request }) => {
	if (keepUnprintedVorher === null) return;
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE_EVENT}/event`).then((r) => r.json());
	await request.patch(`${API_BASE_EVENT}/event`, { data: { ...event, keepUnprintedVisible: keepUnprintedVorher } });
});

const API_BASE = 'http://localhost:3000';
const PRODUCT = 'Radler 0,5l';

async function setDirektverkauf(request: import('@playwright/test').APIRequestContext, enabled: boolean) {
	const { id, verwaltungPinSet, ...event } = await request.get(`${API_BASE}/event`).then((r) => r.json());
	await request.patch(`${API_BASE}/event`, { data: { ...event, direktverkaufEnabled: enabled } });
}

test.afterEach(async ({ request }) => {
	await setDirektverkauf(request, false);
});

test('Direktverkauf: Bon verkaufen, an der Ausgabestelle mit Prioritäts-Badge sehen, fertig markieren', async ({ page, request }) => {
	await setDirektverkauf(request, true);

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	// Zugang über das Menü statt eines eigenen "Kasse"-Buttons auf der
	// Tischliste (hands-on gemeldet, 2026-08-10: "die direktkasse sollte
	// ... wie z.B. die bedienungs und ausgabe ansicht auch [aufgerufen
	// werden] ... den 'Kasse' button hierfür zu verwenden finde ich
	// ungünstig") -- gleicher Weg wie Bestellung/Ausgabe/Verwaltung.
	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('link', { name: 'POS-Kasse', exact: true }).click();
	await page.waitForURL('**/kasse');

	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: /Kassieren/ }).click();

	await expect(page.getByText(/^Bon\s/)).toBeVisible({ timeout: 10000 });
	const ticketText = await page.locator('.ticket-hint').innerText();
	const ticketLabel = ticketText.replace('Bon ', '').trim();
	// "DV-9001", nicht "Tisch 9001" (Migration 0020, hands-on gemeldet
	// 2026-08-10): ein Direktverkauf hat keinen Tisch, und an der Ausgabe
	// stehen beide Sorten nebeneinander -- sie müssen unterscheidbar sein.
	expect(ticketLabel).toMatch(/^DV-\d+$/);

	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.getByRole('heading', { name: new RegExp(`^Bon Nr\\. ${ticketLabel}$`) })).toBeVisible({ timeout: 10000 });

	// An der zuständigen Ausgabestelle (Theke) taucht dieselbe Bon-Nummer als
	// offene, priorisierte Position auf.
	await page.goto('/station');
	await page.getByRole('button', { name: 'Theke', exact: true }).click();
	await page.waitForURL(/\/station\/.+/);

	const ticketGroup = page.locator('.table-group', { has: page.locator('.table-name', { hasText: ticketLabel }) });
	await expect(ticketGroup).toBeVisible({ timeout: 10000 });
	// Deutlicher Streifen statt des früheren kleinen ⚡ am Tischnamen (hands-on
	// gemeldet, 2026-08-10: "der blitz ist nicht ausreichend genug") -- die
	// ganze Gruppe ist als Direktverkauf markiert, nicht nur ein Symbol darin.
	await expect(ticketGroup).toHaveClass(/direktverkauf/);
	await expect(ticketGroup.locator('.direktverkauf-banner')).toBeVisible();
	await expect(ticketGroup.locator('.direktverkauf-banner')).toContainText('Direktverkauf');

	const line = ticketGroup.locator('.line', { hasText: PRODUCT });
	await expect(line).toBeVisible();
	await line.getByRole('button', { name: 'Bon drucken und abschließen' }).click();
	await expect(line).not.toBeVisible();
});

/**
 * Deckt einen echten Bug ab (hands-on gemeldet, 2026-08-29): "wie kann es
 * sein, dass ein DV nicht abkassiert wurde? bei DV wird ja immer
 * abkassiert." Ursache: "Abbrechen" während des Kassierens setzte bisher
 * nur den lokalen Zustand zurück -- die bereits gebuchte Position blieb
 * serverseitig stehen, gebucht und unbezahlt, für immer (siehe
 * Kommentar bei `newSale` in kasse/+page.svelte).
 */
test('Direktverkauf: "Abbrechen" während des Kassierens storniert wirklich -- kein unbezahlter Rest', async ({
	page,
	request
}) => {
	await setDirektverkauf(request, true);

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('link', { name: 'POS-Kasse', exact: true }).click();
	await page.waitForURL('**/kasse');

	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: /Kassieren/ }).click();
	await expect(page.getByText(/^Bon\s/)).toBeVisible({ timeout: 10000 });
	const ticketText = await page.locator('.ticket-hint').innerText();
	const ticketLabel = ticketText.replace('Bon ', '').trim();

	// Statt zu bezahlen: abbrechen.
	await page.getByRole('button', { name: 'Abbrechen' }).click();
	await expect(page.getByRole('button', { name: 'Als bezahlt markieren' })).toHaveCount(0);

	// Serverseitig prüfen, nicht über die Oberfläche: Genau DIESE Liste hat der
	// Nutzer gesehen ("habe einen eintrag bei den bestellungen gesehen"), und
	// eine Abwesenheits-Prüfung im UI wäre wertlos -- sie trifft sofort zu,
	// bevor überhaupt Daten geladen sind (beim ersten Anlauf genau so
	// hineingelaufen: der Test war grün, auch mit ausgebautem Fix).
	const verlauf = (await request
		.get(`${API_BASE}/waiters/Christoph/orders`)
		.then((r) => r.json())) as { tableLabel: string; lines: { status: string }[] }[];
	const bon = verlauf.find((o) => o.tableLabel === ticketLabel);
	const offen = bon?.lines.filter((l) => l.status !== 'storniert') ?? [];
	expect(offen, `Bon ${ticketLabel} hat nach "Abbrechen" noch offene, unbezahlte Positionen`).toEqual([]);
});

/**
 * Die Kehrseite des Abbrechen-Fixes (Code-Review 2026-10-29): "Neuer
 * Verkauf" läuft über dieselbe Funktion wie "Abbrechen" und stornierte
 * deshalb auch NACH erfolgreichem Kassieren alles in `bookedLines` -- also
 * genau die gerade bezahlten Positionen. Die Küche sah ein Storno, der
 * Bestand kam zurück, der Umsatz fehlte.
 */
test('Direktverkauf: "Neuer Verkauf" nach dem Kassieren storniert nichts', async ({ page, request }) => {
	await setDirektverkauf(request, true);

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: 'Menü' }).click();
	await page.getByRole('link', { name: 'POS-Kasse', exact: true }).click();
	await page.waitForURL('**/kasse');

	await page.getByRole('button', { name: PRODUCT, exact: true }).click();
	await page.getByRole('button', { name: /Kassieren/ }).click();
	await expect(page.getByText(/^Bon\s/)).toBeVisible({ timeout: 10000 });
	const ticketLabel = (await page.locator('.ticket-hint').innerText()).replace('Bon ', '').trim();

	await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
	await expect(page.getByRole('heading', { name: new RegExp(`^Bon Nr\\. ${ticketLabel}$`) })).toBeVisible({ timeout: 10000 });
	await page.getByRole('button', { name: 'Neuer Verkauf' }).click();
	// Erst wenn die Bon-Anzeige weg ist, ist newSale() durch -- inklusive
	// eventueller Storno-Aufrufe, die es vorher abwartet.
	await expect(page.getByRole('heading', { name: new RegExp(`^Bon Nr\\. ${ticketLabel}$`) })).toHaveCount(0);

	// Serverseitig, aus demselben Grund wie im Test darüber.
	const verlauf = (await request
		.get(`${API_BASE}/waiters/Christoph/orders`)
		.then((r) => r.json())) as { tableLabel: string; lines: { status: string }[] }[];
	const bon = verlauf.find((o) => o.tableLabel === ticketLabel);
	expect(bon, `Bon ${ticketLabel} nicht im Verlauf`).toBeDefined();
	expect(bon!.lines.map((l) => l.status)).not.toContain('storniert');
});

test('Direktverkauf: Kasse-Zugang ist unsichtbar, solange in der Verwaltung nicht eingeschaltet', async ({ page, request }) => {
	await setDirektverkauf(request, false);

	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: 'Menü' }).click();
	await expect(page.getByRole('link', { name: 'POS-Kasse', exact: true })).toHaveCount(0);
});
