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
 * daraus die GIFs zusammen (Nebeneinander, Untertitel, Rahmen). So braucht es
 * kein ffmpeg, und beide Geräte laufen auf derselben Zeitachse.
 *
 *     npx tsx film/aufnahme.mts <ausgabeordner>
 */
import { chromium, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const WEB = process.env.FILM_WEB ?? 'http://localhost:5190';
const API = process.env.FILM_API ?? 'http://localhost:3100';
const OUT = process.argv[2] ?? 'film/rohmaterial';
const DB = process.env.FILM_DB ?? 'prosit_film';

mkdirSync(`${OUT}/bedienung`, { recursive: true });
mkdirSync(`${OUT}/ausgabe`, { recursive: true });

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
	execSync(`docker exec prosit-postgres-1 psql -U prosit -d ${DB} -c "${befehl}"`, { stdio: 'pipe' });
}

const { staff } = await api('/staff');
const admin = staff.find((s: { role: string }) => s.role === 'admin');
const { token } = await api('/login', { method: 'POST', body: JSON.stringify({ staffId: admin.id }) });

// Festablauf mit Sofortabrechnung (so wie neue Feste angelegt werden), aber
// ohne die zusätzliche Rückfrage und ohne das Rundgang-Angebot -- beides
// würde im Film nur ablenken.
const { id: _eventId, ...event } = await api('/event');
await api('/event', {
	method: 'PATCH',
	token,
	body: JSON.stringify({ ...event, sofortabrechnungEnabled: true, confirmBeforePayment: false, rundgangEnabled: false })
});

// Ein paar ältere Bestellungen anderer Tische, damit die Theke nach Betrieb
// aussieht und nicht leer.
const { rooms } = await api('/sitzplan');
const tische = new Map<number, string>();
for (const r of rooms) for (const t of r.tables) tische.set(t.tableNumber, t.id);
const { products } = await api('/products');
const produkt = (name: string) => products.find((p: { name: string }) => p.name === name);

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
// Bewusst nur ein kleiner Tisch: jede Einheit ist an der Ausgabe eine eigene
// Karte, bei mehr Vorlauf rutschte die gefilmte Bestellung unter den Rand.
await vorbestellung(1, 'Hermine', 6, [['Weizen 0,5l', 1], ['Radler 0,5l', 1]]);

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

const T0 = Date.now();
const jetzt = () => Date.now() - T0;

async function kamera(ctx: BrowserContext, page: Page, name: string) {
	const bilder: Bild[] = [];
	const cdp = await ctx.newCDPSession(page);
	let n = 0;
	cdp.on('Page.screencastFrame', async (e) => {
		const datei = `${name}/${String(++n).padStart(5, '0')}.png`;
		writeFileSync(`${OUT}/${datei}`, Buffer.from(e.data, 'base64'));
		bilder.push({ t: jetzt(), datei });
		await cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {});
	});
	await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
	return {
		bilder,
		stop: () => cdp.send('Page.stopScreencast')
	};
}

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

// Untertitel: wann welcher Abschnitt beginnt, je Gerät. schnitt.py liest das.
const kapitel: { t: number; geraet: 'bedienung' | 'ausgabe' | 'beide'; text: string }[] = [];
const sage = (geraet: 'bedienung' | 'ausgabe' | 'beide', text: string) => kapitel.push({ t: jetzt(), geraet, text });

// -------------------------------------------------------------------- Dreh

const browser = await chromium.launch();

const handyCtx = await browser.newContext({
	viewport: { width: 390, height: 780 },
	locale: 'de-DE',
	hasTouch: true,
	isMobile: true,
	deviceScaleFactor: 1
});
const ausgabeCtx = await browser.newContext({ viewport: { width: 960, height: 720 }, locale: 'de-DE', deviceScaleFactor: 1 });
await handyCtx.addInitScript(TIPP);
await ausgabeCtx.addInitScript(TIPP);
const handy = await handyCtx.newPage();
const ausgabe = await ausgabeCtx.newPage();

async function anmelden(page: Page, person: string, ansicht: string) {
	await page.goto(WEB + '/');
	await page.getByLabel('Personal').selectOption({ label: person });
	await page.getByLabel('Ansicht').selectOption({ label: ansicht });
	await page.getByRole('button', { name: 'Einloggen' }).click();
}

// Beide Geräte sind schon angemeldet, wenn der Film beginnt -- die
// Anmeldeseite ist nicht das, was man zeigen will.
await anmelden(handy, 'Anna', 'Bedienung');
await handy.waitForURL('**/tables');
await handy.locator('.table-row').first().waitFor();

await anmelden(ausgabe, 'Peter', 'Ausgabestelle');
await ausgabe.waitForURL('**/station');
await ausgabe.getByRole('button', { name: 'Theke', exact: true }).click();
await ausgabe.waitForURL(/\/station\/.+/);
await ausgabe.locator('.columns').waitFor();
await ausgabe.waitForTimeout(1500);

const kamHandy = await kamera(handyCtx, handy, 'bedienung');
const kamAusgabe = await kamera(ausgabeCtx, ausgabe, 'ausgabe');
// Ein erstes Bild von jedem Gerät erzwingen (Screencast liefert nur bei Änderung).
await handy.mouse.move(1, 1);
await ausgabe.mouse.move(1, 1);
await handy.waitForTimeout(1200);

sage('bedienung', 'Tisch wählen');
await tippe(handy, handy.getByRole('button', { name: /Tisch 4(?!\d)/ }), { warten: 900 });

sage('bedienung', 'Artikel antippen');
await tippe(handy, handy.getByRole('tab', { name: 'Getränke', exact: true }), { warten: 500 });
const bier = handy.getByRole('button', { name: 'Bier 0,5l', exact: true });
await tippe(handy, bier, { warten: 250 });
await tippe(handy, bier, { warten: 250 });
await tippe(handy, handy.getByRole('button', { name: 'Spezi 0,5l', exact: true }), { warten: 500 });
await tippe(handy, handy.getByRole('tab', { name: 'Gerichte', exact: true }), { warten: 500 });
await tippe(handy, handy.getByRole('button', { name: 'Schnitzel mit Pommes', exact: true }), { warten: 900 });

sage('bedienung', 'Bon prüfen und senden');
await tippe(handy, handy.getByRole('button', { name: /Bon prüfen/ }), { warten: 1400 });
await tippe(handy, handy.getByRole('button', { name: 'Bestellung senden' }), { warten: 200 });

sage('ausgabe', 'Sofort an der Theke');
await ausgabe.getByText(/Tisch 4/).first().waitFor({ timeout: 15000 });
await handy.waitForTimeout(2600);

sage('bedienung', 'Gleich kassieren');
const zahl = handy.getByRole('dialog').first();
await tippe(handy, handy.getByText('Alles auswählen'), { warten: 1000 });
await tippe(handy, handy.getByRole('button', { name: /Als bezahlt markieren/ }), { warten: 1500 });

sage('ausgabe', 'Abhaken – der Bon druckt');
const tisch4 = ausgabe.getByRole('button', { name: /Alle Bons für Tisch 4 drucken/ });
await tippe(ausgabe, tisch4, { warten: 2200 });

sage('bedienung', 'Status am Tisch: Getränke fertig');
await tippe(handy, handy.getByRole('button', { name: 'Status öffnen' }), { warten: 200 });
await handy.waitForTimeout(3500);

await kamHandy.stop();
await kamAusgabe.stop();
void zahl;

writeFileSync(
	`${OUT}/drehbuch.json`,
	JSON.stringify(
		{
			ende: jetzt(),
			bedienung: kamHandy.bilder,
			ausgabe: kamAusgabe.bilder,
			kapitel
		},
		null,
		1
	)
);
console.log(`fertig: ${kamHandy.bilder.length} + ${kamAusgabe.bilder.length} Bilder, ${(jetzt() / 1000).toFixed(1)} s`);
await browser.close();
