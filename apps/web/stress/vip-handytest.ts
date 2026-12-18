/**
 * VIP-Wechsel mit echten Handys beobachten (Befund B1, VIP-Wächter).
 *
 * Misst je Handy, wann es nach einem Leaderwechsel beim neuen Leader ankommt:
 * Im Chrome des Handys fragt eine Seite alle 0,5 s `/api/health` über eine
 * offene Keep-alive-Verbindung ab, wie die App es tut. An `gestartetAm`
 * erkennt das Skript, welcher Knoten geantwortet hat; die Startzeiten holt es
 * sich vom Notebook aus direkt von jedem Knoten. Daneben liest es per adb
 * jede Sekunde den ARP-Eintrag des Handys für die VIP (`ip neigh`) und ordnet
 * die MAC einem Knoten zu.
 *
 * Der Wechsel selbst wird von Hand ausgelöst (patronictl switchover auf einem
 * Knoten). Das Skript macht nichts am Cluster.
 *
 * Start (aus apps/web):
 *   npm run stress:vip -- --url https://prosit1.moehome.de
 *
 * Tasten im Lauf (Eingabe + Enter):
 *   m [TEXT]  Marke setzen, z. B. "m switchover". Ab hier zählt die Zeit bis
 *             zum neuen Leader je Handy.
 *   aus       Bildschirm aller Handys aus (wie gesperrt in der Tasche)
 *   doze      zusätzlich Akku "abgesteckt" melden und Doze erzwingen
 *   an        Bildschirm an, entsperren, Doze aufheben
 *   s         Stand jetzt
 *   q         beenden; Bildschirm, Akku und Doze werden zurückgesetzt
 *
 * Schreibt nichts in die Datenbank. Ausführlich: docs/einspiel-merkliste.md.
 */
import { chromium, type Browser, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { request } from 'node:https';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const { values: a } = parseArgs({
	options: {
		url: { type: 'string', default: 'https://prosit1.moehome.de' },
		vip: { type: 'string', default: '10.10.10.10' },
		knoten: { type: 'string', default: 'prosit-a=10.10.10.11,prosit-b=10.10.10.12,prosit-c=10.10.10.13' },
		geraet: { type: 'string', multiple: true },
		notiz: { type: 'string', default: '' },
		hilfe: { type: 'boolean', short: 'h', default: false }
	}
});

if (a.hilfe) {
	console.log(`VIP-Wechsel mit echten Handys beobachten (per adb, schreibt nichts).

  --url URL        Adresse der App (https://prosit1.moehome.de)
  --vip IP         virtuelle Adresse (10.10.10.10)
  --knoten LISTE   name=ip,name=ip,... (prosit-a=10.10.10.11,prosit-b=10.10.10.12,prosit-c=10.10.10.13)
  --geraet SERIAL  nur dieses Handy (mehrfach möglich), sonst alle aus "adb devices"
  --notiz TEXT     kommt in den Bericht

Tasten: m [TEXT] Marke, aus, doze, an, s Stand, q Ende`);
	process.exit(0);
}

const URL_ = a.url.replace(/\/$/, '');
const HOST = new URL(URL_).hostname;
const VIP = a.vip;
const KNOTEN = a.knoten.split(',').map((t) => {
	const [name, ip] = t.split('=');
	return { name, ip };
});

// ------------------------------------------------------------------ Hilfen

const schlafen = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const execFileP = promisify(execFile);
async function adb(...args: string[]): Promise<string> {
	const { stdout } = await execFileP('adb', args, { timeout: 15_000 });
	return stdout.trim();
}
const beginn = Date.now();
const uhrzeit = (t = Date.now()) => new Date(t).toLocaleTimeString('de-DE', { hour12: false }) + '.' + String(t % 1000).padStart(3, '0').slice(0, 1);
const protokoll: string[] = [];
function notiere(text: string, t = Date.now()) {
	const zeile = `[${uhrzeit(t)}] ${text}`;
	protokoll.push(zeile);
	console.log(zeile);
}
const mitFrist = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
	Promise.race([p, schlafen(ms).then(() => null)]).catch(() => null);

interface Gesundheit {
	gestartetAm: number;
	lage: string;
}

/**
 * /api/health direkt von einem Knoten, am Notebook vorbei an der VIP. Das
 * Zertifikat lautet auf den Namen, nicht auf die Adresse; geprüft wird hier
 * nichts, gelesen wird nur die öffentliche Statusseite.
 */
function healthDirekt(ip: string): Promise<Gesundheit | null> {
	return new Promise((fertig) => {
		const req = request(
			{ host: ip, port: 443, path: '/api/health', servername: HOST, headers: { host: HOST }, rejectUnauthorized: false, timeout: 3000 },
			(res) => {
				let text = '';
				res.on('data', (d) => (text += d));
				res.on('end', () => {
					try {
						const j = JSON.parse(text) as Gesundheit;
						fertig({ gestartetAm: j.gestartetAm, lage: j.lage });
					} catch {
						fertig(null);
					}
				});
			}
		);
		req.on('timeout', () => req.destroy());
		req.on('error', () => fertig(null));
		req.end();
	});
}

/** gestartetAm -> Knotenname, und wer gerade schreiben darf. */
const nachStart = new Map<number, string>();
let leader: string | null = null;
async function knotenLesen(): Promise<void> {
	const stand = await Promise.all(KNOTEN.map(async (k) => ({ k, h: await healthDirekt(k.ip) })));
	let neu: string | null = null;
	for (const { k, h } of stand) {
		if (!h) continue;
		nachStart.set(h.gestartetAm, k.name);
		if (h.lage !== 'schreibgeschuetzt' && h.lage !== 'unbekannt') neu = k.name;
	}
	if (neu !== leader) {
		notiere(`Leader laut Knoten: ${neu ?? 'keiner erkennbar'} (${stand.map(({ k, h }) => `${k.name} ${h?.lage ?? 'nicht erreichbar'}`).join(', ')})`);
		leader = neu;
	}
}

/** MAC -> Knotenname, aus der ARP-Tabelle des Notebooks. */
const nachMac = new Map<string, string>();
async function macsLesen(): Promise<void> {
	const win = process.platform === 'win32';
	await Promise.all(KNOTEN.map((k) => execFileP('ping', win ? ['-n', '1', '-w', '500', k.ip] : ['-c', '1', '-W', '1', k.ip]).catch(() => null)));
	const text = (await execFileP('arp', ['-a']).catch(() => ({ stdout: '' }))).stdout;
	for (const k of KNOTEN) {
		const m = new RegExp(`\\b${k.ip.replace(/\./g, '\\.')}\\b\\)?\\s+(?:at\\s+)?([0-9a-fA-F]{2}([-:])[0-9a-fA-F]{2}(?:\\2[0-9a-fA-F]{2}){4})`).exec(text);
		if (m) nachMac.set(m[1].toLowerCase().replace(/-/g, ':'), k.name);
	}
	notiere(`MAC der Knoten: ${KNOTEN.map((k) => `${k.name} ${[...nachMac].find(([, n]) => n === k.name)?.[0] ?? '?'}`).join(', ')}`);
}

// ------------------------------------------------------------------ Handy

interface Antwort {
	t: number;
	ok: boolean;
	gestartetAm?: number;
	lage?: string;
	fehler?: string;
}

class Handy {
	info = '';
	private browser: Browser | null = null;
	private page: Page | null = null;
	private readonly port: number;
	private wachVorher: string | null = null;
	private dozeGesetzt = false;
	/** Letzter Stand, für Wechsel-Meldungen. */
	knoten: string | null = null;
	private fehlerSeit: number | null = null;
	private arp = '';
	/** Seit der letzten Marke: erste Antwort vom Leader nach Fehlern oder Knotenwechsel. */
	marke: { t: number; text: string; beimLeader: number | null; ersterFehler: number | null } | null = null;
	ergebnisse: string[] = [];

	constructor(
		readonly serial: string,
		readonly nr: number
	) {
		this.port = 9500 + nr;
	}

	get name(): string {
		return `Handy ${this.nr}`;
	}

	private sh(cmd: string): Promise<string> {
		return adb('-s', this.serial, 'shell', cmd);
	}

	async vorbereiten(): Promise<void> {
		const [modell, android] = await Promise.all([
			this.sh('getprop ro.product.model').catch(() => '?'),
			this.sh('getprop ro.build.version.release').catch(() => '?')
		]);
		this.info = `${modell} (${this.serial}), Android ${android}`;
		this.wachVorher = await this.sh('settings get global stay_on_while_plugged_in').catch(() => null);
		await this.wecken();
		const arp = await this.arpLesen();
		notiere(`${this.name}: ${this.info}; ARP-Tabelle ${arp === null ? 'per adb NICHT lesbar' : 'lesbar'}`);
	}

	async wecken(): Promise<void> {
		await this.sh('settings put global stay_on_while_plugged_in 7').catch(() => '');
		await this.sh('input keyevent KEYCODE_WAKEUP').catch(() => '');
		await this.sh('wm dismiss-keyguard').catch(() => '');
	}

	async schlafenLegen(doze: boolean): Promise<void> {
		// Sonst schaltet "wach bleiben beim Laden" den Bildschirm gleich wieder an.
		await this.sh('settings put global stay_on_while_plugged_in 0').catch(() => '');
		await this.sh('input keyevent KEYCODE_SLEEP').catch(() => '');
		if (doze) {
			// Am Kabel geht ein Handy nie in Doze; so tut es, als wäre es abgesteckt.
			await this.sh('dumpsys battery unplug').catch(() => '');
			const r = await this.sh('dumpsys deviceidle force-idle').catch((e) => String(e));
			this.dozeGesetzt = true;
			notiere(`${this.name}: Doze erzwungen (${r.split('\n')[0]})`);
		}
	}

	async dozeAufheben(): Promise<void> {
		if (!this.dozeGesetzt) return;
		await this.sh('dumpsys deviceidle unforce').catch(() => '');
		await this.sh('dumpsys battery reset').catch(() => '');
		this.dozeGesetzt = false;
	}

	/** Zeile aus `ip neigh` für die VIP, null wenn nicht lesbar. */
	async arpLesen(): Promise<string | null> {
		const r = await this.sh(`ip neigh show ${VIP} 2>&1`).catch((e) => `fehler ${e}`);
		if (/denied|fehler|Cannot|not found/i.test(r)) {
			const proc = await this.sh(`grep '^${VIP} ' /proc/net/arp 2>&1`).catch(() => '');
			if (!proc || /denied|No such/i.test(proc)) return null;
			const f = proc.trim().split(/\s+/);
			return `lladdr ${f[3]} (proc)`;
		}
		return r.trim();
	}

	async arpBeobachten(): Promise<void> {
		const z = await mitFrist(this.arpLesen(), 3000);
		if (z === null) return;
		const mac = /lladdr ([0-9a-f:]{17})/i.exec(z)?.[1]?.toLowerCase();
		const zustand = /(REACHABLE|STALE|DELAY|PROBE|FAILED|INCOMPLETE|PERMANENT|NOARP)/.exec(z)?.[1] ?? '';
		const kurz = mac ? `${nachMac.get(mac) ?? mac} ${zustand}`.trim() : z || 'kein Eintrag';
		if (kurz !== this.arp) {
			notiere(`${this.name}: ARP ${VIP} -> ${kurz}`);
			this.arp = kurz;
		}
	}

	async starten(): Promise<void> {
		const ziel = `${URL_}/api/health?vip-handytest`;
		await this.sh(`am start -a android.intent.action.VIEW -d '${ziel}' com.android.chrome`);
		await adb('-s', this.serial, 'forward', `tcp:${this.port}`, 'localabstract:chrome_devtools_remote');
		const ende = Date.now() + 20_000;
		while (!this.page) {
			try {
				this.browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${this.port}`);
				this.page = this.browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('vip-handytest')) ?? null;
			} catch {
				// Chrome legt den Socket erst nach dem Start an.
			}
			if (!this.page) {
				if (Date.now() > ende) throw new Error(`${this.name}: Chrome-Tab nicht gefunden (Handy entsperrt, Chrome im Vordergrund?)`);
				await schlafen(1000);
			}
		}
		await this.page.bringToFront();
		await this.page.evaluate(() => {
			const w = window as unknown as { __vip?: { log: unknown[] } };
			if (w.__vip) return;
			const log: unknown[] = [];
			w.__vip = { log };
			const frage = async () => {
				const t = Date.now();
				const ab = new AbortController();
				const zeit = setTimeout(() => ab.abort(), 3000);
				try {
					const r = await fetch('/api/health', { cache: 'no-store', signal: ab.signal });
					const j = (await r.json()) as { gestartetAm: number; lage: string };
					log.push({ t, ok: r.ok, gestartetAm: j.gestartetAm, lage: j.lage });
				} catch (e) {
					log.push({ t, ok: false, fehler: e instanceof Error ? e.name + ': ' + e.message : String(e) });
				} finally {
					clearTimeout(zeit);
				}
				setTimeout(frage, 500);
			};
			void frage();
		});
		notiere(`${this.name}: fragt jetzt alle 0,5 s ${URL_}/api/health`);
	}

	/** Holt die Antworten ab. Bei dunklem Bildschirm steht Chrome; dann kommt eben nichts. */
	async abholen(): Promise<void> {
		const neu = await mitFrist(
			this.page!.evaluate(() => (window as unknown as { __vip: { log: unknown[] } }).__vip.log.splice(0)) as Promise<Antwort[]>,
			3000
		);
		for (const r of neu ?? []) this.auswerten(r);
	}

	private auswerten(r: Antwort): void {
		if (!r.ok) {
			if (this.fehlerSeit === null) {
				this.fehlerSeit = r.t;
				notiere(`${this.name}: keine Antwort (${r.fehler ?? 'Fehlerstatus'})`, r.t);
				if (this.marke && this.marke.ersterFehler === null && r.t >= this.marke.t) this.marke.ersterFehler = r.t;
			}
			return;
		}
		const knoten = nachStart.get(r.gestartetAm!) ?? `unbekannt (gestartet ${new Date(r.gestartetAm!).toLocaleTimeString('de-DE')})`;
		if (this.fehlerSeit !== null) {
			notiere(`${this.name}: wieder Antwort nach ${((r.t - this.fehlerSeit) / 1000).toFixed(1)} s`, r.t);
			this.fehlerSeit = null;
		}
		if (knoten !== this.knoten) {
			notiere(`${this.name}: antwortet jetzt ${knoten}, Lage ${r.lage}`, r.t);
			this.knoten = knoten;
		}
		if (this.marke && this.marke.beimLeader === null && r.t >= this.marke.t && r.lage !== 'schreibgeschuetzt' && knoten === leader) {
			// Erst zählen, wenn der Leader wirklich gewechselt hat oder es Fehler gab;
			// sonst zählt die erste Antwort des alten Leaders direkt nach der Marke.
			if (this.marke.ersterFehler !== null || this.knotenBeiMarke !== knoten) {
				this.marke.beimLeader = r.t;
				const s = ((r.t - this.marke.t) / 1000).toFixed(1);
				const zeile = `${this.name}: nach Marke "${this.marke.text}" beim Leader ${knoten} nach ${s} s`;
				notiere(zeile, r.t);
				this.ergebnisse.push(`${zeile} (${this.info})`);
			}
		}
	}

	private knotenBeiMarke: string | null = null;
	markeSetzen(t: number, text: string): void {
		this.marke = { t, text, beimLeader: null, ersterFehler: null };
		this.knotenBeiMarke = this.knoten;
	}

	stand(): string {
		return `${this.name}: ${this.fehlerSeit !== null ? 'ohne Antwort' : `bei ${this.knoten ?? '?'}`}, ARP ${this.arp || '?'}`;
	}

	async aufraeumen(): Promise<void> {
		await this.dozeAufheben();
		if (this.wachVorher !== null && this.wachVorher !== 'null') {
			await this.sh(`settings put global stay_on_while_plugged_in ${this.wachVorher}`).catch(() => '');
		}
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
const handys = geraete.map((s, i) => new Handy(s, i + 1));
let laeuft = true;

try {
	notiere(`Ziel ${URL_}, VIP ${VIP}, Knoten ${KNOTEN.map((k) => `${k.name}=${k.ip}`).join(', ')}`);
	await knotenLesen();
	await macsLesen();
	if (nachStart.size === 0) notiere('WARNUNG: kein Knoten direkt erreichbar, Antworten lassen sich keinem Knoten zuordnen');
	for (const h of handys) await h.vorbereiten();
	for (const h of handys) await h.starten();
} catch (err) {
	console.error(err instanceof Error ? err.message : err);
	for (const h of handys) await h.aufraeumen();
	process.exit(1);
}

const schleifen = [
	(async () => {
		while (laeuft) {
			await knotenLesen().catch(() => {});
			await schlafen(2000);
		}
	})(),
	...handys.map(async (h) => {
		while (laeuft) {
			await h.abholen().catch(() => {});
			await h.arpBeobachten().catch(() => {});
			await schlafen(1000);
		}
	})
];

const eingabe = createInterface({ input: process.stdin });
eingabe.on('line', (zeile) => {
	const [befehl, ...rest] = zeile.trim().split(/\s+/);
	if (befehl === 'm') {
		const t = Date.now();
		const text = rest.join(' ') || 'Marke';
		notiere(`MARKE: ${text}`, t);
		for (const h of handys) h.markeSetzen(t, text);
	} else if (befehl === 'aus' || befehl === 'doze') {
		notiere(befehl === 'doze' ? 'Bildschirm aus und Doze' : 'Bildschirm aus');
		for (const h of handys) void h.schlafenLegen(befehl === 'doze');
	} else if (befehl === 'an') {
		notiere('Bildschirm an');
		for (const h of handys) void h.dozeAufheben().then(() => h.wecken());
	} else if (befehl === 's') {
		notiere(`Leader ${leader ?? '?'}`);
		for (const h of handys) notiere(h.stand());
	} else if (befehl === 'q') {
		laeuft = false;
	}
});
process.on('SIGINT', () => (laeuft = false));
console.log('Tasten: m [TEXT] Marke, aus, doze, an, s Stand, q Ende');

await Promise.all(schleifen);
eingabe.close();
for (const h of handys) await h.aufraeumen();

const zwei = (n: number) => String(n).padStart(2, '0');
const z = new Date(beginn);
const stempel = `${z.getFullYear()}${zwei(z.getMonth() + 1)}${zwei(z.getDate())}-${zwei(z.getHours())}${zwei(z.getMinutes())}`;
const ordner = resolve(dirname(fileURLToPath(import.meta.url)), '../../server/load/ergebnisse');
mkdirSync(ordner, { recursive: true });
const datei = join(ordner, `vip-handys-${stempel}.md`);
writeFileSync(
	datei,
	[
		`# VIP-Wechsel mit Handys ${z.toLocaleString('de-DE')}`,
		'',
		`- **Ziel:** ${URL_}, VIP ${VIP}`,
		`- **Notiz:** ${a.notiz}`,
		...handys.map((h) => `- **${h.name}:** ${h.info}`),
		'',
		'## Ergebnisse',
		'',
		...(handys.flatMap((h) => h.ergebnisse).map((e) => `- ${e}`) || []),
		'',
		'## Verlauf',
		'',
		...protokoll.map((p) => `- ${p}`),
		''
	].join('\n')
);
console.log(`\nBericht: ${datei}`);
process.exit(0);
