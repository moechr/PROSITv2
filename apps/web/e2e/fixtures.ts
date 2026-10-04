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

const API_BASE = 'http://localhost:3000';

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

export const test = base.extend({
	request: async ({ playwright }, use) => {
		const token = await holeToken();
		const ctx = await playwright.request.newContext({
			extraHTTPHeaders: { Authorization: `Bearer ${token}` }
		});
		await use(ctx);
		await ctx.dispose();
	}
});
