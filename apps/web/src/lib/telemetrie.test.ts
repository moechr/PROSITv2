import { beforeEach, describe, expect, it } from 'vitest';
import { fehlertext, Telemetrie, type SendeErgebnis, type Umgebung } from './telemetrie';
import { plattform } from './telemetrieStart';

const MIN = 60_000;
const START = 1_797_000_000_000;

class TestSpeicher {
	werte = new Map<string, string>();
	voll = false;
	get length() { return this.werte.size; }
	key(i: number) { return [...this.werte.keys()][i] ?? null; }
	getItem(k: string) { return this.werte.get(k) ?? null; }
	setItem(k: string, v: string) {
		if (this.voll) throw new Error('QuotaExceededError');
		this.werte.set(k, v);
	}
	removeItem(k: string) { this.werte.delete(k); }
	pakete() { return [...this.werte].filter(([k]) => k.startsWith('prosit-tm-p-')).map(([, v]) => JSON.parse(v)); }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Meldung = { deviceId: string; pakete: any[]; fragen: string[] };

function aufbau(speicher = new TestSpeicher(), app = 'v1') {
	const s = {
		speicher, zeit: START, versatz: 0 as number | null, sichtbar: true, online: true, leer: true, person: 'Hermine' as string | null,
		app, meldungen: [] as Meldung[], geplant: [] as (() => void)[], nr: 0,
		antwort: (m: Meldung): SendeErgebnis => ({ erledigt: m.fragen, offen: m.pakete.map((p) => p.id) })
	};
	const umgebung: Umgebung = {
		speicher, uhr: () => s.zeit, versatz: () => s.versatz, sichtbar: () => s.sichtbar, online: () => s.online, ausgangLeer: () => s.leer,
		person: () => s.person, name: () => null, rolle: () => 'tables', deviceId: () => 'g1', geraet: () => ({ app: s.app }),
		muster: (u) => u, neueId: () => `id-${START}-${Math.random()}-${s.nr++}`, zufall: () => 0, spaeter: (fn) => void s.geplant.push(fn),
		senden: async (m) => { s.meldungen.push(m); return s.antwort(m); }
	};
	const tm = new Telemetrie();
	tm.verbinden(umgebung);
	const anfrage = (status = 200, ms = 50, url = '/menu') => { tm.anfrageBeginnt(); tm.anfrageFertig('GET', url, status, ms); };
	const ablauf = async () => {
		for (const fn of s.geplant.splice(0)) fn();
		await new Promise((r) => setTimeout(r, 0));
	};
	return { s, tm, anfrage, ablauf };
}

let a: ReturnType<typeof aufbau>;
beforeEach(() => {
	a = aufbau();
	a.tm.einstellen('lauf-1');
});

describe('Ein- und Ausschalten', () => {
	it('tut ohne Messlauf nichts', () => {
		const b = aufbau();
		b.s.zeit += 20 * MIN;
		b.anfrage();
		b.tm.hintergrund();
		expect(b.tm.aktiv).toBe(false);
		expect(b.s.speicher.length).toBe(0);
		expect(b.s.geplant).toHaveLength(0);
	});

	it('räumt beim Ausschalten und bei neuem Messlauf alles weg', () => {
		a.anfrage();
		a.s.zeit += 6 * MIN;
		a.anfrage();
		expect(a.s.speicher.pakete()).toHaveLength(1);
		a.tm.einstellen('lauf-2');
		expect(a.s.speicher.pakete()).toHaveLength(0);
		a.tm.einstellen(null);
		expect(a.s.speicher.length).toBe(0);
	});
});

describe('Zählerpakete', () => {
	it('fasst fünf Minuten zusammen', () => {
		a.anfrage(200, 50);
		a.anfrage(200, 250);
		a.anfrage(503, 20_000);
		a.s.zeit += 6 * MIN;
		a.anfrage();
		const [p] = a.s.speicher.pakete();
		expect(p.daten.anfragen['GET /menu']).toEqual({ n: 3, klassen: [1, 1, 0, 0, 0, 1], fehler: { '5xx': 1 } });
		expect(p.bis - p.von).toBe(5 * MIN);
	});

	it('beginnt bei einem Personenwechsel neu', () => {
		a.anfrage();
		a.s.person = 'Heino';
		a.anfrage();
		expect(a.s.speicher.pakete().map((p) => p.person)).toEqual(['Hermine']);
	});

	it('bleibt unter 200 KB und wirft das Älteste weg', () => {
		for (let i = 0; i < 600; i++) {
			for (let k = 0; k < 10; k++) a.anfrage(200, 10, `/weg${k}`);
			a.s.zeit += 6 * MIN;
		}
		const groesse = [...a.s.speicher.werte].reduce((s, [k, v]) => s + k.length + v.length, 0);
		expect(groesse).toBeGreaterThan(150 * 1024);
		expect(groesse).toBeLessThan(205 * 1024);
		expect(a.s.speicher.pakete()[0].von).toBeGreaterThan(START);
	});
});

describe('Senden', () => {
	const faellig = () => {
		a.anfrage();
		a.s.zeit += 6 * MIN;
		a.anfrage();
	};

	it('hängt sich an eine Anfrage, löscht erst nach Bestätigung und fragt nur noch nach', async () => {
		faellig();
		await a.ablauf();
		expect(a.s.meldungen).toHaveLength(1);
		expect(a.s.meldungen[0].pakete).toHaveLength(1);
		const id = a.s.meldungen[0].pakete[0].id;
		expect(a.s.speicher.pakete().some((p) => p.id === id)).toBe(true);
		a.anfrage();
		expect(a.s.geplant).toHaveLength(0); // erst wieder nach 5 Minuten
		a.s.zeit += 6 * MIN;
		a.anfrage();
		await a.ablauf();
		expect(a.s.meldungen[1].fragen).toEqual([id]);
		expect(a.s.meldungen[1].pakete.map((p) => p.id)).not.toContain(id);
		expect(a.s.speicher.pakete().some((p) => p.id === id)).toBe(false);
	});

	it('schickt neu, was der Server nach einem Failover nicht mehr kennt', async () => {
		faellig();
		await a.ablauf();
		const id = a.s.meldungen[0].pakete[0].id;
		a.s.antwort = (m) => ({ erledigt: [], offen: m.pakete.map((p) => p.id) });
		for (let i = 0; i < 2; i++) {
			a.s.zeit += 6 * MIN;
			a.anfrage();
			await a.ablauf();
		}
		expect(a.s.meldungen[2].pakete.map((p) => p.id)).toContain(id);
	});

	it.each([
		['bei wartender Bestellung', () => (a.s.leer = false)],
		['im Hintergrund', () => (a.s.sichtbar = false)],
		['ohne Netz', () => (a.s.online = false)],
		['während einer laufenden Anfrage', () => a.tm.anfrageBeginnt()]
	])('sendet nicht %s', async (_, stoeren) => {
		faellig();
		stoeren();
		await a.ablauf();
		expect(a.s.meldungen).toHaveLength(0);
	});

	it('schickt höchstens 20 Pakete auf einmal', async () => {
		a.s.online = false;
		for (let i = 0; i < 40; i++) {
			a.anfrage();
			a.s.zeit += 6 * MIN;
		}
		a.s.geplant = [];
		a.s.online = true;
		// Neu gestartete App mit demselben Speicher:
		const b = aufbau(a.s.speicher);
		b.s.zeit = a.s.zeit + 2 * MIN;
		b.anfrage();
		await b.ablauf();
		expect(b.s.meldungen[0].pakete).toHaveLength(20);
	});

	it('rechnet in Serverzeit um, auch nachträglich', async () => {
		a.s.versatz = null;
		a.anfrage();
		a.s.zeit += 6 * MIN;
		a.s.versatz = 90_000;
		a.anfrage();
		await a.ablauf();
		expect(a.s.meldungen[0].pakete[0].von).toBe(START + 90_000);
		expect(a.s.meldungen[0].pakete[0]).not.toHaveProperty('versatz');
	});
});

describe('Geräteprotokoll', () => {
	const protokolle = () => a.s.speicher.pakete().filter((p) => p.art === 'protokoll');

	it('entsteht erst 30 s nach dem Anlass, höchstens alle 10 Minuten', () => {
		a.tm.ansicht('/(bedienung)/tables/[id]');
		a.tm.fehler(new Error('kaputt'));
		a.s.zeit += 10_000;
		a.anfrage();
		expect(protokolle()).toHaveLength(0);
		a.s.zeit += 30_000;
		a.anfrage(0, 8000);
		a.anfrage();
		expect(protokolle()).toHaveLength(1);
		const [{ daten }] = protokolle();
		expect(daten.grund).toBe('Fehler im Browser');
		expect(daten.ereignisse.map((e: { was: string }) => e.was)).toEqual(['gestartet', 'ansicht', 'fehler']);
		a.tm.fehler(new Error('noch einer'));
		a.s.zeit += 2 * MIN;
		a.anfrage();
		expect(protokolle()).toHaveLength(1);
		a.s.zeit += 9 * MIN;
		a.anfrage();
		expect(protokolle()).toHaveLength(2);
	});

	it('entsteht ohne Anlass nie', () => {
		for (let i = 0; i < 20; i++) { a.anfrage(); a.s.zeit += 6 * MIN; }
		expect(protokolle()).toHaveLength(0);
	});

	it('geht auch nach einer hängenden Bestellung und einem langen Funkloch hinaus', () => {
		a.tm.bestellung('versuch gescheitert', { id: 'b1', createdAt: a.s.zeit - 2 * MIN, attempts: 4 });
		a.s.zeit += MIN;
		a.anfrage();
		expect(protokolle()[0].daten.grund).toBe('Bestellung hing');
		a.s.zeit += 11 * MIN;
		a.tm.live(false);
		a.s.zeit += 2 * MIN;
		a.tm.live(true);
		a.s.zeit += MIN;
		a.anfrage();
		expect(protokolle()[1].daten.grund).toBe('lange ohne Verbindung');
	});

	it('zählt die Trennung im Hintergrund nicht als Störung', () => {
		a.tm.hintergrund();
		a.s.sichtbar = false;
		a.tm.live(false);
		a.s.zeit += 30 * MIN;
		a.s.sichtbar = true;
		a.tm.vordergrund();
		a.s.zeit += 500;
		a.tm.live(true);
		a.s.zeit += 6 * MIN;
		a.anfrage();
		expect(protokolle()).toHaveLength(0);
		expect(a.s.speicher.pakete()[0].daten.live).toEqual({ n: 1, summeMs: 500, maxMs: 500 });
	});

	it('übersteht, dass das Betriebssystem die App im Hintergrund beendet', () => {
		a.anfrage();
		a.tm.ansicht('/tables');
		a.tm.hintergrund();
		const b = aufbau(a.s.speicher, 'v2');
		b.s.zeit = a.s.zeit + MIN;
		expect(b.tm.aktiv).toBe(true);
		expect(b.s.speicher.pakete()[0].daten.anfragen['GET /menu'].n).toBe(1);
		b.tm.fehler(new Error('x'));
		b.s.zeit += MIN;
		b.anfrage();
		const p = b.s.speicher.pakete().find((x) => x.art === 'protokoll');
		expect(p.daten.ereignisse.map((e: { was: string }) => e.was)).toEqual([
			'gestartet', 'ansicht', 'hintergrund', 'gestartet', 'aktualisiert', 'fehler'
		]);
	});

	it('bleibt bei einer Fehlerschleife klein', () => {
		for (let i = 0; i < 5000; i++) a.tm.fehler(new Error(`Fehler ${i} ${'x'.repeat(400)}`));
		a.s.zeit += MIN;
		a.anfrage();
		expect(JSON.stringify(protokolle()[0].daten.ereignisse).length).toBeLessThan(17 * 1024);
		a.s.zeit += 6 * MIN;
		a.anfrage();
		const z = a.s.speicher.pakete().find((p) => p.art === 'zaehler');
		expect(z.daten.fehlerGesamt).toBe(5000);
		expect(z.daten.fehler).toHaveLength(20);
	});
});

describe('Datensparsamkeit und Robustheit', () => {
	it('lässt Token, Parameter und Objektinhalte weg', () => {
		expect(fehlertext(new TypeError('GET /x?pin=1234 Bearer abc.def'), 'app.js?v=9:1:2')).toBe('TypeError: GET /x Bearer … @ app.js:1:2');
		expect(fehlertext({ pin: '1234' })).toBe('Fehler vom Typ object');
		expect(fehlertext('x'.repeat(299) + '🍺')).toBe('x'.repeat(299));
	});

	it('nimmt von einer Bestellung nur Kennung, Alter und Versuche', () => {
		const bestellung = { id: 'b1', createdAt: START, attempts: 0, tableLabel: 'Tisch 7', lines: [{ name: 'Radler', price: 4.5, note: 'geheim' }] };
		a.tm.bestellung('endgueltig gescheitert', bestellung);
		a.s.zeit += MIN;
		a.anfrage();
		const alles = JSON.stringify([...a.s.speicher.werte]);
		expect(alles).toContain('b1');
		for (const wort of ['Tisch 7', 'Radler', '4.5', 'geheim']) expect(alles).not.toContain(wort);
	});

	it('schaltet sich bei einem eigenen Fehler still ab', () => {
		const b = aufbau();
		b.tm.einstellen('lauf-1');
		b.s.speicher.key = () => { throw new Error('gesperrt'); };
		b.anfrage();
		b.s.zeit += 6 * MIN;
		expect(() => b.anfrage()).not.toThrow();
		expect(b.tm.aktiv).toBe(false);
	});

	it('verträgt einen vollen Speicher', () => {
		a.s.speicher.voll = true;
		a.anfrage();
		a.s.zeit += 6 * MIN;
		expect(() => a.anfrage()).not.toThrow();
		expect(a.tm.aktiv).toBe(true);
	});
});

describe('plattform', () => {
	it('erkennt die üblichen Handys', () => {
		expect(plattform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')).toBe('iOS 18.1 · Safari 18.1');
		expect(plattform('Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36')).toBe('Android 15 · Chrome 130');
	});
});
