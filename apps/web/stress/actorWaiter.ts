import type { BrowserContext, Page } from '@playwright/test';
import { getConfig } from './config.js';
import { setActorState, bumpOrders, bumpPays } from './stats.js';
import { randomInt, randomDelay, sleep, STAFF_NAMES } from './lib.js';
import { maybeDisconnect, maybeSseDrop, armMidSubmitDisconnect, installServerErrorInjection, maybeReloadDuringFlow } from './chaos.js';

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
		await client
			.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
			.catch(() => {});
	}
	appliedRef.value = cfg.networkProfile;
}

/** Zielpool der wählbaren Tisch-Buttons -- im Kollisionsmodus bewusst auf wenige Tische verengt, um gleichzeitige Bestellungen/Zahlungen am selben Tisch zu provozieren. */
async function pickTableIndex(tableCount: number, hotspotMode: boolean): Promise<number> {
	if (hotspotMode) return randomInt(0, Math.min(2, tableCount - 1));
	return randomInt(0, tableCount - 1);
}

/** Im Kollisionsmodus bewusst nicht den Raum wechseln (bleibt im Hotspot); sonst gelegentlich, damit auch der zweite Raum (Biergarten) unter Last besucht wird -- ohne Raumnamen hart zu verdrahten. */
async function maybeSwitchRoom(page: Page, hotspotMode: boolean) {
	if (hotspotMode) return;
	if (Math.random() >= 0.5) return;
	const tabs = page.getByRole('tab');
	const count = await tabs.count();
	if (count > 1) await tabs.nth(randomInt(0, count - 1)).click();
}

/** Im Ausverkaufs-Wettlauf-Modus knappe Artikel (".low-stock"-Hinweis) bevorzugen, sonst regulär irgendeinen verfügbaren Artikel. */
async function pickProductLocator(page: Page, sellOutRaceMode: boolean) {
	const all = page.locator('.product-row:not([disabled])');
	if (!sellOutRaceMode) return all;
	const lowStock = page.locator('.product-row:not([disabled])', { has: page.locator('.low-stock') });
	if ((await lowStock.count()) > 0) return lowStock;
	return all;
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

	// Künstliche 500er auf Bestellung/Zahlung, Wahrscheinlichkeit live aus der
	// Config -- einmalig pro Fenster registriert (siehe chaos.ts).
	await installServerErrorInjection(id, page);

	while (!isStopped()) {
		try {
			const cfg = getConfig();
			if (cfg.paused) {
				setActorState(id, 'wartet');
				await sleep(500);
				continue;
			}

			await applyNetworkProfile(page, netProfile);
			await maybeDisconnect(id, context);
			await maybeSseDrop(id, page);

			setActorState(id, 'denkt nach');
			await sleep(randomDelay(cfg));
			if (isStopped()) break;

			await page.goto('/tables');
			const tableButtons = page.locator('.table-main');
			await tableButtons.first().waitFor({ timeout: 10000 }).catch(() => {});
			await maybeSwitchRoom(page, cfg.chaos.hotspotMode);
			const tableCount = await tableButtons.count();
			if (tableCount === 0) {
				await sleep(1000);
				continue;
			}
			await tableButtons.nth(await pickTableIndex(tableCount, cfg.chaos.hotspotMode)).click();
			await page.waitForURL(/\/tables\/.+/, { timeout: 10000 });

			setActorState(id, 'bestellt');
			const itemGoal = randomInt(cfg.itemsPerOrderMin, cfg.itemsPerOrderMax);
			let added = 0;
			for (let i = 0; i < itemGoal; i++) {
				const products = await pickProductLocator(page, cfg.chaos.sellOutRaceMode);
				const productCount = await products.count();
				if (productCount === 0) break;
				await products.nth(randomInt(0, productCount - 1)).click();
				added++;
				await sleep(randomInt(150, 400));
			}

			if (added > 0) {
				await maybeReloadDuringFlow(id, page);
				await maybeDisconnect(id, context);

				await page.getByRole('button', { name: 'Warenkorb' }).click();
				const sendBtn = page.getByRole('button', { name: 'Bestellung senden' });
				if (await sendBtn.count()) {
					const finishDisconnect = await armMidSubmitDisconnect(id, context);
					await sendBtn.click();
					await finishDisconnect();
					// "gesendet" heißt hier: lokal in die Outbox geschrieben, NICHT
					// zwingend schon serverseitig bestätigt (Outbox-Prinzip, Ebene 1) --
					// bei injizierten Serverfehlern/Verbindungsabbrüchen zählt der
					// Versuch trotzdem, die Outbox kümmert sich selbst ums Nachliefern.
					bumpOrders(id, true);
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
							const start = Date.now();
							await confirmBtn.click();
							// Anders als die Outbox-Bestellung oben ist Kassieren ein
							// direkter, synchroner Aufruf (payTable, kein Offline-Wrapper)
							// -- Erfolg/Fehlschlag ist also sofort sichtbar und ein echtes
							// Responsiveness-Signal.
							const closed = await total
								.waitFor({ state: 'hidden', timeout: 6000 })
								.then(() => true)
								.catch(() => false);
							bumpPays(id, closed, closed ? Date.now() - start : undefined);
							if (!closed) await page.keyboard.press('Escape').catch(() => {});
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
