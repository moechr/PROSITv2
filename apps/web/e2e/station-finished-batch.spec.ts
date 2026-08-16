import { expect, test } from '@playwright/test';
import { thekeOhneAenderungsfenster } from './thekeFenster.js';

/**
 * Deckt einen real gemeldeten Bug ab (2026-08-04): "Insgesamt herzustellen"
 * kappte die "Zuletzt fertig"-Liste auf die letzten 8 rohen ZEILEN, nicht auf
 * die letzten 8 EREIGNISSE. Ein Batch-Abschluss ("alle drucken") von mehr als
 * 8 Einheiten eines Produkts teilte sich zwar denselben finished_at, aber nur
 * 8 davon waren überhaupt sichtbar/zurückholbar -- der Rest blieb serverseitig
 * 'fertig', ohne dass die Bedienung das sehen oder rückgängig machen konnte.
 *
 * "Tisch 4"/Festzelt, Produkt "Spezi 0,5l" (Theke, sofort freigegeben) --
 * beide werden in etlichen anderen Specs/manuellen Tests ebenfalls benutzt,
 * die geteilte Dev-DB hat dadurch schon dreistellige Mengen an "Spezi 0,5l"
 * angesammelt. Ein eindeutiger Sonderwunsch pro Testlauf (Zeitstempel) macht
 * die eigenen Zeilen als eigene Produktgruppe unterscheidbar, statt sich auf
 * "die erste Spezi-Gruppe" zu verlassen, die je nach Testverlauf etwas ganz
 * anderes treffen kann.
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

const TABLE = 'Tisch 4';
const PRODUCT = 'Spezi 0,5l';
const UNITS = 10; // > MAX_FINISHED_GROUPS (8) an rohen Zeilen wäre der alte Bug
const NOTE = `e2e-batch-${Date.now()}`;

test('Batch-Abschluss von mehr als 8 Einheiten bleibt als EIN Ereignis sicht- und zurückholbar', async ({
	page
}) => {
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables');

	await page.getByRole('button', { name: new RegExp(`${TABLE}(?!\\d)`) }).click();
	await page.waitForURL(/\/tables\/.+/);
	await page.getByRole('tab', { name: 'Getränke', exact: true }).click();

	for (let i = 0; i < UNITS; i++) {
		await page.getByRole('button', { name: PRODUCT, exact: true }).click();
		await page.getByRole('button', { name: 'Warenkorb' }).click();
		// Letzte Zeile im Warenkorb bearbeiten: eindeutigen Sonderwunsch setzen,
		// damit diese Einheit eine eigene Produktgruppe bildet (siehe oben).
		await page.locator('.cart-line-actions .edit').last().click();
		await page.getByLabel('Sonderwunsch').fill(NOTE);
		await page.getByRole('button', { name: 'Übernehmen' }).click();
		await page.getByRole('button', { name: 'Bestellung senden' }).click();
		// Warten, bis der Warenkorb wirklich leer ist (Drawer schließt erst nach
		// Bestätigung, siehe outbox.svelte.ts) -- sonst kann die nächste
		// Iteration auf eine noch nicht vollständig geleerte Zeile treffen.
		await expect(page.getByRole('button', { name: 'Warenkorb' })).not.toHaveText(/[1-9]/, { timeout: 10000 });
	}

	await page.goto('/station');
	await page.getByRole('button', { name: 'Theke' }).click();
	await page.waitForURL(/\/station\/.+/);

	const row = page.locator('.row', { has: page.locator('.name', { hasText: NOTE }) });
	await expect(row).toBeVisible({ timeout: 10000 });
	await expect(row.locator('.qty')).toHaveText(`${UNITS}×`);

	// UNITS erreicht CONFIRM_PRINT_ALL_THRESHOLD (10) in StationSummary.svelte
	// -- ein natives confirm() sichert "alle drucken" ab einer zweistelligen
	// Menge ab. Playwright bricht ein unbehandeltes Dialog sonst automatisch
	// ab, deshalb hier explizit annehmen.
	page.once('dialog', (dialog) => dialog.accept());
	await row.locator('.print-all-group').click();

	// "Zuletzt fertig" zeigt den Sonderwunsch nicht an (separate Lücke, nicht
	// Teil dieses Bugs) -- der gerade abgeschlossene Batch ist aber garantiert
	// das neueste Ereignis (Sortierung absteigend nach finished_at), .first()
	// trifft ihn also zuverlässig.
	const batch = page.locator('.finished-batch').first();
	await expect(batch).toBeVisible({ timeout: 10000 });
	// Batches über COLLAPSED_BATCH_ROWS (5) zeigen standardmäßig nur die
	// ersten 5 Zeilen hinter einem eigenen Ausklapper (hands-on gemeldet,
	// 2026-08-04) -- erst nach dem Ausklappen sind alle UNITS sichtbar.
	await expect(batch.locator('.batch-row-expander')).toBeVisible();
	await batch.locator('.batch-row-expander').click();
	await expect(batch.locator('.finished-row')).toHaveCount(UNITS);

	const undoButton = batch.getByRole('button', { name: /zurückholen/ });
	await expect(undoButton).toHaveText(`alle ${UNITS} zurückholen`);

	// Regression (2026-08-04, per HAR gefunden): "alle N zurückholen" rief
	// früher onSetStatus einzeln pro Zeile auf (N ungebremste PATCH-Aufrufe),
	// jeder löste sein eigenes SSE-"orders"-Event aus -- bei einer großen
	// Gruppe (im gemeldeten Fall >200 Zeilen) ergab das einen Sturm aus fast
	// gleichzeitigen vollen open-lines-Reloads (gemessen: >200 Ladungen in
	// ~3s). Seit dem Fix (setLineStatusBatch, eine Transaktion/ein Event) darf
	// die Anzahl der open-lines-Aufrufe nicht mit UNITS mitwachsen.
	let openLinesRequests = 0;
	page.on('request', (req) => {
		if (req.url().includes('/open-lines')) openLinesRequests++;
	});

	await undoButton.click();

	// Alle UNITS Einheiten stehen danach wieder als offene Zeile bei "Insgesamt herzustellen".
	await expect(row.locator('.qty')).toHaveText(`${UNITS}×`, { timeout: 10000 });

	// Ein paar Reloads sind normal (eigener SSE-Reconnect-Refetch, Poll-Tick) --
	// deutlich weniger als UNITS (10). Der alte Bug hätte hier >= UNITS Aufrufe
	// allein durchs Undo ausgelöst, plus die schon vorhandenen.
	expect(openLinesRequests).toBeLessThan(UNITS);
});
