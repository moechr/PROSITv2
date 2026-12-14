import type { BrowserContext, Page } from '@playwright/test';
import { getConfig } from './config.js';
import { setActorState, bumpFinishes } from './stats.js';
import { randomDelay, sleep } from './lib.js';
import { maybeDisconnect, maybeSseDrop } from './chaos.js';

/** 'alle' = Supervisions-Ansicht (alle Stationen kombiniert); ein echter Stationsname öffnet die echte Einzelansicht dieser Ausgabestelle (hands-on gemeldet, 2026-08-09: "Die Ausgabeansichten sollen auch getestet werden"). */
export type StationTarget = { mode: 'supervision' } | { mode: 'station'; stationId: string; stationName: string };

interface ActorArgs {
	id: number;
	page: Page;
	context: BrowserContext;
	target: StationTarget;
	isStopped: () => boolean;
}

/**
 * Simuliert eine Ausgabestelle, die permanent abräumt: öffnet entweder die
 * Supervisions-Ansicht (alle Stationen gleichzeitig) oder eine echte,
 * einzelne Ausgabestelle und klickt "Alle Bons drucken" für irgendeinen
 * offenen Tisch, sobald einer da ist -- verhindert, dass die Stationsseite
 * während eines langen Stresstests unbegrenzt anwächst, ohne eine eigene,
 * künstliche "Einlöse"-Logik zu brauchen. Direkter `goto('/station/<id>')`
 * für echte Stationen statt über den Picker zu klicken -- robuster, weil
 * unabhängig vom angezeigten Namen.
 */
export async function runStationLoop({ id, page, context, target, isStopped }: ActorArgs) {
	// Kein echtes Rollen-Login im Projekt (siehe docs/architecture.md) -- "Ansicht"
	// auf der Login-Seite ist nur ein Startpunkt-Vorschlag, kein Zugriffsschutz.
	setActorState(id, 'startet');
	await page.goto('/');
	await page.getByLabel('Personal').selectOption({ label: 'Christoph' });
	await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
	await page.getByRole('button', { name: 'Einloggen' }).click();
	await page.waitForURL('**/tables', { timeout: 15000 });

	if (target.mode === 'supervision') {
		await page.goto('/station');
		await page.getByRole('button', { name: 'Alle Ausgabestellen (Supervision)' }).click();
		await page.waitForURL(/\/station\/.+/, { timeout: 15000 });
	} else {
		await page.goto(`/station/${target.stationId}`);
	}

	while (!isStopped()) {
		try {
			const cfg = getConfig();
			if (cfg.paused) {
				setActorState(id, 'wartet');
				await sleep(500);
				continue;
			}

			await maybeDisconnect(id, context);
			await maybeSseDrop(id, page);

			const printAllBtn = page.locator('.print-all:not([disabled])');
			const count = await printAllBtn.count();
			if (count > 0) {
				setActorState(id, 'räumt Station ab');
				const start = Date.now();
				// Latenz über die tatsächliche Netzwerkantwort messen (nicht über
				// "Button verschwunden" -- bei mehreren offenen Tischen zeigt
				// `.first()` nach dem Klick sonst schon den NÄCHSTEN Tisch, dessen
				// Button natürlich sichtbar bleibt).
				const responsePromise = page.waitForResponse((r) => r.url().includes('/print-batch'), { timeout: 6000 }).catch(() => null);
				await printAllBtn.first().click();
				const response = await responsePromise;
				if (response) bumpFinishes(id, Date.now() - start);
				else bumpFinishes(id);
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
