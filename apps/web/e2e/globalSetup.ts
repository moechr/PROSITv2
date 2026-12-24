import { request, type APIRequestContext } from '@playwright/test';

/**
 * Prüft vor dem e2e-Lauf, ob die Datenbank hinter dem e2e-Server taugt.
 *
 * Anlass (2026-12-20): In `prosit_e2e` lagen ~1.400 offene Bestellungen eines
 * Lasttests vom 12.12., und der Seed war älter als die Specs (ohne
 * „Bratwurstsemmel“). Ergebnis: drei Stunden Laufzeit und acht rote
 * Ausgabestellen-Specs, die mit dem Code nichts zu tun hatten -- die Theke war
 * so voll, dass die eigene neue Zeile nicht zu finden war.
 *
 * Statt solche Läufe stillschweigend durchlaufen zu lassen, bricht der Lauf
 * hier mit einem klaren Hinweis ab. Abhilfe: e2e-Server anhalten,
 * `npm --prefix apps/server run e2e:frisch` (mit DATABASE_URL auf prosit_e2e),
 * Server wieder starten. Mit `PROSIT_E2E_ALTLAST_OK=1` lässt sich die Prüfung
 * bewusst übergehen.
 *
 * **Offene Positionen räumt die Suite selbst ab** -- aber nur in einer
 * Datenbank, die `e2e:frisch` angelegt hat (Fest „Dev-Fest (e2e)“). Viele Specs
 * lassen Positionen offen liegen, gut 100 je Gesamtlauf. Die Ausgabestelle zeigt
 * nur die 200 ältesten (OPEN_LINES_LIMIT, routes/orderStatus.ts). Schon im
 * zweiten Lauf landeten neue Testzeilen dahinter und blieben unsichtbar, und
 * acht Ausgabestellen-Specs fielen um (2026-12-21 nachgestellt). Vor jedem Lauf
 * werden die übrig gebliebenen deshalb auf „serviert“ gesetzt, wie am Fest nach
 * dem Abräumen. Gegen jede andere Datenbank (etwa prosit_dev, in der jemand von
 * Hand bestellt hat) wird nichts verändert: Dort bricht der Lauf bei zu vielen
 * offenen Positionen nur mit Hinweis ab.
 */

const API_BASE = 'http://localhost:3000';
/** Name des Fests, das `apps/server/db/e2eFrisch.ts` anlegt. Nur dort räumt die Suite selbst ab. */
export const E2E_FEST = 'Dev-Fest (e2e)';
/** Ab so vielen offenen Positionen (Limit der Ausgabestelle: 200) wird es eng. */
const OFFEN_GRENZE = 100;

/** Produkte, auf die sich Specs verlassen; fehlt eins, ist der Seed veraltet. */
const PFLICHTPRODUKTE = ['Bier 0,5l', 'Wasser 0,5l', 'Spezi 0,5l', 'Bratwurstsemmel'];

export function befundeAltlast(staff: { name: string }[], products: { name: string }[]): string[] {
	const befunde: string[] = [];
	const lasttest = staff.filter((s) => /^Lasttest \d+$/.test(s.name)).length;
	if (lasttest > 0) befunde.push(`${lasttest} Personen "Lasttest NN" -- hier lief ein Lasttest, seine Bestellungen verstopfen die Ausgabestellen.`);
	const namen = new Set(products.map((p) => p.name));
	const fehlend = PFLICHTPRODUKTE.filter((n) => !namen.has(n));
	if (fehlend.length > 0) befunde.push(`Seed veraltet, es fehlt: ${fehlend.join(', ')}.`);
	return befunde;
}

interface OffeneZeile {
	line: { lineId: string; status: string };
}

/** Setzt alle offenen Positionen auf "serviert". Gibt die Zahl der abgeräumten zurück. */
async function offeneAbraeumen(ctx: APIRequestContext, token: string): Promise<number> {
	let abgeraeumt = 0;
	for (let runde = 0; runde < 50; runde++) {
		const zeilen = (await ctx.get(`${API_BASE}/stations/open-lines/all`).then((r) => r.json())) as OffeneZeile[];
		const offen = zeilen.filter((z) => z.line.status === 'offen' || z.line.status === 'in_arbeit').map((z) => z.line.lineId);
		if (offen.length === 0) break;
		const res = await ctx.patch(`${API_BASE}/order-lines/status-batch`, {
			headers: { Authorization: `Bearer ${token}` },
			data: { lineIds: offen, status: 'serviert' }
		});
		if (!res.ok()) throw new Error(`Abräumen der offenen Positionen fehlgeschlagen (${res.status()}).`);
		abgeraeumt += offen.length;
	}
	return abgeraeumt;
}

async function anmelden(ctx: APIRequestContext): Promise<string> {
	const { staff } = await ctx.get(`${API_BASE}/staff`).then((r) => r.json());
	const person = (staff as { id: string; name: string }[]).find((s) => s.name === 'Christoph');
	if (!person) throw new Error('Testperson "Christoph" nicht gefunden -- Seed prüfen (npm run e2e:frisch).');
	const res = await ctx.post(`${API_BASE}/login`, { data: { staffId: person.id } });
	if (!res.ok()) throw new Error(`Anmeldung für das Abräumen fehlgeschlagen (${res.status()}).`);
	return (await res.json()).token as string;
}

export default async function globalSetup(): Promise<void> {
	if (process.env.PROSIT_E2E_ALTLAST_OK === '1') return;
	const ctx = await request.newContext();
	try {
		const [staff, products, event] = await Promise.all([
			ctx.get(`${API_BASE}/staff`).then((r) => r.json()).then((j) => j.staff as { name: string }[]),
			ctx.get(`${API_BASE}/products`).then((r) => r.json()).then((j) => j.products as { name: string }[]),
			ctx.get(`${API_BASE}/event`).then((r) => r.json()) as Promise<{ name: string }>
		]);
		const befunde = befundeAltlast(staff, products);

		if (befunde.length === 0 && event.name === E2E_FEST) {
			const n = await offeneAbraeumen(ctx, await anmelden(ctx));
			if (n > 0) console.log(`e2e: ${n} offene Positionen aus früheren Läufen auf "serviert" gesetzt.`);
		} else {
			const offen = Number((await ctx.get(`${API_BASE}/stations/open-lines/all`)).headers()['x-open-lines-total'] ?? 0);
			if (offen > OFFEN_GRENZE) {
				befunde.push(
					`${offen} offene Positionen -- die Ausgabestelle zeigt nur die 200 ältesten, neue Testzeilen wären unsichtbar. ` +
						`Abgeräumt wird nur in einer Datenbank von e2e:frisch (Fest "${E2E_FEST}", hier: "${event.name}").`
				);
			}
		}

		if (befunde.length > 0) {
			throw new Error(
				[
					'Die e2e-Datenbank taugt so nicht für einen Lauf:',
					...befunde.map((b) => `  - ${b}`),
					'Abhilfe: e2e-Server anhalten, dann',
					'  DATABASE_URL=postgres://prosit:prosit@localhost:5432/prosit_e2e npm --prefix apps/server run e2e:frisch',
					'und den Server wieder starten. Bewusst übergehen: PROSIT_E2E_ALTLAST_OK=1.'
				].join('\n')
			);
		}
	} finally {
		await ctx.dispose();
	}
}
