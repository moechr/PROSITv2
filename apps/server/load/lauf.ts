/**
 * Ein Lasttest-Lauf: legt die virtuellen Geräte an, nimmt Änderungen von der
 * Steuerseite entgegen, lässt am Ende alles auslaufen, gleicht mit dem Server
 * ab und schreibt den Bericht.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Funk, FUNKPROFILE, schlafen, type FunkprofilName } from './funk.js';
import { Bedienung, LASTPROFILE, Station, type Kontext, type LastprofilName, type Produkt } from './geraete.js';
import { Messung } from './messung.js';

export interface Einstellungen {
	bedienungen: number;
	last: LastprofilName;
	/** Überschreibt die Pause des Lastprofils, wenn gesetzt. */
	pauseSek: number | null;
	wlan: FunkprofilName;
	/** Anteil der Bedienungen mit diesem WLAN; der Rest hat stabiles. */
	wlanAnteil: number;
	wlanStationen: FunkprofilName;
}

export interface Ziel {
	api: string;
	adminName: string | null;
	adminPin: string | null;
	notiz: string;
}

type Zustand = 'startet' | 'laeuft' | 'pausiert' | 'auslauf' | 'fertig';

const MAX_BEDIENUNGEN = 100;
const ERGEBNISSE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ergebnisse');

/** Verteilt gestörte Geräte gleichmäßig statt alle am Anfang der Liste. */
function gestoert(nr: number, anteil: number): boolean {
	return ((nr * 0.6180339887) % 1) < anteil;
}

export class Lauf {
	readonly ctx: Kontext;
	zustand: Zustand = 'startet';
	readonly beginn = Date.now();
	private bedienungen: Bedienung[] = [];
	private stationen: Station[] = [];
	private personen = new Map<string, string>();
	private adminToken = '';
	private referenz: Funk;
	private kopf: Record<string, string> = {};
	echteGeraete: unknown = null;
	protokoll: { am: number; text: string }[] = [];
	bericht: { datei: string; zusammenfassung: string[] } | null = null;

	constructor(
		readonly ziel: Ziel,
		readonly einstellungen: Einstellungen
	) {
		this.ctx = {
			messung: new Messung(),
			last: { ...LASTPROFILE[einstellungen.last] },
			produkte: [],
			tische: [],
			zeilen: new Map(),
			bezahlt: new Map(),
			pausiert: false,
			aktiv: true
		};
		this.referenz = new Funk('stabil', ziel.api);
		this.lastAnwenden();
	}

	notiere(text: string): void {
		this.protokoll.push({ am: Date.now(), text });
		console.log(`[${this.uhr()}] ${text}`);
	}

	private uhr(): string {
		const sek = Math.round((Date.now() - this.beginn) / 1000);
		return `${String(Math.floor(sek / 60)).padStart(2, '0')}:${String(sek % 60).padStart(2, '0')}`;
	}

	/** Anfragen ohne Störung, für Einrichtung und Abgleich -- sie zählen nicht in die Messung. */
	private async direkt<T>(methode: string, pfad: string, body?: unknown): Promise<{ status: number; daten: T }> {
		return this.referenz.anfrage<T>(methode, pfad, { body, token: this.adminToken || null, stoerungen: false, timeoutMs: 30_000 });
	}

	async einrichten(): Promise<void> {
		const health = await this.direkt<{ ok?: boolean }>('GET', '/health').catch(() => null);
		if (!health || health.status !== 200) throw new Error(`Server unter ${this.ziel.api} nicht erreichbar (GET /health).`);

		const staff = await this.direkt<{ staff: { id: string; name: string; role: string; pinSet: boolean }[] }>('GET', '/staff');
		const liste = staff.daten?.staff ?? [];
		for (const p of liste) this.personen.set(p.name, p.id);
		const admin = this.ziel.adminName
			? liste.find((p) => p.name === this.ziel.adminName)
			: liste.find((p) => p.role === 'admin' && !p.pinSet);
		if (!admin) throw new Error('Keine Verwaltungsperson gefunden. --admin <Name> angeben (PIN über LAST_ADMIN_PIN).');
		const login = await this.direkt<{ token?: string; message?: string }>('POST', '/login', {
			staffId: admin.id,
			...(this.ziel.adminPin ? { pin: this.ziel.adminPin } : {})
		});
		if (login.status !== 200 || !login.daten.token) throw new Error(`Anmeldung als ${admin.name} gescheitert: ${login.daten.message ?? login.status}`);
		this.adminToken = login.daten.token;

		const [menu, sitzplan, stationen] = await Promise.all([
			this.direkt<{ products: Produkt[] }>('GET', '/menu'),
			this.direkt<{ rooms: { tables: { id: string }[] }[] }>('GET', '/sitzplan'),
			this.direkt<{ stations: { id: string; name: string; releaseDelaySeconds?: number }[] }>('GET', '/stations')
		]);
		this.ctx.produkte = menu.daten.products ?? [];
		this.ctx.tische = (sitzplan.daten.rooms ?? []).flatMap((r) => r.tables.map((t) => t.id));
		const stationsliste = stationen.daten?.stations ?? [];
		if (this.ctx.produkte.length === 0 || this.ctx.tische.length === 0) throw new Error('Speisekarte oder Sitzplan ist leer -- erst ein Fest einrichten.');

		// Frühere Messwerte echter Geräte gehören nicht in diesen Lauf.
		await this.direkt('DELETE', '/messwerte/auswertung').catch(() => {});

		this.notiere(
			`Ziel ${this.ziel.api}: ${this.ctx.produkte.length} Produkte, ${this.ctx.tische.length} Tische, ${stationsliste.length} Stationen, angemeldet als ${admin.name}`
		);

		for (const s of stationsliste) {
			const station = new Station(s.id, s.name, new Funk(this.einstellungen.wlanStationen, this.ziel.api), this.adminToken, this.ctx, s.releaseDelaySeconds ?? 0);
			this.stationen.push(station);
			void station.starten();
		}
		await this.bedienungenAnpassen();
		this.zustand = 'laeuft';

		void this.referenzMessen();
		void this.echteGeraeteHolen();
	}

	private async person(nr: number): Promise<{ id: string; name: string }> {
		const name = `Lasttest ${String(nr).padStart(2, '0')}`;
		let id = this.personen.get(name);
		if (!id) {
			const neu = await this.direkt<{ id: string }>('POST', '/staff', { name, role: 'kellner', allowedViews: ['bedienung'] });
			if (neu.status !== 201) throw new Error(`Konnte ${name} nicht anlegen (${neu.status}).`);
			id = neu.daten.id;
			this.personen.set(name, id);
		}
		return { id, name };
	}

	private async bedienungenAnpassen(): Promise<void> {
		const ziel = Math.max(0, Math.min(MAX_BEDIENUNGEN, Math.round(this.einstellungen.bedienungen)));
		const aktive = this.bedienungen.filter((b) => b.lebt());
		// Hinzufügen: über die ersten Sekunden verteilt, nicht alle im selben Moment.
		for (let nr = aktive.length + 1; nr <= ziel; nr++) {
			const funk = new Funk(gestoert(nr, this.einstellungen.wlanAnteil) ? this.einstellungen.wlan : 'stabil', this.ziel.api, {
				'X-Forwarded-For': `10.99.${Math.floor(nr / 250)}.${(nr % 250) + 1}`
			});
			const b = new Bedienung(nr, await this.person(nr), funk, this.ctx);
			this.bedienungen.push(b);
			void b.starten(this.zustand === 'startet' ? Math.random() * 30_000 : Math.random() * 3000);
		}
		// Abziehen: die zuletzt hinzugekommenen zuerst.
		for (const b of aktive.slice(ziel).reverse()) b.abziehen();
		this.bedienungen = this.bedienungen.filter((b) => b.lebt());
	}

	private lastAnwenden(): void {
		this.ctx.last = { ...LASTPROFILE[this.einstellungen.last] };
		if (this.einstellungen.pauseSek) this.ctx.last.pauseSek = this.einstellungen.pauseSek;
	}

	private funkAnwenden(): void {
		this.bedienungen.forEach((b) => {
			b.funk.profilName = gestoert(b.nr, this.einstellungen.wlanAnteil) ? this.einstellungen.wlan : 'stabil';
		});
		for (const s of this.stationen) s.funk.profilName = this.einstellungen.wlanStationen;
	}

	/** Von der Steuerseite. Unbekanntes wird ignoriert, Werte werden begrenzt. */
	async aendern(neu: Partial<Einstellungen>): Promise<void> {
		const e = this.einstellungen;
		const vorher = JSON.stringify(e);
		if (typeof neu.bedienungen === 'number') e.bedienungen = Math.max(0, Math.min(MAX_BEDIENUNGEN, Math.round(neu.bedienungen)));
		if (neu.last && neu.last in LASTPROFILE) e.last = neu.last;
		if (neu.pauseSek === null || (typeof neu.pauseSek === 'number' && neu.pauseSek >= 1)) e.pauseSek = neu.pauseSek;
		if (neu.wlan && neu.wlan in FUNKPROFILE) e.wlan = neu.wlan;
		if (typeof neu.wlanAnteil === 'number') e.wlanAnteil = Math.max(0, Math.min(1, neu.wlanAnteil));
		if (neu.wlanStationen && neu.wlanStationen in FUNKPROFILE) e.wlanStationen = neu.wlanStationen;
		if (JSON.stringify(e) === vorher) return;

		this.lastAnwenden();
		this.funkAnwenden();
		if (this.zustand === 'laeuft' || this.zustand === 'pausiert') await this.bedienungenAnpassen();
		this.notiere(
			`Einstellungen: ${e.bedienungen} Bedienungen, Last ${e.last}${e.pauseSek ? ` (Pause ${e.pauseSek} s)` : ''}, WLAN ${e.wlan} für ${Math.round(e.wlanAnteil * 100)} %, Stationen ${e.wlanStationen}`
		);
	}

	pausieren(an: boolean): void {
		if (this.zustand !== 'laeuft' && this.zustand !== 'pausiert') return;
		this.ctx.pausiert = an;
		this.zustand = an ? 'pausiert' : 'laeuft';
		this.notiere(an ? 'Pausiert: keine neuen Bestellungen' : 'Weiter');
	}

	/** Alle Geräte gleichzeitig weg, wie ein ausgefallener Access Point. */
	funklochFuerAlle(sek: number): void {
		for (const g of [...this.bedienungen, ...this.stationen]) g.funk.funklochJetzt(sek);
		this.notiere(`Funkloch für alle Geräte, ${sek} s`);
	}

	private async referenzMessen(): Promise<void> {
		while (this.ctx.aktiv) {
			const beginn = Date.now();
			try {
				const a = await this.referenz.anfrage('GET', '/health', { stoerungen: false });
				if (a.status === 200) this.ctx.messung.wert('Referenz: GET /health ohne Störung', Date.now() - beginn);
				else this.ctx.messung.fehler('Referenz: GET /health ohne Störung', `http_${a.status}`);
			} catch {
				this.ctx.messung.fehler('Referenz: GET /health ohne Störung', 'keine_antwort');
			}
			await schlafen(2000);
		}
	}

	private async echteGeraeteHolen(): Promise<void> {
		while (this.ctx.aktiv) {
			await schlafen(15_000);
			const a = await this.direkt('GET', '/messwerte/auswertung').catch(() => null);
			if (a?.status === 200) this.echteGeraete = a.daten;
		}
	}

	/** Für die Steuerseite und die Konsolenzeile. */
	stand() {
		const m = this.ctx.messung;
		const minute = 60_000;
		const geraete = [
			...this.bedienungen.map((b) => ({
				name: b.name,
				art: 'Bedienung',
				funk: b.funk.profilName,
				angemeldet: b.angemeldet,
				offline: b.funk.offline,
				sseHaengt: b.funk.sseHaengt,
				outbox: b.outboxLaenge,
				funkloecher: b.funk.funkloecher,
				letzterFehler: b.funk.letzterFehler
			})),
			...this.stationen.map((s) => ({
				name: s.name,
				art: 'Station',
				funk: s.funk.profilName,
				angemeldet: true,
				offline: s.funk.offline,
				sseHaengt: s.funk.sseHaengt,
				outbox: s.inArbeit,
				funkloecher: s.funk.funkloecher,
				letzterFehler: s.funk.letzterFehler
			}))
		];
		return {
			ziel: this.ziel.api,
			notiz: this.ziel.notiz,
			zustand: this.zustand,
			laufzeitSek: Math.round((Date.now() - this.beginn) / 1000),
			einstellungen: this.einstellungen,
			lastprofile: Object.keys(LASTPROFILE),
			funkprofile: Object.keys(FUNKPROFILE),
			kurz: {
				bestaetigtProMin: m.fenster('Outbox: angetippt → bestätigt', minute).anzahl,
				inOutboxen: this.bedienungen.reduce((s, b) => s + b.outboxLaenge, 0),
				offline: geraete.filter((g) => g.offline).length,
				bestellungP95: m.fenster('POST /orders', minute).p95,
				stationP95: Math.max(
					...Object.keys(FUNKPROFILE).map((f) => m.fenster(`Bestellung → Station (Bedienung ${f})`, minute).p95)
				),
				referenzP95: m.fenster('Referenz: GET /health ohne Störung', minute).p95
			},
			zaehler: m.zaehlerstand(),
			letzteMinute: m.fensterAlle(minute),
			gesamt: m.kennzahlen(),
			geraete,
			echteGeraete: this.echteGeraete,
			protokoll: this.protokoll.slice(-40),
			bericht: this.bericht
		};
	}

	konsolenzeile(): string {
		const k = this.stand().kurz;
		return `[${this.uhr()}] ${this.zustand}: ${k.bestaetigtProMin} Bestellungen/min, ${k.inOutboxen} in Outboxen, ${k.offline} offline, p95 Bestellung ${k.bestellungP95} ms, p95 bis Station ${k.stationP95} ms, Referenz ${k.referenzP95} ms`;
	}

	/** Neue Aktionen stoppen, Störungen abstellen, Outboxen leerlaufen lassen, abgleichen, Bericht. */
	async beenden(): Promise<string> {
		if (this.zustand === 'auslauf' || this.zustand === 'fertig') return this.bericht?.datei ?? '';
		this.zustand = 'auslauf';
		this.ctx.pausiert = true;
		this.notiere('Auslauf: keine neuen Aktionen, Störungen aus, Outboxen laufen leer');
		for (const g of [...this.bedienungen, ...this.stationen]) {
			g.funk.profilName = 'stabil';
			g.funk.beruhigen();
		}
		const frist = Date.now() + 120_000;
		while (Date.now() < frist && this.bedienungen.some((b) => b.outboxLaenge > 0)) await schlafen(1000);
		// Die Stationen zeigen die letzten Bestellungen erst nach ihrem
		// Änderungsfenster -- darauf warten, sonst zählte der Abgleich sie als
		// "nie angezeigt". Höchstens Fenster plus eine Minute.
		const stationen = new Set(this.stationen.map((s) => s.id));
		const offen = () =>
			[...this.ctx.zeilen.values()].filter((z) => z.ergebnis === 'gebucht' && z.stationId && stationen.has(z.stationId) && !z.anStation).length;
		const fenster = Math.max(0, ...this.stationen.map((s) => s.fensterSek));
		const stationsFrist = Date.now() + (fenster + 60) * 1000;
		while (Date.now() < stationsFrist && offen() > 0) await schlafen(1000);

		const abgleich = await this.abgleichen();
		this.ctx.aktiv = false;
		const datei = await this.berichtSchreiben(abgleich);
		this.zustand = 'fertig';
		return datei;
	}

	private async abgleichen() {
		const tische = new Set([...this.ctx.zeilen.values()].map((z) => z.tischId));
		const server = new Map<string, { qty: number; paidQty: number }>();
		for (const tischId of tische) {
			const a = await this.direkt<{ lines: { lineId: string; qty: number; paidQty: number }[] }[]>('GET', `/tables/${tischId}/orders`);
			if (a.status !== 200 || !Array.isArray(a.daten)) continue;
			for (const o of a.daten) for (const l of o.lines) server.set(l.lineId, { qty: l.qty, paidQty: l.paidQty ?? 0 });
		}
		const stationen = new Set(this.stationen.map((s) => s.id));
		const zeilen = [...this.ctx.zeilen.entries()];
		const bezahlt = (id: string) => this.ctx.bezahlt.get(id) ?? { sicher: 0, unsicher: 0 };
		return {
			verfolgtePositionen: zeilen.length,
			gebucht: zeilen.filter(([, z]) => z.ergebnis === 'gebucht').length,
			ausverkauft: zeilen.filter(([, z]) => z.ergebnis === 'ausverkauft').length,
			abgelehnt: zeilen.filter(([, z]) => z.ergebnis === 'abgelehnt').length,
			verloren: zeilen.filter(([id, z]) => z.ergebnis === 'gebucht' && !server.has(id)).length,
			nochInOutbox: zeilen.filter(([, z]) => !z.ergebnis).length,
			gebuchtOhneAntwort: zeilen.filter(([id, z]) => !z.ergebnis && server.has(id)).length,
			nieAnStation: zeilen.filter(([, z]) => z.ergebnis === 'gebucht' && z.stationId && stationen.has(z.stationId) && !z.anStation).length,
			zuVielBezahlt: zeilen.filter(([id]) => (server.get(id)?.paidQty ?? 0) > bezahlt(id).sicher + bezahlt(id).unsicher).length,
			bezahltAberNichtGebucht: zeilen.filter(([id]) => (server.get(id)?.paidQty ?? 0) < bezahlt(id).sicher).length
		};
	}

	private async berichtSchreiben(abgleich: Awaited<ReturnType<Lauf['abgleichen']>>): Promise<string> {
		const stand = this.stand();
		const zeit = new Date(this.beginn);
		const stempel = zeit.toISOString().slice(0, 19).replace(/[:T]/g, '-');
		await mkdir(ERGEBNISSE, { recursive: true });
		const datei = path.join(ERGEBNISSE, `lasttest-${stempel}`);

		const ms = (n: number) => `${n.toLocaleString('de-DE')} ms`;
		const zeilen: string[] = [];
		zeilen.push(`# Lasttest ${zeit.toLocaleString('de-DE')}`, '');
		zeilen.push(`- **Ziel:** ${this.ziel.api}`);
		zeilen.push(`- **Dauer:** ${Math.round(stand.laufzeitSek / 60)} min`);
		if (this.ziel.notiz) zeilen.push(`- **Notiz:** ${this.ziel.notiz}`);
		zeilen.push('- **Hardware, Netz, Softwarestand:** _von Hand ergänzen_', '');

		zeilen.push('## Verlauf', '');
		for (const p of this.protokoll) zeilen.push(`- ${new Date(p.am).toLocaleTimeString('de-DE')} ${p.text}`);
		zeilen.push('');

		const pruefung: [string, number, boolean][] = [
			['Verloren (bestätigt gebucht, beim Server nicht da)', abgleich.verloren, abgleich.verloren === 0],
			['Am Ende noch in einer Outbox', abgleich.nochInOutbox, abgleich.nochInOutbox === 0],
			['Gebucht, obwohl die Antwort nie ankam', abgleich.gebuchtOhneAntwort, true],
			['Gebucht, aber nie an der Station angezeigt', abgleich.nieAnStation, abgleich.nieAnStation === 0],
			['Mehr bezahlt als kassiert (Doppelbuchung)', abgleich.zuVielBezahlt, abgleich.zuVielBezahlt === 0],
			['Kassieren bestätigt, beim Server nicht bezahlt', abgleich.bezahltAberNichtGebucht, abgleich.bezahltAberNichtGebucht === 0]
		];
		zeilen.push('## Abgleich mit dem Server', '');
		zeilen.push(
			`${abgleich.verfolgtePositionen} Positionen verfolgt: ${abgleich.gebucht} gebucht, ${abgleich.ausverkauft} ausverkauft, ${abgleich.abgelehnt} abgelehnt.`,
			''
		);
		zeilen.push('| Prüfung | Anzahl | |', '| --- | ---: | --- |');
		for (const [text, n, ok] of pruefung) zeilen.push(`| ${text} | ${n} | ${ok ? 'ok' : '**prüfen**'} |`);
		zeilen.push('');

		zeilen.push('## Zähler', '', '| Was | Anzahl |', '| --- | ---: |');
		for (const [name, n] of Object.entries(stand.zaehler)) zeilen.push(`| ${name} | ${n} |`);
		zeilen.push('');

		zeilen.push('## Antwortzeiten der virtuellen Geräte', '');
		zeilen.push('Gemessen auf dem Gerät, mit der simulierten WLAN-Störung. „Bestellung → Station" reicht vom Antippen bis zur Anzeige an der Station, ohne das gewollte Änderungsfenster der Station, getrennt nach dem WLAN der Bedienung.', '');
		zeilen.push('| Messgröße | Anzahl | Fehler | p50 | p95 | p99 | max | Ø KB |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
		for (const k of stand.gesamt) {
			const arten = Object.entries(k.fehlerArten)
				.map(([a, n]) => `${a} ${n}`)
				.join(', ');
			zeilen.push(
				`| ${k.name} | ${k.anzahl} | ${k.fehler}${arten ? ` (${arten})` : ''} | ${ms(k.p50)} | ${ms(k.p95)} | ${ms(k.p99)} | ${ms(k.max)} | ${k.kb ?? ''} |`
			);
		}
		zeilen.push('');

		const echte = this.echteGeraete as { geraete?: { name: string | null; deviceId: string; rolle: string | null; anzahl: number; fehler: number; p50: number; p95: number; p99: number; max: number }[] } | null;
		zeilen.push('## Echte Geräte im Messmodus', '');
		if (echte?.geraete?.length) {
			zeilen.push('| Gerät | Ansicht | Anfragen | Fehler | p50 | p95 | p99 | max |', '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
			for (const g of echte.geraete)
				zeilen.push(`| ${g.name ?? g.deviceId} | ${g.rolle ?? ''} | ${g.anzahl} | ${g.fehler} | ${ms(g.p50)} | ${ms(g.p95)} | ${ms(g.p99)} | ${ms(g.max)} |`);
		} else {
			zeilen.push('Keine. Auf echten Geräten die App einmal mit `?messen=1` öffnen, dann melden sie hierher.');
		}
		zeilen.push('');

		await writeFile(`${datei}.md`, zeilen.join('\n'), 'utf8');
		await writeFile(`${datei}.json`, JSON.stringify({ stand, abgleich }, null, 2), 'utf8');
		this.bericht = {
			datei: `${datei}.md`,
			zusammenfassung: pruefung.map(([text, n, ok]) => `${ok ? 'ok' : 'PRÜFEN'}  ${text}: ${n}`)
		};
		this.notiere(`Bericht: ${datei}.md`);
		for (const z of this.bericht.zusammenfassung) console.log(`  ${z}`);
		return `${datei}.md`;
	}
}
