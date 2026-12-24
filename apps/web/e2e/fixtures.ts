import { test as base, expect, request as playwrightRequest } from '@playwright/test';

export { expect };
export type { APIRequestContext, Dialog, Locator, Page } from '@playwright/test';

/**
 * Angemeldeter `request`-Kontext für alle Specs (Ebene 11, Anmeldung).
 *
 * Seit der globalen Sperre (`apps/server/src/auth/requireAuth.ts`) braucht
 * JEDE schreibende Anfrage ein Token. Sehr viele Specs bauen ihren Ausgangs-
 * zustand aber direkt über die API auf (Produkt anlegen, Bestellung buchen,
 * Event-Schalter setzen) -- das ist Fixture-Aufbau, nicht Prüfgegenstand.
 * Ohne diese Fixture müsste an über hundert Aufrufstellen von Hand ein Header
 * ergänzt werden.
 *
 * **Bewusst NUR der `request`-Kontext, nicht der Browser.** Über
 * `use: { extraHTTPHeaders }` in der playwright.config wäre das mit einer
 * Zeile erledigt gewesen -- aber dann wäre auch jede Anfrage der laufenden App
 * automatisch angemeldet, und ein Fehler, bei dem die App ihr Token NICHT
 * mitschickt, bliebe unentdeckt. Die Specs würden grün bleiben, während die
 * echte App im Zelt 401 bekommt. Genau diese Art stiller Absicherung hat in
 * diesem Projekt schon zweimal einen Test wertlos gemacht; hier nicht noch
 * einmal.
 *
 * Der Browser meldet sich deshalb weiterhin über die echte Login-Seite an --
 * und prüft damit nebenbei, dass die Anmeldung im Zusammenspiel funktioniert.
 */

const STANDARD_API = 'http://localhost:3000';

/**
 * Zweiter lokaler Stand neben einem schon laufenden (2026-12-20: Drucker- und
 * Verwaltungs-Sitzung gleichzeitig): Server und Web laufen dann auf anderen
 * Ports, z. B. `E2E_API_BASE=http://localhost:3001` und
 * `E2E_BASE_URL=http://localhost:5184` (das Web mit `VITE_API_BASE_URL`
 * auf denselben Server). Die Specs schreiben `http://localhost:3000` fest;
 * der `request`-Kontext unten leitet das um. Ohne Variable bleibt alles wie
 * bisher.
 */
const API_BASE = process.env.E2E_API_BASE ?? STANDARD_API;

function umleiten(url: string): string {
	return API_BASE === STANDARD_API ? url : url.replace(/^http:\/\/localhost:3000(?=\/|$)/, API_BASE);
}

type AnfrageKontext = Awaited<ReturnType<typeof playwrightRequest.newContext>>;
const MIT_URL = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'fetch']);

/** Gleicher Kontext, nur mit umgeleiteten Adressen (siehe `umleiten`). */
function umgeleitet(ctx: AnfrageKontext): AnfrageKontext {
	if (API_BASE === STANDARD_API) return ctx;
	return new Proxy(ctx, {
		get(ziel, name, empfaenger) {
			const wert = Reflect.get(ziel, name, empfaenger);
			if (typeof wert !== 'function') return wert;
			if (typeof name === 'string' && MIT_URL.has(name)) {
				return (url: unknown, ...rest: unknown[]) =>
					(wert as (...a: unknown[]) => unknown).call(ziel, typeof url === 'string' ? umleiten(url) : url, ...rest);
			}
			return (wert as (...a: unknown[]) => unknown).bind(ziel);
		}
	});
}

/** Holt ein echtes Token -- derselbe Weg, den auch die Anmeldeseite geht. */
async function holeToken(staffName = 'Christoph'): Promise<string> {
	const ctx = await playwrightRequest.newContext();
	try {
		const { staff } = await ctx.get(`${API_BASE}/staff`).then((r) => r.json());
		const person = staff.find((s: { name: string }) => s.name === staffName);
		if (!person) throw new Error(`Testperson "${staffName}" nicht gefunden -- Seed/Dev-DB prüfen.`);
		const res = await ctx.post(`${API_BASE}/login`, { data: { staffId: person.id } });
		if (!res.ok()) throw new Error(`Anmeldung im Test fehlgeschlagen (${res.status()})`);
		return (await res.json()).token;
	} finally {
		await ctx.dispose();
	}
}

/**
 * Persönliche Einstellungen der Testperson auf Standard (2026-11-19): Die
 * Tests teilen sich die Dev-Datenbank mit dem, der die App parallel von Hand
 * ausprobiert. Stellte der z. B. als "Christoph" auf dem iPhone die
 * Produktauswahl auf "Suche" um, fehlten in jedem Test die Kategorie-Reiter
 * -- über die Hälfte der Bedienungs-Specs fiel dann aus, ohne dass am Code
 * etwas falsch war. Jeder Test beginnt deshalb mit denselben Einstellungen,
 * statt sich auf den Zustand der Datenbank zu verlassen.
 */
async function einstellungenZuruecksetzen(token: string) {
	const ctx = await playwrightRequest.newContext({ extraHTTPHeaders: { Authorization: `Bearer ${token}` } });
	try {
		await ctx.patch(`${API_BASE}/staff/me/preferences`, {
			data: {
				fontScale: 'normal',
				confirmBeforePayment: null,
				tableEntryMode: null,
				productPickerMode: null,
				keyboardLayout: 'qwertz'
			}
		});
		// Event-Schalter, die seit Migration 0036 für NEU angelegte Feste an
		// sind (siehe Technik-Handbuch, Fallstrick 3/4): Ein frisch geseedetes
		// Dev-Fest hätte sie an, die Suite ist gegen "aus" geschrieben -- mit
		// Sofortabrechnung geht nach dem Senden sofort der Zahldialog auf und
		// sperrt (lib/modal.ts) alles dahinter. Specs, die einen davon
		// brauchen, schalten ihn wie bisher selbst ein.
		//
		// Ebenso "zurück zur Tischliste" (Migration 0057, Default an): Die
		// Suite prüft nach dem Senden fast überall die Tischseite selbst
		// ("Gerade abgeschickt", Status, Zahldialog). Den Rücksprung prüft
		// zurueck-zur-tischliste.spec.ts eigens.
		const event = await ctx.get(`${API_BASE}/event`).then((r) => r.json());
		await ctx.patch(`${API_BASE}/event`, {
			data: {
				...event,
				sofortabrechnungEnabled: false,
				confirmBeforePayment: false,
				graceHoldEnabled: false,
				returnToTablesAfterOrder: false
			}
		});
	} finally {
		await ctx.dispose();
	}
}

export const test = base.extend<{ standardEinstellungen: void }>({
	standardEinstellungen: [
		async ({}, use) => {
			await einstellungenZuruecksetzen(await holeToken());
			await use();
		},
		{ auto: true }
	],
	request: async ({ playwright }, use) => {
		const token = await holeToken();
		const ctx = await playwright.request.newContext({
			extraHTTPHeaders: { Authorization: `Bearer ${token}` }
		});
		await use(umgeleitet(ctx));
		await ctx.dispose();
	}
});
