import type { BrowserContext, Page, Route } from '@playwright/test';
import { getConfig } from './config.js';
import { recordChaosEvent } from './stats.js';
import { randomInt, sleep } from './lib.js';

/**
 * Ausfallszenarien für den Stresstest (hands-on gemeldet, 2026-08-09: "das
 * verhalten bei instabilen verbindungen ... und dann sämtliche
 * ausfallszenarien durchspielen, die es nur geben kann"). Jedes Szenario ist
 * unabhängig über die Steuerseite ein-/ausschaltbar (config.ts `chaos`),
 * angewendet auf ECHTE Playwright-Fenster -- kein Mock, dieselben Mittel wie
 * die bestehenden e2e-Specs (offline-scenarios.spec.ts,
 * sse-and-resilience.spec.ts), nur wiederholt und live regelbar statt einmalig
 * in einem Testlauf.
 *
 * Bewusst NICHT enthalten: ein echter Server-/DB-Totalausfall. Das lässt
 * sich von hier aus nicht sauber simulieren (der Node-Prozess von
 * apps/server läuft außerhalb dieses Werkzeugs) -- dafür stattdessen den
 * Server während eines laufenden Stresstests bewusst manuell stoppen/neu
 * starten (siehe README.md) und beobachten, wie alle Fenster gleichzeitig
 * in denselben Verbindungsabbruch-Zustand fallen und sich danach von selbst
 * erholen. Das echte Ereignis ist aussagekräftiger als jede Simulation davon,
 * und ein automatisiertes Kill/Restart eines geteilten Dev-Prozesses gehört
 * nicht in ein Werkzeug, das im Hintergrund für sich allein läuft.
 */

/** Komplettausfall der Verbindung für eine Weile -- der Klassiker (WLAN weg). */
export async function maybeDisconnect(id: number, context: BrowserContext): Promise<void> {
	const c = getConfig().chaos;
	if (Math.random() >= c.disconnectProb) return;
	const durationMs = randomInt(c.disconnectMinMs, c.disconnectMaxMs);
	recordChaosEvent(id, `Verbindung getrennt (${Math.round(durationMs / 1000)}s)`);
	await context.setOffline(true).catch(() => {});
	await sleep(durationMs);
	await context.setOffline(false).catch(() => {});
}

/**
 * Nur die SSE-Verbindung bricht ab, HTTP bleibt erreichbar -- der reale,
 * hands-on gemeldete iPhone-Fall (2026-08-06): "wenn das WLAN wegbricht ...
 * navigator.onLine bleibt fälschlich 'online'". Blockt gezielt `**\/events`
 * statt der ganzen Verbindung, testet den "Verbindung instabil"-Banner und
 * den Reconnect statt nur der Outbox.
 */
export async function maybeSseDrop(id: number, page: Page): Promise<void> {
	const c = getConfig().chaos;
	if (Math.random() >= c.sseDropProb) return;
	const durationMs = randomInt(c.sseDropMinMs, c.sseDropMaxMs);
	recordChaosEvent(id, `SSE getrennt, HTTP bleibt an (${Math.round(durationMs / 1000)}s)`);
	const handler = (route: Route) => route.abort();
	await page.route('**/events*', handler);
	await sleep(durationMs);
	await page.unroute('**/events*', handler).catch(() => {});
	// Erzwingt einen sofortigen Reconnect-Versuch statt auf den nächsten
	// zufälligen Verbindungsabbruch zu warten -- dasselbe Muster wie
	// sse-and-resilience.spec.ts.
	await page.evaluate(() => window.dispatchEvent(new Event('online'))).catch(() => {});
}

/**
 * Trennt die Verbindung exakt beim Absenden/Kassieren -- ein enger
 * "Request-in-flight bricht ab"-Fall statt nur "irgendwann während der
 * Runde offline". Aufrufer: `const finish = await armMidSubmitDisconnect(...)`
 * VOR dem Klick, `await finish()` danach (bringt die Verbindung zeitversetzt zurück).
 */
export async function armMidSubmitDisconnect(id: number, context: BrowserContext): Promise<() => Promise<void>> {
	const c = getConfig().chaos;
	if (Math.random() >= c.midSubmitDisconnectProb) return async () => {};
	recordChaosEvent(id, 'Abbruch mitten im Senden');
	await context.setOffline(true).catch(() => {});
	return async () => {
		await sleep(randomInt(1500, 4000));
		await context.setOffline(false).catch(() => {});
	};
}

/**
 * Registriert (einmalig pro Fenster) eine künstliche 500er-Antwort auf
 * Bestell-/Zahl-Requests -- testet Fehleranzeige + Outbox-Retry, OHNE einen
 * echten Serverausfall zu brauchen. Wahrscheinlichkeit wird bei jedem
 * abgefangenen Request live aus der Config gelesen, kein erneutes
 * Registrieren nötig, wenn der Regler sich ändert.
 */
export async function installServerErrorInjection(id: number, page: Page): Promise<void> {
	const inject = async (route: Route) => {
		const c = getConfig().chaos;
		if (route.request().method() === 'POST' && Math.random() < c.serverErrorProb) {
			recordChaosEvent(id, 'Künstlicher Serverfehler (500) injiziert');
			await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'chaos_injected' }) });
			return;
		}
		await route.continue();
	};
	await page.route('**/orders', inject);
	await page.route('**/tables/*/pay', inject);
}

/**
 * Nach dem Befüllen des Warenkorbs, aber vor dem Absenden, die Seite neu
 * laden -- testet, ob der Warenkorb-Entwurf (IndexedDB, siehe
 * sse-and-resilience.spec.ts "Warenkorb-Entwurf ... überleben einen Reload")
 * einen Reload wirklich übersteht, wiederholt statt nur einmalig.
 */
export async function maybeReloadDuringFlow(id: number, page: Page): Promise<boolean> {
	const c = getConfig().chaos;
	if (Math.random() >= c.reloadProb) return false;
	recordChaosEvent(id, 'Reload mitten im Warenkorb');
	await page.reload().catch(() => {});
	await sleep(500);
	return true;
}
