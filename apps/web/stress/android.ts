/**
 * Echte Android-Handys als Bedienungen im Lasttest, per adb gesteuert.
 *
 * Der Lastgenerator (`apps/server/load`) macht die Last, aber alle seine
 * Geräte teilen sich die eine Funkkarte des Laptops und sind keine Browser.
 * Die Handys hier messen das, was nur ein echtes Gerät zeigt: die App im
 * echten Chrome, über das echte WLAN, mit Service Worker, Outbox und
 * Live-Kanal -- unter der Last des Generators und während eines Ausfalls.
 *
 * Jedes Handy tippt sich durch die echte Oberfläche wie eine Bedienung:
 * Tischliste, Tisch, ein bis vier Artikel, Bon prüfen, Bestellung senden,
 * gelegentlich kassieren. Gemessen wird auf dem Handy, was eine Bedienung
 * spürt (Tischliste bis sichtbar, Tisch bis Speisekarte, Senden bis Bon zu,
 * Kassieren bis bestätigt). Dazu läuft die App im Messmodus (`?messen=1`) und
 * meldet ihre Antwortzeiten selbst an den Server; die Steuerseite des
 * Generators zeigt sie unter "Echte Geräte".
 *
 * Über adb lässt sich außerdem das WLAN eines Handys wirklich abschalten.
 * Playwright hängt am USB-Kabel und merkt davon nichts, die App aber schon:
 * Das prüft Outbox und Wiederverbinden mit echtem Funkverlust.
 *
 * Start (aus apps/web):
 *   npm run stress:android -- --url https://prosit1.moehome.de --ja-testdaten
 *
 * Tasten im Lauf (Eingabe + Enter):
 *   w [SEK]  WLAN aller Handys SEK Sekunden aus (Vorgabe 30)
 *   p        Pause an/aus (keine neuen Bestellungen)
 *   s        Zwischenstand jetzt
 *   q        beenden (WLAN wird in jedem Fall wieder eingeschaltet)
 *
 * Voraussetzungen je Handy: USB-Debugging erlaubt, Chrome installiert, im WLAN
 * des Festes. Angesteuert wird Chrome über seinen DevTools-Socket, den adb auf
 * einen Port des Laptops legt -- derselbe Weg wie chrome://inspect. Anders als
 * Playwrights `_android.launchBrowser` braucht das keinen Schalter in
 * chrome://flags und keine Hilfs-App auf dem Handy. Neue Tabs lassen sich so
 * nicht öffnen; das Skript öffnet die App deshalb per adb und übernimmt den
 * Tab. Ausführlich in docs/lasttest/plan-2026-12-cluster.md.
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const { values: a } = parseArgs({
	options: {
		url: { type: 'string' },
		api: { type: 'string' },
		admin: { type: 'string' },
		pause: { type: 'string', default: '20' },
		kassieren: { type: 'string', default: '0.25' },
		'wlan-loch': { type: 'string' },
		'wlan-loch-sek': { type: 'string', default: '20' },
		dauer: { type: 'string' },
		geraet: { type: 'string', multiple: true },
		notiz: { type: 'string', default: '' },
		'ja-testdaten': { type: 'boolean', default: false },
		hilfe: { type: 'boolean', short: 'h', default: false }
	}
});

if (a.hilfe || !a.url) {
	console.log(`Echte Android-Handys als Bedienungen (per adb).

  --url URL             Adresse der App, z. B. https://prosit1.moehome.de (Pflicht)
  --api URL             Server-API, Vorgabe <url>/api
  --admin NAME          Verwaltungsperson zum Anlegen der Handy-Personen; PIN in LAST_ADMIN_PIN
  --pause SEK           mittlere Pause zwischen zwei Aktionen eines Handys (20)
  --kassieren 0..1      Anteil der Runden, die mit Kassieren enden (0.25)
  --wlan-loch MIN       alle MIN Minuten bei einem Handy (abwechselnd) das WLAN abschalten
  --wlan-loch-sek SEK   so lange (20)
  --dauer MIN           nach so vielen Minuten beenden
  --geraet SERIAL       nur dieses Handy (mehrfach möglich), sonst alle aus "adb devices"
  --notiz TEXT          kommt in den Bericht
  --ja-testdaten        Pflicht gegen fremde Rechner: schreibt echte Bestellungen`);
	process.exit(a.hilfe ? 0 : 1);
}

const URL_ = a.url.replace(/\/$/, '');
const API = (a.api ?? `${URL_}/api`).replace(/\/$/, '');
const PAUSE_MS = Number(a.pause) * 1000;
const KASSIEREN = Number(a.kassieren);
const LOCH_ALLE_MS = a['wlan-loch'] ? Number(a['wlan-loch']) * 60_000 : 0;
const LOCH_SEK = Number(a['wlan-loch-sek']);

const host = new URL(URL_).hostname;
if (!['localhost', '127.0.0.1'].includes(host) && !a['ja-testdaten']) {
	console.error(`Die Handys schreiben echte Bestellungen und Zahlungen nach ${host}. Mit --ja-testdaten bestätigen.`);
	process.exit(1);
}

// ------------------------------------------------------------------ Hilfen

const schlafen = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const execFileP = promisify(execFile);
async function adb(...args: string[]): Promise<string> {
	const { stdout } = await execFileP('adb', args, { timeout: 30_000 });
	return stdout.trim();
}
const zufall = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));
/** Exponentiell verteilt wie beim Generator: meist kurz, manchmal lang. */
const pauseMs = () => Math.min(PAUSE_MS * 5, -Math.log(1 - Math.random()) * PAUSE_MS);
const beginn = Date.now();
const uhr = () => {
	const s = Math.round((Date.now() - beginn) / 1000);
	return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const protokoll: string[] = [];
function notiere(text: string) {
	const zeile = `[${uhr()}] ${text}`;
	protokoll.push(zeile);
	console.log(zeile);
}

function quantil(werte: number[], q: number): number | null {
	if (werte.length === 0) return null;
	const s = [...werte].sort((x, y) => x - y);
	return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}
const sek = (ms: number | null) => (ms === null ? '–' : `${(ms / 1000).toFixed(2)} s`);

async function api<T>(methode: string, pfad: string, token?: string, body?: unknown): Promise<{ status: number; daten: T }> {
	const res = await fetch(`${API}${pfad}`, {
		method: methode,
		headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
		body: body === undefined ? undefined : JSON.stringify(body),
		signal: AbortSignal.timeout(15_000)
	});
	const text = await res.text();
	return { status: res.status, daten: (text ? JSON.parse(text) : {}) as T };
}

/** Legt je Handy eine eigene Bedienung an, damit sich nichts mit dem Generator mischt. */
async function personenAnlegen(namen: string[]): Promise<void> {
	const { daten } = await api<{ staff: { id: string; name: string; role: string; pinSet: boolean }[] }>('GET', '/staff');
	const fehlend = namen.filter((n) => !daten.staff.some((p) => p.name === n));
	if (fehlend.length === 0) return;
	const admin = a.admin ? daten.staff.find((p) => p.name === a.admin) : daten.staff.find((p) => p.role === 'admin' && !p.pinSet);
	if (!admin) throw new Error('Keine Verwaltungsperson ohne PIN gefunden. --admin NAME angeben, PIN in LAST_ADMIN_PIN.');
	const pin = process.env.LAST_ADMIN_PIN;
	const login = await api<{ token?: string; message?: string }>('POST', '/login', undefined, { staffId: admin.id, ...(pin ? { pin } : {}) });
	if (!login.daten.token) throw new Error(`Anmeldung als ${admin.name} gescheitert: ${login.daten.message ?? login.status}`);
	for (const name of fehlend) {
		const neu = await api('POST', '/staff', login.daten.token, { name, role: 'kellner', allowedViews: ['bedienung'] });
		if (neu.status !== 201) throw new Error(`Konnte ${name} nicht anlegen (${neu.status}).`);
		notiere(`Person "${name}" angelegt`);
	}
}

// ------------------------------------------------------------------ Handy

type Messart = 'tischliste' | 'tisch' | 'senden' | 'kassieren';

class Handy {
	readonly messung: Record<Messart, number[]> = { tischliste: [], tisch: [], senden: [], kassieren: [] };
	bestellungen = 0;
	positionen = 0;
	kassiert = 0;
	kassierenOffen = 0;
	fehler = 0;
	letzterFehler = '';
	zustand = 'startet';
	wlanAus = false;
	rssi: number[] = [];
	info = '';
	private browser: Browser | null = null;
	private page: Page | null = null;
	private readonly port: number;
	/** Wert von "Wach bleiben beim Laden" vor dem Lauf, wird am Ende zurückgesetzt. */
	private wachVorher: string | null = null;

	constructor(
		readonly serial: string,
		readonly nr: number
	) {
		this.port = 9400 + nr;
	}

	get name(): string {
		return `Handy ${this.nr}`;
	}

	private sh(cmd: string): Promise<string> {
		return adb('-s', this.serial, 'shell', cmd);
	}

	async vorbereiten(): Promise<void> {
		const [modell, android, chrome, akku] = await Promise.all([
			this.sh('getprop ro.product.model').catch(() => '?'),
			this.sh('getprop ro.build.version.release').catch(() => '?'),
			this.sh('dumpsys package com.android.chrome | grep -m1 versionName').catch(() => '?'),
			this.sh('dumpsys battery | grep -m1 level').catch(() => '?')
		]);
		this.info = `${modell} (${this.serial}), Android ${android}, Chrome ${chrome.split('=')[1] ?? '?'}, Akku ${akku.split(':')[1]?.trim() ?? '?'} %`;
		notiere(`${this.name}: ${this.info}`);
		// Bildschirm bleibt an, solange das Kabel steckt; ein gesperrtes oder
		// dunkles Handy drosselt Chrome und verfälscht jede Messung.
		// Über die Einstellung statt `svc power stayon`: `svc` beenden manche
		// Geräte aus der adb-Shell (Samsung A5; OnePlus 7 mit fast leerem Akku).
		// Alles hier ist Komfort und darf den Lauf nicht verhindern.
		this.wachVorher = await this.sh('settings get global stay_on_while_plugged_in').catch(() => null);
		await this.sh('settings put global stay_on_while_plugged_in 7').catch(() => '');
		await this.sh('input keyevent KEYCODE_WAKEUP').catch(() => '');
		await this.sh('wm dismiss-keyguard').catch(() => '');
		if (!this.ueberNetz && (await this.wlanAn()) === false) await this.svcWlan(true);
		await this.signal();
	}

	async signal(): Promise<void> {
		const zeile = await this.sh('dumpsys wifi | grep -m1 "mWifiInfo"').catch(() => '');
		const m = /RSSI: (-?\d+)/.exec(zeile);
		if (m && Number(m[1]) > -127) this.rssi.push(Number(m[1]));
	}

	/** WLAN laut Android an (true), aus (false) oder unbekannt (null). */
	private async wlanAn(): Promise<boolean | null> {
		const zeile = await this.sh('dumpsys wifi | grep -m1 "Wi-Fi is"').catch(() => '');
		// "disabling" heißt: schon auf dem Weg nach aus (OnePlus 7, Android 12).
		return /enabled|enabling/.test(zeile) ? true : /disabled|disabling/.test(zeile) ? false : null;
	}

	/**
	 * Nur ein Versuch: Manche Hersteller beenden `svc` aus der adb-Shell
	 * (Samsung, Android 7: Exit 137, WLAN bleibt an). Deshalb nie werfen.
	 */
	private async svcWlan(an: boolean): Promise<void> {
		await this.sh(`svc wifi ${an ? 'enable' : 'disable'}`).catch(() => '');
	}

	/**
	 * Chrome selbst offline schalten, wie in den DevTools. Gilt für den Tab
	 * samt Service Worker (am Handy geprüft: `navigator.onLine` false, jeder
	 * fetch scheitert). Eine eigene CDP-Sitzung täte es nur, solange sie offen
	 * bleibt.
	 */
	private async browserOffline(offline: boolean): Promise<void> {
		await this.page?.context().setOffline(offline);
	}

	/** Per WLAN-Debugging verbunden (`adb connect`, `adb pair`) statt per USB. */
	get ueberNetz(): boolean {
		return this.serial.includes(':') || this.serial.includes('adb-tls-connect');
	}

	/**
	 * Funkloch: wenn möglich echt (WLAN des Handys aus), sonst nur im Browser.
	 *
	 * Echt geht es nur am USB-Kabel und nur, wo `svc wifi` erlaubt ist. Hängt
	 * das Handy per WLAN an adb, risse mit dem WLAN auch die Steuerung ab, und
	 * niemand könnte es wieder einschalten. Dann und wenn `svc` nicht greift,
	 * schaltet das Skript Chrome offline: Anfragen scheitern, die App sieht
	 * `offline`, Outbox und Wiederverbinden werden genauso gefordert. Was so
	 * fehlt, ist das neue Einbuchen am Access Point.
	 */
	async funkloch(sekunden: number): Promise<void> {
		if (this.wlanAus) return;
		this.wlanAus = true;
		try {
			let echt = false;
			if (!this.ueberNetz) {
				// Der Wecker läuft auf dem Handy selbst: Bricht das Skript oder
				// das Kabel mitten im Funkloch ab, kommt das WLAN trotzdem zurück.
				await this.sh(`nohup sh -c 'svc wifi disable; sleep ${sekunden}; svc wifi enable' >/dev/null 2>&1 &`).catch(() => '');
				for (let i = 0; i < 8 && !echt; i++) {
					await schlafen(500);
					echt = (await this.wlanAn()) === false;
				}
			}
			if (echt) {
				notiere(`${this.name}: WLAN aus für ${sekunden} s (echt)`);
				await schlafen(sekunden * 1000);
				await this.svcWlan(true);
			} else {
				notiere(`${this.name}: Funkloch ${sekunden} s, nur im Browser (${this.ueberNetz ? 'per WLAN an adb' : 'svc wifi greift hier nicht'})`);
				await this.browserOffline(true);
				await schlafen(sekunden * 1000);
				await this.browserOffline(false);
			}
			notiere(`${this.name}: wieder online`);
		} finally {
			this.wlanAus = false;
		}
	}

	async starten(): Promise<void> {
		const ziel = `${URL_}/?messen=1`;
		await this.sh(`am start -a android.intent.action.VIEW -d '${ziel}' com.android.chrome`);
		await adb('-s', this.serial, 'forward', `tcp:${this.port}`, 'localabstract:chrome_devtools_remote');
		const ende = Date.now() + 20_000;
		while (!this.page) {
			try {
				this.browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${this.port}`);
				this.page = this.browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith(URL_)) ?? null;
			} catch {
				// Chrome legt den Socket erst nach dem Start an.
			}
			if (!this.page) {
				if (Date.now() > ende) throw new Error(`${this.name}: Chrome-Tab mit ${URL_} nicht gefunden (Chrome im Vordergrund? Handy entsperrt?)`);
				await schlafen(1000);
			}
		}
		const page = this.page;
		page.setDefaultTimeout(20_000);
		await page.bringToFront();
		await page.goto(ziel);
		// Steht von einem früheren Lauf noch eine Anmeldung im Speicher, landet
		// die App direkt in der Tischliste.
		const personal = page.getByLabel('Personal');
		await Promise.race([personal.waitFor(), page.waitForURL('**/tables')]);
		if (!/\/tables/.test(page.url())) {
			await page.getByLabel('Personal').selectOption({ label: this.name });
			await page.getByLabel('Ansicht').selectOption({ label: 'Bedienung' });
			await page.getByRole('button', { name: 'Einloggen' }).click();
			await page.waitForURL('**/tables');
		}
		notiere(`${this.name}: angemeldet als "${this.name}", Messmodus an`);
	}

	private async zeit<T>(art: Messart, f: () => Promise<T>): Promise<T> {
		const t0 = Date.now();
		const r = await f();
		this.messung[art].push(Date.now() - t0);
		return r;
	}

	/** Eine Runde wie eine Bedienung: Tisch, Artikel, senden, manchmal kassieren. */
	async runde(): Promise<void> {
		const page = this.page!;

		this.zustand = 'Tischliste';
		await this.zeit('tischliste', async () => {
			if (/\/tables\/.+/.test(page.url())) await page.locator('button.back').click();
			else if (!/\/tables$/.test(page.url())) await page.goto(`${URL_}/tables`);
			const liste = page.getByRole('tab', { name: 'Tischliste' });
			if ((await liste.getAttribute('aria-selected')) !== 'true') await liste.click();
			await page.locator('.table-row').first().waitFor();
		});

		// Ab und zu den Raum wechseln, wie eine Bedienung mit zwei Bereichen.
		const raeume = page.locator('[role=tab]:not(:has-text("Tischliste")):not(:has-text("Zahlenfeld"))');
		const raumZahl = await raeume.count();
		if (raumZahl > 1 && Math.random() < 0.3) {
			await raeume.nth(zufall(0, raumZahl - 1)).click();
			await page.locator('.table-row').first().waitFor();
		}

		const tische = page.locator('.table-row');
		const tischZahl = await tische.count();
		if (tischZahl === 0) throw new Error('keine Tische in der Liste');

		this.zustand = 'Tisch';
		await this.zeit('tisch', async () => {
			await tische.nth(zufall(0, tischZahl - 1)).click();
			await page.waitForURL(/\/tables\/.+/);
			await page.locator('.product-row:not([disabled])').first().waitFor();
		});

		this.zustand = 'bestellt';
		const ziel = zufall(1, 4);
		let drin = 0;
		for (let i = 0; i < ziel; i++) {
			const produkte = page.locator('.product-row:not([disabled])');
			const n = await produkte.count();
			if (n === 0) break;
			await produkte.nth(zufall(0, n - 1)).click();
			drin++;
			await schlafen(zufall(300, 900));
		}
		if (drin > 0) {
			await page.locator('button.bon-pruefen').click();
			const senden = page.getByRole('button', { name: 'Bestellung senden' });
			await this.zeit('senden', async () => {
				await senden.click();
				await senden.waitFor({ state: 'hidden' });
			});
			this.bestellungen++;
			this.positionen += drin;
		}

		// Mit Sofortabrechnung geht der Zahldialog nach dem Senden von selbst auf.
		const zahldialogOffen = await page
			.locator('.total')
			.waitFor({ timeout: 1500 })
			.then(() => true)
			.catch(() => false);
		if (zahldialogOffen || Math.random() < KASSIEREN) await this.kassieren(zahldialogOffen);
	}

	private async kassieren(dialogSchonOffen: boolean): Promise<void> {
		const page = this.page!;
		this.zustand = 'kassiert';
		if (!dialogSchonOffen) {
			const knopf = page.getByRole('button', { name: /^Bezahlen/ });
			if ((await knopf.count()) === 0) return;
			await knopf.first().click();
		}
		const summe = page.locator('.total');
		await summe.waitFor();
		await summe.click();
		let t0 = Date.now();
		await page.getByRole('button', { name: 'Als bezahlt markieren' }).click();
		// Mit "Vor dem Bezahlen nachfragen" (Fest- oder Personeneinstellung)
		// kommt noch eine Rückfrage; die Messung beginnt dann beim zweiten Tippen.
		const rueckfrage = page.locator('.confirm-popup');
		if (await rueckfrage.waitFor({ timeout: 2000 }).then(() => true).catch(() => false)) {
			t0 = Date.now();
			await rueckfrage.getByRole('button', { name: 'Bezahlt markieren' }).click();
		}
		// Kassieren geht direkt an den Server, nicht über die Outbox: Erst wenn
		// der Dialog zu ist, hat der Server die Zahlung bestätigt.
		const bestaetigt = await page
			.getByRole('heading', { name: 'Bezahlen' })
			.waitFor({ state: 'hidden', timeout: 15_000 })
			.then(() => true)
			.catch(() => false);
		if (bestaetigt) {
			this.messung.kassieren.push(Date.now() - t0);
			this.kassiert++;
		} else {
			this.kassierenOffen++;
			await page.keyboard.press('Escape').catch(() => {});
			throw new Error(`Kassieren nach 15 s nicht bestätigt${this.wlanAus ? ' (WLAN aus)' : ''}`);
		}
	}

	async schleife(laeuft: () => boolean, pausiert: () => boolean): Promise<void> {
		while (laeuft()) {
			if (pausiert()) {
				this.zustand = 'Pause';
				await schlafen(500);
				continue;
			}
			this.zustand = 'denkt nach';
			await schlafen(pauseMs());
			if (!laeuft()) break;
			try {
				await this.runde();
			} catch (err) {
				this.fehler++;
				this.letzterFehler = (err instanceof Error ? err.message : String(err)).split('\n')[0].slice(0, 160);
				notiere(`${this.name}: Fehler${this.wlanAus ? ' (WLAN aus)' : ''} im Schritt "${this.zustand}": ${this.letzterFehler}`);
				notiere(`${this.name}: dabei zu sehen: ${await this.bild()}`);
				await this.page?.keyboard.press('Escape').catch(() => {});
				await schlafen(2000);
				// Neu laden räumt hängende Dialoge weg; die Outbox liegt in IndexedDB und überlebt.
				if (!this.wlanAus) await this.page?.goto(`${URL_}/tables`).catch(() => {});
			}
		}
	}

	/**
	 * Was gerade auf dem Bildschirm steht, als Text: Adresse, offene Dialoge,
	 * Hinweise. Bildschirmfotos über die DevTools-Verbindung hängen auf Android.
	 */
	private async bild(): Promise<string> {
		const page = this.page;
		if (!page) return '–';
		// Als Text, nicht als Funktion: tsx schleust in Funktionen Hilfscode
		// (`__name`) ein, den es im Browser nicht gibt.
		const text = await page
			.evaluate<string>(`(() => {
				const sichtbar = (e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed';
				const knapp = (e) => e.innerText.replace(/\\s+/g, ' ').trim().slice(0, 140);
				const teile = [...document.querySelectorAll('[role=dialog],[role=alertdialog],[role=alert],[role=status],.confirm-popup,.toast,.offline-banner')]
					.filter(sichtbar).map(knapp).filter(Boolean);
				return location.pathname + (teile.length ? ' | ' + teile.join(' | ') : ' | kein Dialog');
			})()`)
			.catch((e: Error) => `nicht lesbar (${e.message.split('\n')[0].slice(0, 60)})`);
		return text.replace(/\|/g, '/');
	}

	stand(): string {
		const p = (art: Messart) => `${sek(quantil(this.messung[art], 0.5))} / ${sek(quantil(this.messung[art], 0.95))}`;
		return (
			`${this.name}: ${this.zustand}${this.wlanAus ? ' (WLAN aus)' : ''}, ${this.bestellungen} Bestellungen, ${this.kassiert} kassiert, ` +
			`${this.fehler} Fehler | p50/p95 Tischliste ${p('tischliste')}, Tisch ${p('tisch')}, Senden ${p('senden')}, Kassieren ${p('kassieren')}` +
			(this.rssi.length ? ` | WLAN ${this.rssi[this.rssi.length - 1]} dBm` : '')
		);
	}

	async aufraeumen(): Promise<void> {
		await this.browserOffline(false).catch(() => {});
		if (!this.ueberNetz && (await this.wlanAn()) === false) await this.svcWlan(true);
		if (this.wachVorher !== null && /^\d+$/.test(this.wachVorher)) {
			await this.sh(`settings put global stay_on_while_plugged_in ${this.wachVorher}`).catch(() => {});
		}
		// Trennt nur die Verbindung; Chrome und der Tab bleiben auf dem Handy.
		await this.browser?.close().catch(() => {});
		await adb('-s', this.serial, 'forward', '--remove', `tcp:${this.port}`).catch(() => {});
	}
}

// ------------------------------------------------------------------ Lauf

const alle = (await adb('devices'))
	.split('\n')
	.slice(1)
	.map((z) => z.trim().split(/\s+/))
	.filter(([, zustand]) => zustand === 'device')
	.map(([serial]) => serial);
const geraete = a.geraet?.length ? alle.filter((s) => a.geraet!.includes(s)) : alle;
if (geraete.length === 0) {
	console.error('Kein Handy gefunden. "adb devices" muss es als "device" zeigen (USB-Debugging erlaubt?).');
	process.exit(1);
}

const handys = geraete.map((d, i) => new Handy(d, i + 1));
let laeuft = true;
let pausiert = false;
let endeGrund = '';

async function beenden(grund: string) {
	if (!laeuft) return;
	laeuft = false;
	endeGrund = grund;
	notiere(`Ende: ${grund}. Laufende Runden werden fertig.`);
}

process.on('SIGINT', () => void beenden('Strg+C'));

try {
	notiere(`Ziel ${URL_} (API ${API}), ${handys.length} Handy(s), Pause im Mittel ${a.pause} s, kassieren ${KASSIEREN}`);
	await personenAnlegen(handys.map((h) => h.name));
	for (const h of handys) await h.vorbereiten();
	for (const h of handys) await h.starten();
} catch (err) {
	console.error(err instanceof Error ? err.message : err);
	for (const h of handys) await h.aufraeumen();
	process.exit(1);
}

const schleifen = handys.map((h) => h.schleife(() => laeuft, () => pausiert));

const takt = setInterval(async () => {
	for (const h of handys) await h.signal().catch(() => {});
	for (const h of handys) notiere(h.stand());
}, 60_000);

let lochNr = 0;
const loecher = LOCH_ALLE_MS
	? setInterval(() => {
			if (laeuft) void handys[lochNr++ % handys.length].funkloch(LOCH_SEK);
		}, LOCH_ALLE_MS)
	: null;

const dauer = a.dauer ? setTimeout(() => void beenden(`${a.dauer} min um`), Number(a.dauer) * 60_000) : null;

const eingabe = createInterface({ input: process.stdin });
eingabe.on('line', (zeile) => {
	const [befehl, wert] = zeile.trim().split(/\s+/);
	if (befehl === 'w') {
		const s = Number(wert) || 30;
		notiere(`Funkloch für alle Handys, ${s} s`);
		for (const h of handys) void h.funkloch(s);
	} else if (befehl === 'p') {
		pausiert = !pausiert;
		notiere(pausiert ? 'Pause' : 'weiter');
	} else if (befehl === 's') {
		for (const h of handys) notiere(h.stand());
	} else if (befehl === 'q') {
		void beenden('q');
	}
});
console.log('Tasten: w [SEK] = WLAN aus, p = Pause, s = Stand, q = Ende');

await Promise.all(schleifen);
clearInterval(takt);
if (loecher) clearInterval(loecher);
if (dauer) clearTimeout(dauer);
eingabe.close();
for (const h of handys) await h.aufraeumen();

// ------------------------------------------------------------------ Bericht

const zeit = new Date(beginn);
const zwei = (n: number) => String(n).padStart(2, '0');
const stempel = `${zeit.getFullYear()}${zwei(zeit.getMonth() + 1)}${zwei(zeit.getDate())}-${zwei(zeit.getHours())}${zwei(zeit.getMinutes())}`;
const ordner = resolve(dirname(fileURLToPath(import.meta.url)), '../../server/load/ergebnisse');
mkdirSync(ordner, { recursive: true });
const datei = join(ordner, `handys-${stempel}.md`);
const zeile = (h: Handy, art: Messart) => {
	const w = h.messung[art];
	return `| ${h.name} | ${art} | ${w.length} | ${sek(quantil(w, 0.5))} | ${sek(quantil(w, 0.95))} | ${sek(quantil(w, 0.99))} | ${sek(w.length ? Math.max(...w) : null)} |`;
};
const bericht = [
	`# Handys im Lasttest ${zeit.toLocaleString('de-DE')}`,
	'',
	`- **Ziel:** ${URL_}`,
	`- **Dauer:** ${Math.round((Date.now() - beginn) / 60_000)} min, Ende: ${endeGrund}`,
	`- **Notiz:** ${a.notiz}`,
	`- **Einstellungen:** Pause im Mittel ${a.pause} s, kassieren ${KASSIEREN}, WLAN-Loch ${a['wlan-loch'] ? `alle ${a['wlan-loch']} min für ${LOCH_SEK} s` : 'nur von Hand'}`,
	...handys.map((h) => `- **${h.name}:** ${h.info}; WLAN ${h.rssi.length ? `${Math.min(...h.rssi)} bis ${Math.max(...h.rssi)} dBm` : 'unbekannt'}`),
	'',
	'## Summen',
	'',
	'| Handy | Bestellungen | Positionen | kassiert | Kassieren unbestätigt | Fehler | letzter Fehler |',
	'| --- | ---: | ---: | ---: | ---: | ---: | --- |',
	...handys.map((h) => `| ${h.name} | ${h.bestellungen} | ${h.positionen} | ${h.kassiert} | ${h.kassierenOffen} | ${h.fehler} | ${h.letzterFehler.replace(/\|/g, '/')} |`),
	'',
	'## Was die Bedienung spürt',
	'',
	'Gemessen auf dem Handy, vom Tippen bis zur sichtbaren Antwort. "Senden" endet, wenn der Bon zu',
	'ist (die Bestellung liegt dann in der Outbox); was der Server dazu sagt, steht im Messmodus-Teil',
	'des Generator-Berichts unter "Echte Geräte".',
	'',
	'| Handy | Schritt | Anzahl | p50 | p95 | p99 | max |',
	'| --- | --- | ---: | ---: | ---: | ---: | ---: |',
	...handys.flatMap((h) => (['tischliste', 'tisch', 'senden', 'kassieren'] as Messart[]).map((art) => zeile(h, art))),
	'',
	'## Verlauf',
	'',
	...protokoll.map((p) => `- ${p}`),
	''
].join('\n');
writeFileSync(datei, bericht);
writeFileSync(datei.replace(/\.md$/, '.json'), JSON.stringify(handys.map((h) => ({ name: h.name, info: h.info, messung: h.messung, rssi: h.rssi })), null, 1));
console.log(`\nBericht: ${datei}`);
process.exit(0);
