import type { Page } from '@playwright/test';
import { getConfig } from './config.js';
import { setActorState, bumpFinishes } from './stats.js';
import { randomDelay, sleep } from './lib.js';

interface ActorArgs {
	id: number;
	page: Page;
	isStopped: () => boolean;
}

/**
 * Simuliert eine Ausgabestelle, die permanent abräumt: öffnet die
 * Supervisions-Ansicht (alle Stationen gleichzeitig, siehe
 * (station)/station/+page.svelte) und klickt "Alle Bons drucken" für
 * irgendeinen offenen Tisch, sobald einer da ist -- verhindert, dass die
 * Stationsseite während eines langen Stresstests unbegrenzt anwächst, ohne
 * eine eigene, künstliche "Einlöse"-Logik zu brauchen.
 */
export async function runStationLoop({ id, page, isStopped }: ActorArgs) {
	// Kein echtes Rollen-Login im Projekt (siehe docs/architecture.md) -- "Ansicht"
	// auf der Login-Seite ist nur ein Startpunkt-Vorschlag, kein Zugriffsschutz.
	// Direkt per goto('/station') navigieren ist deshalb robuster als über die
	// "Ausgabestelle"-Auswahl + Einloggen zu gehen (gleiches, bewährtes Muster
	// wie e2e/station-supervision.spec.ts).
	setActorState(id, 'startet');
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Manuel' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables', { timeout: 15000 });

	await page.goto('/station');
	await page.getByRole('button', { name: 'Alle Stationen (Supervision)' }).click();
	await page.waitForURL(/\/station\/.+/, { timeout: 15000 });

	while (!isStopped()) {
		try {
			const cfg = getConfig();
			if (cfg.paused) {
				setActorState(id, 'wartet');
				await sleep(500);
				continue;
			}

			const printAllBtn = page.locator('.print-all:not([disabled])');
			const count = await printAllBtn.count();
			if (count > 0) {
				setActorState(id, 'räumt Station ab');
				await printAllBtn.first().click();
				bumpFinishes(id);
				await sleep(randomDelay(cfg));
			} else {
				setActorState(id, 'wartet');
				await sleep(1500);
			}
		} catch (err) {
			setActorState(id, 'Fehler', err instanceof Error ? err.message : String(err));
			await sleep(1000);
		}
	}
	setActorState(id, 'stoppt');
}
