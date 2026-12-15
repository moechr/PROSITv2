/**
 * Dreht die Animationen für die GitHub-Projektseite (README).
 *
 * Wie die Handbuch-Bilder (handbuch/bilder.spec.ts) bewusst ein
 * wiederholbarer Lauf statt einer Bildschirmaufnahme von Hand: nach dem
 * nächsten Umbau einfach neu drehen. Läuft gegen einen EIGENEN, sauberen
 * Stack (Film-Datenbank, Server :3100, Web :5190) -- die Dev-Datenbank ist
 * voller e2e-Testprodukte, und die sollen nicht öffentlich im README stehen.
 * Ablauf: siehe film/README.md.
 *
 * Gefilmt wird nicht per Video, sondern per Chromium-Screencast: jedes Bild,
 * das sich ändert, kommt mit Zeitstempel als PNG an. film/schnitt.py setzt
 * daraus die GIFs zusammen (Nebeneinander, Untertitel, Rahmen, Bondrucker).
 * So braucht es kein ffmpeg, und alle Geräte laufen auf derselben Zeitachse.
 *
 *     npx tsx film/aufnahme.mts <szene> <ausgabeordner>
 *
 * Szenen:
 *   zusammenspiel  Anna (Handy) und die Theke: bestellen, kassieren, abhaken
 *   festbetrieb    zwei Bedienungen, drei Stationen, drei Drucker
 */
import { chromium, type Locator, type Page } from '@playwright/test';
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { starteDruckagent } from './druckagent.mts';

const WEB = process.env.FILM_WEB ?? 'http://localhost:5190';
const API = process.env.FILM_API ?? 'http://localhost:3100';
const DB = process.env.FILM_DB ?? 'prosit_film';
const SZENE = process.argv[2] ?? 'zusammenspiel';
const OUT = process.argv[3] ?? `film/rohmaterial/${SZENE}`;
if (!['zusammenspiel', 'festbetrieb'].includes(SZENE)) throw new Error(`Unbekannte Szene "${SZENE}"`);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- Vorbereitung

async function api(path: string, init: RequestInit & { token?: string } = {}) {
	const res = await fetch(`${API}${path}`, {
		...init,
		headers: {
			'content-type': 'application/json',
			...(init.token ? { authorization: `Bearer ${init.token}` } : {})
		}
	});
	if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
	return res.json();
}

function sql(befehl: string) {
	execSync(`docker exec ${process.env.PG_CONTAINER ?? 'prosit-postgres-1'} psql -U prosit -d ${DB} -c "${befehl}"`, { stdio: 'pipe' });
}

const { staff } = await api('/staff');
const admin = staff.find((s: { role: string }) => s.role === 'admin');
const { token } = await api('/login', { method: 'POST', body: JSON.stringify({ staffId: admin.id }) });

// Jeder Dreh beginnt leer: Bestellungen des letzten Drehs weg (Positionen,
// Zahlungen und Druckaufträge hängen per Kaskade daran) und Bestand wieder
// aufgefüllt -- Löschen gibt ihn nicht zurück, nach ein paar Drehs wäre das
// Schnitzel sonst "ausverkauft". Die Steaksemmel bleibt wie im Seed
// absichtlich ausverkauft.
sql('delete from orders');
sql("update products set stock = 50 where stock is not null and name <> 'Steaksemmel'");

// Sofortabrechnung nur in der Szene, die das Kassieren zeigt. Im
// Festbetrieb ginge sonst nach jedem Senden der Zahldialog auf und verdeckte,
// worum es dort geht. Rückfrage und Rundgang-Angebot lenken immer nur ab.
const { id: _eventId, ...event } = await api('/event');
await api('/event', {
	method: 'PATCH',
	token,
	body: JSON.stringify({
		...event,
		sofortabrechnungEnabled: SZENE === 'zusammenspiel',
		confirmBeforePayment: false,
		rundgangEnabled: false
	})
});

// Ein Drucker je Station, wie im echten Aufbau. Wiederverwendet, falls es
// ihn schon gibt -- sonst sammelten sich mit jedem Dreh neue an.
const DRUCKERNAME: Record<string, string> = { Theke: 'Thekendrucker', Küche: 'Küchendrucker', Grill: 'Grilldrucker' };
const { stations } = await api('/stations');
const vorhandeneDrucker: { id: string; name: string }[] = (await api('/print-instances', { token })).printInstances ?? [];
const drucker: { id: string; name: string; station: string }[] = [];
for (const s of stations as { id: string; name: string }[]) {
	const name = DRUCKERNAME[s.name];
	if (!name) continue;
	let d = vorhandeneDrucker.find((x) => x.name === name);
	if (!d) d = await api('/print-instances', { method: 'POST', token, body: JSON.stringify({ name }) });
	await api(`/stations/${s.id}/print-instance`, { method: 'PATCH', token, body: JSON.stringify({ printInstanceId: d!.id }) });
	drucker.push({ id: d!.id, name, station: s.name });
}

const { rooms } = await api('/sitzplan');
const tische = new Map<number, string>();
for (const r of rooms) for (const t of r.tables) tische.set(t.tableNumber, t.id);
const { products } = await api('/products');
const produkt = (name: string) => products.find((p: { name: string }) => p.name === name);

/** Eine ältere Bestellung, damit eine Ausgabe nach Betrieb aussieht und nicht leer. */
async function vorbestellung(tisch: number, kellner: string, minutenAlt: number, posten: [string, number][]) {
	// Mit der eigenen Anmeldung der Person -- der Server nimmt den Namen aus
	// dem Token, nicht aus `waiterName`.
	const person = staff.find((s: { name: string }) => s.name === kellner);
	const { token: kellnerToken } = await api('/login', { method: 'POST', body: JSON.stringify({ staffId: person.id }) });
	const orderId = randomUUID();
	await api('/orders', {
		method: 'POST',
		token: kellnerToken,
		body: JSON.stringify({
			id: orderId,
			tableId: tische.get(tisch),
			waiterName: kellner,
			lines: posten.map(([name, qty]) => {
				const p = produkt(name);
				return { id: randomUUID(), productId: p.id, name: p.name, price: p.price, qty };
			})
		})
	});
	sql(`update orders set created_at = now() - interval '${minutenAlt} minutes' where id = '${orderId}'`);
	sql(`update order_lines set added_at = now() - interval '${minutenAlt} minutes' where order_id = '${orderId}' and added_at is not null`);
}

// ------------------------------------------------------------------- Kamera

/**
 * Sichtbare Berührung: Headless gibt es keinen Zeiger, ohne Markierung sähe
 * man im Film nur Dinge passieren, ohne zu erkennen, was angetippt wurde.
 *
 * Bewusst KEIN wandernder Zeiger (erster Versuch, 2026-12-03): Bei 10-15
 * Bildern pro Sekunde im GIF sprang der von Ziel zu Ziel, das wirkte
 * komisch. Stattdessen wie die Berührungsanzeige einer Bildschirmaufnahme am
 * Handy: an der Stelle erscheint ein Punkt, ein Ring breitet sich aus und
 * verblasst. Nichts bewegt sich zwischen zwei Tipps.
 */
const TIPP = `
(() => {
	const stil = () => {
		if (document.getElementById('film-tipp-stil')) return;
		const st = document.createElement('style');
		st.id = 'film-tipp-stil';
		st.textContent = \`
			.film-tipp, .film-tipp-ring { position: fixed; width: 40px; height: 40px; margin: -20px 0 0 -20px;
				border-radius: 50%; pointer-events: none; z-index: 2147483647; box-sizing: border-box; }
			.film-tipp { background: rgba(43,58,103,.30); border: 2px solid rgba(43,58,103,.85);
				animation: film-tipp 1s ease-out forwards; }
			.film-tipp-ring { border: 3px solid rgba(43,58,103,.7); opacity: 0;
				animation: film-ring .7s ease-out .2s forwards; }
			@keyframes film-tipp { 0% { opacity: 0; transform: scale(.5) } 12% { opacity: 1; transform: scale(1) }
				30% { transform: scale(.85) } 60% { opacity: 1; transform: scale(.9) } 100% { opacity: 0; transform: scale(.9) } }
			@keyframes film-ring { 0% { opacity: .9; transform: scale(.9) } 100% { opacity: 0; transform: scale(2.3) } }\`;
		document.head.appendChild(st);
	};
	window.__filmTipp = (x, y) => {
		stil();
		for (const klasse of ['film-tipp', 'film-tipp-ring']) {
			const el = document.createElement('div');
			el.className = klasse;
			el.style.left = x + 'px';
			el.style.top = y + 'px';
			document.body.appendChild(el);
			setTimeout(() => el.remove(), 1300);
		}
	};
})();`;

interface Bild {
	t: number;
	datei: string;
}

let T0 = Date.now();
const jetzt = () => Date.now() - T0;

const browser = await chromium.launch();

const HANDY = { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true };
const AUSGABE_GROSS = { viewport: { width: 960, height: 720 } };
// 720 breit: die Ausgabe schaltet auf die einspaltige Tischliste um, die bleibt
// im Fünf-Geräte-Bild auch verkleinert lesbar (820 zeigte zwei winzige Spalten).
const AUSGABE_KLEIN = { viewport: { width: 720, height: 540 } };

/** Ein Gerät = eigener Browser-Kontext (eigene Anmeldung) mit eigener Bildspur. */
async function geraet(name: string, optionen: object) {
	const ctx = await browser.newContext({ locale: 'de-DE', deviceScaleFactor: 1, ...optionen });
	await ctx.addInitScript(TIPP);
	const page = await ctx.newPage();
	const bilder: Bild[] = [];
	mkdirSync(`${OUT}/${name}`, { recursive: true });
	let stop = async () => {};
	return {
		name,
		page,
		bilder,
		async kameraAn() {
			const cdp = await ctx.newCDPSession(page);
			let n = 0;
			cdp.on('Page.screencastFrame', async (e) => {
				const datei = `${name}/${String(++n).padStart(5, '0')}.png`;
				writeFileSync(`${OUT}/${datei}`, Buffer.from(e.data, 'base64'));
				bilder.push({ t: jetzt(), datei });
				await cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {});
			});
			await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
			// Ein erstes Bild erzwingen (der Screencast liefert nur bei Änderung).
			await page.mouse.move(1, 1);
			stop = async () => {
				await cdp.send('Page.stopScreencast');
			};
		},
		kameraAus: () => stop()
	};
}
type Geraet = Awaited<ReturnType<typeof geraet>>;

async function tippe(page: Page, ziel: Locator, { warten = 350 } = {}) {
	await ziel.scrollIntoViewIfNeeded();
	const box = (await ziel.boundingBox())!;
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	// Erst die Markierung, dann der Klick: man soll sehen, WO getippt wird,
	// bevor die Oberfläche darauf reagiert.
	await page.evaluate(([x, y]) => (window as any).__filmTipp(x, y), [x, y]);
	await page.waitForTimeout(300);
	await ziel.click();
	await page.waitForTimeout(400 + warten);
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function anmelden(page: Page, person: string, ansicht: string) {
	await page.goto(WEB + '/');
	await page.getByLabel('Personal').selectOption({ label: person });
	await page.getByLabel('Ansicht').selectOption({ label: ansicht });
	await page.getByRole('button', { name: 'Einloggen' }).click();
}

async function bedienungBereit(g: Geraet, person: string) {
	await anmelden(g.page, person, 'Bedienung');
	await g.page.waitForURL('**/tables');
	await g.page.locator('.table-row').first().waitFor();
}

async function ausgabeBereit(g: Geraet, person: string, station: string) {
	await anmelden(g.page, person, 'Ausgabestelle');
	await g.page.waitForURL('**/station');
	await g.page.getByRole('button', { name: station, exact: true }).click();
	await g.page.waitForURL(/\/station\/.+/);
	await g.page.locator('.columns').waitFor();
}

/** Artikel in der Kategorie antippen -- `[kategorie, artikel, anzahl]`. */
async function bestelle(page: Page, posten: [string, string, number][]) {
	let kategorie = '';
	for (const [kat, artikel, anzahl] of posten) {
		if (kat !== kategorie) {
			await tippe(page, page.getByRole('tab', { name: kat, exact: true }), { warten: 350 });
			kategorie = kat;
		}
		for (let i = 0; i < anzahl; i++) {
			await tippe(page, page.getByRole('button', { name: artikel, exact: true }), { warten: 200 });
		}
	}
}

async function senden(page: Page) {
	await tippe(page, page.getByRole('button', { name: /Bon prüfen/ }), { warten: 1100 });
	await tippe(page, page.getByRole('button', { name: 'Bestellung senden' }), { warten: 200 });
}

// Untertitel: wann welcher Abschnitt beginnt und welche Geräte er betrifft.
const kapitel: { t: number; geraete: string[]; text: string }[] = [];
const sage = (geraete: string[], text: string) => kapitel.push({ t: jetzt(), geraete, text });

// -------------------------------------------------------------------- Dreh

let geraete: Geraet[] = [];

if (SZENE === 'zusammenspiel') {
	// Bewusst nur ein kleiner Tisch: jede Einheit ist an der Ausgabe eine
	// eigene Karte, bei mehr Vorlauf rutschte die gefilmte Bestellung unter
	// den Rand.
	await vorbestellung(1, 'Hermine', 6, [['Weizen 0,5l', 1], ['Radler 0,5l', 1]]);

	const anna = await geraet('bedienung', HANDY);
	const theke = await geraet('ausgabe', AUSGABE_GROSS);
	geraete = [anna, theke];
	// Beide Geräte sind schon angemeldet, wenn der Film beginnt -- die
	// Anmeldeseite ist nicht das, was man zeigen will.
	await bedienungBereit(anna, 'Anna');
	await ausgabeBereit(theke, 'Peter', 'Theke');
	await theke.page.waitForTimeout(1500);

	T0 = Date.now();
	for (const g of geraete) await g.kameraAn();
	var agent = starteDruckagent({ datenbank: `postgres://prosit:prosit@localhost:5432/${DB}`, api: API, token, drucker, jetzt });
	await pause(1200);

	const h = anna.page;
	sage(['bedienung'], 'Tisch wählen');
	await tippe(h, h.getByRole('button', { name: /Tisch 4(?!\d)/ }), { warten: 900 });

	sage(['bedienung'], 'Artikel antippen');
	await bestelle(h, [
		['Getränke', 'Bier 0,5l', 2],
		['Getränke', 'Spezi 0,5l', 1],
		['Gerichte', 'Schnitzel mit Pommes', 1]
	]);
	await h.waitForTimeout(500);

	sage(['bedienung'], 'Bon prüfen und senden');
	await senden(h);

	sage(['ausgabe'], 'Sofort an der Theke');
	await theke.page.getByText(/Tisch 4/).first().waitFor({ timeout: 15000 });
	await pause(2600);

	sage(['bedienung'], 'Gleich kassieren');
	await tippe(h, h.getByText('Alles auswählen'), { warten: 1000 });
	await tippe(h, h.getByRole('button', { name: /Als bezahlt markieren/ }), { warten: 1500 });

	sage(['ausgabe'], 'Abhaken – der Bon druckt');
	await tippe(theke.page, theke.page.getByRole('button', { name: /Alle Bons für Tisch 4 drucken/ }), { warten: 3200 });

	sage(['bedienung'], 'Status am Tisch: Getränke fertig');
	await tippe(h, h.getByRole('button', { name: 'Status öffnen' }), { warten: 200 });
	await pause(3500);
} else {
	const anna = await geraet('anna', HANDY);
	const hermine = await geraet('hermine', HANDY);
	const theke = await geraet('theke', AUSGABE_KLEIN);
	const kueche = await geraet('kueche', AUSGABE_KLEIN);
	const grill = await geraet('grill', AUSGABE_KLEIN);
	geraete = [anna, hermine, theke, kueche, grill];
	await bedienungBereit(anna, 'Anna');
	await bedienungBereit(hermine, 'Hermine');
	await ausgabeBereit(theke, 'Peter', 'Theke');
	await ausgabeBereit(kueche, 'Peter', 'Küche');
	await ausgabeBereit(grill, 'Peter', 'Grill');
	// Hermine bedient den Biergarten.
	await hermine.page.getByRole('tab', { name: 'Biergarten', exact: true }).click();
	await pause(1500);

	T0 = Date.now();
	for (const g of geraete) await g.kameraAn();
	var agent = starteDruckagent({ datenbank: `postgres://prosit:prosit@localhost:5432/${DB}`, api: API, token, drucker, jetzt });
	await pause(1500);

	const alle = geraete.map((g) => g.name);
	sage(['anna', 'hermine'], 'Zwei Bedienungen bestellen gleichzeitig');
	await Promise.all([
		(async () => {
			const h = anna.page;
			await tippe(h, h.getByRole('button', { name: /Tisch 4(?!\d)/ }), { warten: 700 });
			await bestelle(h, [
				['Getränke', 'Bier 0,5l', 2],
				['Gerichte', 'Schnitzel mit Pommes', 1],
				['Vom Grill', 'Grillkäse', 1]
			]);
			await senden(h);
		})(),
		(async () => {
			const h = hermine.page;
			await pause(600);
			await tippe(h, h.getByRole('button', { name: /Tisch 11(?!\d)/ }), { warten: 700 });
			await bestelle(h, [
				['Getränke', 'Radler 0,5l', 1],
				['Getränke', 'Spezi 0,5l', 1],
				['Gerichte', 'Currywurst mit Pommes', 1],
				['Vom Grill', 'Bratwurstsemmel', 1]
			]);
			await senden(h);
		})()
	]);

	sage(['theke', 'kueche', 'grill'], 'Jede Station sieht nur ihren Teil');
	await Promise.all(
		[theke, kueche, grill].map((g) => g.page.getByText(/Tisch 11/).first().waitFor({ timeout: 15000 }))
	);
	await pause(2800);

	sage(['theke', 'kueche', 'grill'], 'Abhaken – jede Station druckt am eigenen Drucker');
	const abhaken = async (g: Geraet, tisch: number, verzoegerung: number) => {
		await pause(verzoegerung);
		await tippe(g.page, g.page.getByRole('button', { name: new RegExp(`Alle Bons für Tisch ${tisch} drucken`) }), {
			warten: 600
		});
	};
	await Promise.all([
		(async () => {
			await abhaken(theke, 4, 0);
			await abhaken(theke, 11, 300);
		})(),
		(async () => {
			await abhaken(kueche, 4, 1400);
		})(),
		(async () => {
			await abhaken(grill, 11, 2400);
		})()
	]);
	await pause(2200);

	sage(['anna', 'hermine'], 'Die Bedienung sieht, was fertig ist');
	await Promise.all([
		tippe(anna.page, anna.page.getByRole('button', { name: 'Status öffnen' }), { warten: 200 }),
		(async () => {
			await pause(500);
			await tippe(hermine.page, hermine.page.getByRole('button', { name: 'Status öffnen' }), { warten: 200 });
		})()
	]);
	await pause(4000);
	void alle;
}

for (const g of geraete) await g.kameraAus();
await agent!.stop();

writeFileSync(
	`${OUT}/drehbuch.json`,
	JSON.stringify(
		{
			szene: SZENE,
			ende: jetzt(),
			geraete: Object.fromEntries(geraete.map((g) => [g.name, g.bilder])),
			drucker: Object.fromEntries(drucker.map((d) => [d.station, d.name])),
			bons: agent!.bons,
			kapitel
		},
		null,
		1
	)
);
console.log(
	`${SZENE}: ${geraete.map((g) => `${g.name} ${g.bilder.length}`).join(', ')} Bilder, ${agent!.bons.length} Bons, ${(jetzt() / 1000).toFixed(1)} s`
);
await browser.close();
