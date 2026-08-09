import type { BrowserContext, Page } from '@playwright/test';
import { getConfig } from './config.js';
import { setActorState, bumpOrders, bumpPays } from './stats.js';
import { randomInt, randomDelay, sleep, STAFF_NAMES } from './lib.js';

interface ActorArgs {
	id: number;
	page: Page;
	context: BrowserContext;
	isStopped: () => boolean;
}

/** CDP-Netzwerkdrosselung nur bei tatsächlicher Profiländerung neu setzen (nicht bei jedem Loop-Durchlauf). */
async function applyNetworkProfile(page: Page, appliedRef: { value: string }) {
	const cfg = getConfig();
	if (cfg.networkProfile === appliedRef.value) return;
	const client = await page.context().newCDPSession(page).catch(() => null);
	if (!client) return;
	if (cfg.networkProfile === 'langsam') {
		await client
			.send('Network.emulateNetworkConditions', {
				offline: false,
				latency: 400,
				downloadThroughput: 50 * 1024,
				uploadThroughput: 20 * 1024
			})
			.catch(() => {});
	} else {
		// 'normal' und 'flaky' laufen beide ohne Drosselung -- 'flaky' schaltet
		// stattdessen das ganze Fenster stoßweise komplett offline (siehe unten),
		// keine parallele Drosselung nötig.
		await client
			.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
			.catch(() => {});
	}
	appliedRef.value = cfg.networkProfile;
}

/**
 * Bildet echte WLAN-Aussetzer nach (dasselbe Prinzip wie
 * e2e/offline-scenarios.spec.ts) -- genau der Fall, für den die Outbox
 * gebaut wurde: mit einer gewissen Wahrscheinlichkeit pro Bestellversuch
 * kurz komplett offline gehen, dann automatisch zurück.
 */
async function maybeFlakyOutage(context: BrowserContext) {
	const cfg = getConfig();
	if (cfg.networkProfile !== 'flaky') return;
	if (Math.random() >= 0.2) return;
	await context.setOffline(true).catch(() => {});
	await sleep(randomInt(2000, 6000));
	await context.setOffline(false).catch(() => {});
}

export async function runWaiterLoop({ id, page, context, isStopped }: ActorArgs) {
	const netProfile = { value: 'normal' };
	const staffName = STAFF_NAMES[id % STAFF_NAMES.length];

	setActorState(id, 'startet');
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: staffName });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables', { timeout: 15000 });

	while (!isStopped()) {
		try {
			const cfg = getConfig();
			if (cfg.paused) {
				setActorState(id, 'wartet');
				await sleep(500);
				continue;
			}

			await applyNetworkProfile(page, netProfile);
			setActorState(id, 'denkt nach');
			await sleep(randomDelay(cfg));
			if (isStopped()) break;

			await page.goto('/tables');
			const tableButtons = page.locator('.table-main');
			await tableButtons.first().waitFor({ timeout: 10000 }).catch(() => {});
			const tableCount = await tableButtons.count();
			if (tableCount === 0) {
				await sleep(1000);
				continue;
			}
			await tableButtons.nth(randomInt(0, tableCount - 1)).click();
			await page.waitForURL(/\/tables\/.+/, { timeout: 10000 });

			setActorState(id, 'bestellt');
			const itemGoal = randomInt(cfg.itemsPerOrderMin, cfg.itemsPerOrderMax);
			let added = 0;
			for (let i = 0; i < itemGoal; i++) {
				const products = page.locator('.product-row:not([disabled])');
				const productCount = await products.count();
				if (productCount === 0) break;
				await products.nth(randomInt(0, productCount - 1)).click();
				added++;
				await sleep(randomInt(150, 400));
			}

			if (added > 0) {
				await maybeFlakyOutage(context);
				await page.getByRole('button', { name: 'Warenkorb' }).click();
				const sendBtn = page.getByRole('button', { name: 'Bestellung senden' });
				if (await sendBtn.count()) {
					await sendBtn.click();
					bumpOrders(id, true);
					// Nach dem Absenden schließt sich die Warenkorb-Ansicht selbst
					// (Outbox-Toast) -- kurz Zeit geben, bevor es weitergeht.
					await sleep(300);
				} else {
					await page.keyboard.press('Escape').catch(() => {});
				}
			}

			if (Math.random() < cfg.payProbability) {
				setActorState(id, 'kassiert');
				const payBtn = page.getByRole('button', { name: /^Bezahlen/ });
				if (await payBtn.count()) {
					await payBtn.first().click();
					const total = page.locator('.total');
					if (await total.count()) {
						await total.click();
						const confirmBtn = page.getByRole('button', { name: 'Als bezahlt markieren' });
						if (await confirmBtn.count()) {
							await confirmBtn.click();
							bumpPays(id);
						}
					}
				}
			}
		} catch (err) {
			// Einzelne fehlgeschlagene Runde crasht das Fenster nicht -- kurz
			// warten und von vorn (nächster /tables-Aufruf räumt hängengebliebene
			// Dialoge/Sheets i. d. R. selbst weg).
			bumpOrders(id, false);
			setActorState(id, 'Fehler', err instanceof Error ? err.message : String(err));
			await sleep(1000);
		}
	}
	setActorState(id, 'stoppt');
}
