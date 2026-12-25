/**
 * Ein Lasttest-Lauf: legt die virtuellen Geräte an, nimmt Änderungen von der
 * Steuerseite entgegen, lässt am Ende alles auslaufen, gleicht mit dem Server
 * ab und schreibt den Bericht.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { AgentDrucker, NetzDrucker, type VirtuellerDrucker } from './drucker.js';
import { echteDruckerAbklemmen, echteDruckerUebrig, zuordnungWiederherstellen, type AlteZuordnung } from './druckerSchutz.js';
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
	/** Virtuelle Drucker an den Stationen mit Bon-Modus; `gemischt` wechselt Netzwerk und Agent ab. */
	drucker: 'gemischt' | 'netz' | 'agent' | 'aus';
	/** Adresse dieses Rechners, wie der Server sie für die Netzwerkdrucker erreicht. */
	druckerHost: string | null;
	/**
	 * `false`: Stationen im Modus Arbeitsbon haken am Display nichts ab -- sie
	 * arbeiten nur mit dem Bon (Migration 0055, Vorher/Nachher-Übung in
	 * docs/plan-2026-12-arbeitsbon-schliesst-ab.md).
	 */
	abhakenArbeitsbon?: boolean;
	/** Schalter „Messung im Betrieb" für diesen Lauf; `null` = lassen, wie er steht. */
	telemetrie?: boolean | null;
	/** So viel schneller als im Betrieb melden die Geräte (telemetrie.ts). */
	telemetrieTakt?: number;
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
	/** Auch abgezogene -- ein Kassiervorgang kann sie überdauern. */
	private alleBedienungen: Bedienung[] = [];
	private stationen: Station[] = [];
	private drucker: VirtuellerDrucker[] = [];
	/** Zum Aufräumen: angelegte Drucker, gekoppelte Agenten. */
	private angelegt = { instanzen: [] as string[], agenten: [] as string[] };
	/** Echte Druckerzuordnung vor dem Lauf (druckerSchutz.ts) -- am Ende wieder hergestellt. */
	private alteZuordnung: AlteZuordnung = { stationen: new Map(), kasse: undefined };
	private personen = new Map<string, string>();
	private adminToken = '';
	/** Stand des Schalters vor dem Lauf, falls er umgestellt wurde. */
	private telemetrieVorher: boolean | null = null;
	private referenz: Funk;
	private kopf: Record<string, string> = {};
	echteGeraete: unknown = null;
	protokoll: { am: number; text: string }[] = [];
	/** Je Minute ein Schnappschuss -- bei wechselnder Last sieht man so, wann es kippt. */
	minuten: { minute: number; einstellungen: string; kurz: ReturnType<Lauf['stand']>['kurz'] }[] = [];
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
			aktiv: true,
			telemetrie: null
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
			this.direkt<{
				stations: { id: string; name: string; releaseDelaySeconds?: number; bonMode?: 'kein' | 'fertigstellung' | 'eingang'; printInstanceId?: string | null }[];
			}>('GET', '/stations')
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

		await this.telemetrieEinrichten();

		for (const s of stationsliste) {
			const station = new Station(
				s.id,
				s.name,
				new Funk(this.einstellungen.wlanStationen, this.ziel.api),
				this.adminToken,
				this.ctx,
				s.releaseDelaySeconds ?? 0,
				s.bonMode ?? 'kein',
				s.bonMode !== 'eingang' || this.ziel.abhakenArbeitsbon !== false
			);
			this.stationen.push(station);
		}
		// Echte Drucker heraushalten, in JEDER Druckerart -- auch bei "aus"
		// (Befund 2026-12-19, siehe druckerSchutz.ts). Erst abklemmen, dann
		// virtuelle anlegen, dann prüfen; bleibt ein echter übrig, endet der
		// Lauf hier, bevor eine einzige Bestellung entsteht.
		const api = <T,>(methode: string, pfad: string, body?: unknown) => this.direkt<T>(methode, pfad, body);
		try {
			await echteDruckerAbklemmen(api, this.alteZuordnung, (text) => this.notiere(text));
			if (this.ziel.drucker !== 'aus') await this.druckerEinrichten(stationsliste);
			const uebrig = await echteDruckerUebrig(api, new Set(this.angelegt.instanzen));
			if (uebrig.length > 0) throw new Error(`Echte Drucker noch zugeordnet: ${uebrig.join(', ')} -- Lauf abgebrochen, bevor gedruckt wird.`);
		} catch (err) {
			await this.aufraeumen().catch(() => {});
			throw err;
		}
		for (const station of this.stationen) void station.starten();
		await this.bedienungenAnpassen();
		this.zustand = 'laeuft';

		void this.referenzMessen();
		void this.echteGeraeteHolen();
		void this.minutenMitschreiben();
	}

	/** Schalter „Messung im Betrieb" stellen; ist er an, melden die virtuellen Geräte wie die App. */
	private async telemetrieEinrichten(): Promise<void> {
		type Event = { telemetrieEnabled?: boolean; telemetrieLauf?: string | null };
		const lesen = async () => (await this.direkt<Event>('GET', '/event')).daten;
		let event = await lesen();
		const soll = this.ziel.telemetrie;
		if (typeof soll === 'boolean' && soll !== event.telemetrieEnabled) {
			await this.pruefen(this.direkt('PATCH', '/event', { ...event, telemetrieEnabled: soll }), 'Messung im Betrieb');
			this.telemetrieVorher = event.telemetrieEnabled ?? false;
			event = await lesen();
		}
		const takt = this.ziel.telemetrieTakt ?? 1;
		if (event.telemetrieLauf) this.ctx.telemetrie = { lauf: event.telemetrieLauf, takt };
		this.notiere(`Messung im Betrieb: ${this.ctx.telemetrie ? `an${takt === 1 ? '' : `, ${takt}-fach so oft`}` : 'aus'}`);
	}

	/**
	 * Je Station mit Bon-Modus ein virtueller Drucker. Die bisherige Zuordnung
	 * merkt sich der Lauf und stellt sie am Ende wieder her (`aufraeumen`).
	 */
	private async druckerEinrichten(liste: { id: string; name: string; bonMode?: string; printInstanceId?: string | null }[]): Promise<void> {
		const lokal = ['localhost', '127.0.0.1', '::1'].includes(new URL(this.ziel.api).hostname);
		const host =
			this.ziel.druckerHost ??
			(lokal
				? '127.0.0.1'
				: Object.values(networkInterfaces())
						.flat()
						.find((s) => s && s.family === 'IPv4' && !s.internal)?.address);
		if (!host) throw new Error('Keine eigene Adresse für die Netzwerkdrucker gefunden -- --drucker-host angeben.');

		const mitBon = liste.filter((s) => s.bonMode && s.bonMode !== 'kein');
		for (const [i, s] of mitBon.entries()) {
			const station = this.stationen.find((st) => st.id === s.id)!;
			const art = this.ziel.drucker === 'gemischt' ? (i % 2 === 0 ? 'netz' : 'agent') : this.ziel.drucker;
			const name = `Lasttest ${s.name}`;
			const instanz = await this.direkt<{ id: string }>('POST', '/print-instances', { name });
			if (instanz.status !== 201) throw new Error(`Drucker für ${s.name} nicht angelegt (${instanz.status}).`);
			const id = instanz.daten.id;
			this.angelegt.instanzen.push(id);

			let drucker: VirtuellerDrucker;
			if (art === 'netz') {
				const netz = new NetzDrucker(name, 'netz', id, this.ctx.messung);
				const port = await netz.starten(lokal ? '127.0.0.1' : '0.0.0.0');
				await this.pruefen(this.direkt('PATCH', `/print-instances/${id}`, { transport: 'network', host, port }), `Drucker ${name}`);
				drucker = netz;
			} else {
				await this.pruefen(this.direkt('PATCH', `/print-instances/${id}`, { transport: 'agent', host: null, port: null }), `Drucker ${name}`);
				const code = await this.direkt<{ code: string }>('POST', '/print-agents/pairing-code');
				const paar = await this.direkt<{ agentId: string; token: string }>('POST', '/print-agents/pair', { code: code.daten.code, name });
				if (paar.status !== 201) throw new Error(`Agent für ${s.name} nicht gekoppelt (${paar.status}).`);
				this.angelegt.agenten.push(paar.daten.agentId);
				const agent = new AgentDrucker(name, id, this.ctx.messung, new Funk(this.einstellungen.wlanStationen, this.ziel.api), paar.daten.token);
				void agent.starten();
				drucker = agent;
			}
			// Den Stand VOR dem Lauf merken, nicht den nach dem Abklemmen.
			if (!this.alteZuordnung.stationen.has(s.id)) this.alteZuordnung.stationen.set(s.id, s.printInstanceId ?? null);
			await this.pruefen(this.direkt('PATCH', `/stations/${s.id}/print-instance`, { printInstanceId: id }), `Zuordnung ${s.name}`);
			station.drucker = drucker;
			this.drucker.push(drucker);
		}
		if (this.drucker.length > 0) {
			this.notiere(`Drucker: ${this.drucker.map((d) => `${d.name} (${d.art === 'netz' ? 'Netzwerk' : 'Agent'})`).join(', ')}`);
		}
	}

	private async pruefen(antwort: Promise<{ status: number }>, was: string): Promise<void> {
		const a = await antwort;
		if (a.status >= 300) throw new Error(`${was}: Server antwortet ${a.status}.`);
	}

	/** Drucker und Agenten wieder entfernen, frühere Zuordnung der Stationen herstellen. */
	private async aufraeumen(): Promise<void> {
		for (const d of this.drucker) await d.stoppen();
		if (this.telemetrieVorher !== null) {
			const event = await this.direkt<object>('GET', '/event').catch(() => null);
			if (event?.status === 200) await this.direkt('PATCH', '/event', { ...event.daten, telemetrieEnabled: this.telemetrieVorher }).catch(() => {});
		}
		const gescheitert = await zuordnungWiederherstellen((m, p, b) => this.direkt(m, p, b), this.alteZuordnung);
		if (gescheitert.length > 0) this.notiere(`Druckerzuordnung NICHT zurückgestellt: ${gescheitert.join(', ')} -- bitte in der Verwaltung prüfen.`);
		else if (this.alteZuordnung.stationen.size > 0 || this.alteZuordnung.kasse !== undefined) this.notiere('Druckerzuordnung zurückgestellt.');
		this.alteZuordnung = { stationen: new Map(), kasse: undefined };
		for (const id of this.angelegt.agenten) await this.direkt('DELETE', `/print-agents/${id}`).catch(() => {});
		for (const id of this.angelegt.instanzen) await this.direkt('DELETE', `/print-instances/${id}`).catch(() => {});
	}

	/** Alle Drucker gleichzeitig aus, wie ein Stromausfall an der Ausgabe. */
	druckerAus(sek: number): void {
		for (const d of this.drucker) d.ausschalten(sek);
		this.notiere(`Alle Drucker ${sek} s aus`);
	}

	private async person(nr: number): Promise<{ id: string; name: string }> {
		const name = `Lasttest ${String(nr).padStart(2, '0')}`;
		let id = this.personen.get(name);
		// Unter Last kann der Server kurz mit 500 antworten -- ein paar Mal versuchen.
		for (let versuch = 1; !id; versuch++) {
			const neu = await this.direkt<{ id: string }>('POST', '/staff', { name, role: 'kellner', allowedViews: ['bedienung'] }).catch(() => null);
			if (neu?.status === 201) {
				id = neu.daten.id;
				this.personen.set(name, id);
			} else if (versuch >= 5) {
				throw new Error(`Konnte ${name} nicht anlegen (${neu?.status ?? 'keine Antwort'}).`);
			} else {
				await schlafen(3000);
			}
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
			this.alleBedienungen.push(b);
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

	private async minutenMitschreiben(): Promise<void> {
		while (this.ctx.aktiv) {
			await schlafen(60_000);
			if (!this.ctx.aktiv) return;
			const e = this.einstellungen;
			this.minuten.push({
				minute: Math.round((Date.now() - this.beginn) / 60_000),
				einstellungen: `${this.zustand === 'pausiert' ? 'Pause, ' : ''}${e.bedienungen} × ${e.last}${e.pauseSek ? ` (${e.pauseSek} s)` : ''}, WLAN ${e.wlan} ${Math.round(e.wlanAnteil * 100)} %`,
				kurz: this.stand().kurz
			});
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
			})),
			...this.drucker.map((d) => ({
				name: d.name,
				art: d.art === 'netz' ? 'Drucker (Netzwerk)' : 'Drucker (Agent)',
				funk: '–',
				angemeldet: true,
				offline: d.aus,
				sseHaengt: false,
				outbox: d.ausstehend,
				funkloecher: d.ausgeschaltet,
				letzterFehler: d.letzterFehler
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
				referenzP95: m.fenster('Referenz: GET /health ohne Störung', minute).p95,
				bonP95: m.fenster('Fertigmeldung → Bon am Drucker', minute).p95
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
		while (Date.now() < frist && this.alleBedienungen.some((b) => b.outboxLaenge > 0 || b.kassiertGerade)) await schlafen(1000);
		// Die Stationen zeigen die letzten Bestellungen erst nach ihrem
		// Änderungsfenster -- darauf warten, sonst zählte der Abgleich sie als
		// "nie angezeigt". Höchstens Fenster plus eine Minute.
		const stationen = new Set(this.stationen.map((s) => s.id));
		const offen = () =>
			[...this.ctx.zeilen.values()].filter((z) => z.ergebnis === 'gebucht' && z.stationId && stationen.has(z.stationId) && !z.anStation).length;
		const fenster = Math.max(0, ...this.stationen.map((s) => s.fensterSek));
		const stationsFrist = Date.now() + (fenster + 60) * 1000;
		while (Date.now() < stationsFrist && offen() > 0) await schlafen(1000);

		// Drucker: Der Server versucht einen ausgeschalteten Drucker mit wachsender
		// Pause erneut (bis 60 s) -- so lange warten, bis nichts mehr ansteht.
		for (const d of this.drucker) d.ausschalten(0);
		const druckFrist = Date.now() + 120_000;
		while (Date.now() < druckFrist && (await this.wartendeBons()) > 0) await schlafen(2000);

		const abgleich = await this.abgleichen();
		this.ctx.aktiv = false;
		// Ist der Server am Ende tot, kann nicht aufgeräumt werden -- der Bericht
		// ist dann umso wichtiger und muss trotzdem entstehen.
		await this.aufraeumen().catch((err: Error) => this.notiere(`Aufräumen nicht möglich: ${err.message}`));
		const datei = await this.berichtSchreiben(abgleich);
		this.zustand = 'fertig';
		return datei;
	}

	private async druckerStand(): Promise<Map<string, { pendingJobs: number; expiredJobs: number }>> {
		const a = await this.direkt<{ printInstances: { id: string; pendingJobs: number; expiredJobs: number }[] }>('GET', '/print-instances').catch(() => null);
		return new Map((a?.daten?.printInstances ?? []).map((p) => [p.id, p]));
	}

	private async wartendeBons(): Promise<number> {
		if (this.drucker.length === 0) return 0;
		const stand = await this.druckerStand();
		return this.drucker.reduce((s, d) => s + (stand.get(d.instanzId)?.pendingJobs ?? 0), 0);
	}

	private async abgleichen() {
		const tische = new Set([...this.ctx.zeilen.values()].map((z) => z.tischId));
		const server = new Map<string, { qty: number; paidQty: number }>();
		let nichtGelesen = 0;
		for (const tischId of tische) {
			const a = await this.direkt<{ lines: { lineId: string; qty: number; paidQty: number }[] }[]>('GET', `/tables/${tischId}/orders`).catch(() => null);
			if (!a || a.status !== 200 || !Array.isArray(a.daten)) {
				nichtGelesen++;
				continue;
			}
			for (const o of a.daten) for (const l of o.lines) server.set(l.lineId, { qty: l.qty, paidQty: l.paidQty ?? 0 });
		}
		const stationen = new Set(this.stationen.map((s) => s.id));
		const zeilen = [...this.ctx.zeilen.entries()];
		const bezahlt = (id: string) => this.ctx.bezahlt.get(id) ?? { sicher: 0, unsicher: 0 };
		const druckerStand = await this.druckerStand();
		const drucker = this.drucker.map((d) => {
			const s = druckerStand.get(d.instanzId);
			return {
				name: d.name,
				art: d.art,
				erwartet: d.erwartet,
				erhalten: d.erhalten,
				doppelt: d.doppelt,
				wartend: s?.pendingJobs ?? 0,
				verfallen: s?.expiredJobs ?? 0
			};
		});
		return {
			drucker,
			bonsVerloren: drucker.reduce((n, d) => n + Math.max(0, d.erwartet - d.erhalten - d.wartend - d.verfallen), 0),
			bonsZuViel: drucker.reduce((n, d) => n + Math.max(0, d.erhalten - d.erwartet) + d.doppelt, 0),
			bonsWartend: drucker.reduce((n, d) => n + d.wartend, 0),
			bonsVerfallen: drucker.reduce((n, d) => n + d.verfallen, 0),
			/** Tische, die der Abgleich nicht lesen konnte -- dann sind "verloren" und die Bezahlprüfungen nicht aussagekräftig. */
			tischeNichtGelesen: nichtGelesen,
			verfolgtePositionen: zeilen.length,
			gebucht: zeilen.filter(([, z]) => z.ergebnis === 'gebucht').length,
			ausverkauft: zeilen.filter(([, z]) => z.ergebnis === 'ausverkauft').length,
			abgelehnt: zeilen.filter(([, z]) => z.ergebnis === 'abgelehnt').length,
			verloren: zeilen.filter(([id, z]) => z.ergebnis === 'gebucht' && !server.has(id)).length,
			nochInOutbox: zeilen.filter(([, z]) => !z.ergebnis).length,
			gebuchtOhneAntwort: zeilen.filter(([id, z]) => !z.ergebnis && server.has(id)).length,
			nieAnStation: zeilen.filter(([, z]) => z.ergebnis === 'gebucht' && z.stationId && stationen.has(z.stationId) && !z.anStation).length,
			zuVielBezahlt: zeilen.filter(([id]) => (server.get(id)?.paidQty ?? 0) > bezahlt(id).sicher + bezahlt(id).unsicher).length,
			bezahltAberNichtGebucht: zeilen.filter(([id]) => (server.get(id)?.paidQty ?? 0) < bezahlt(id).sicher).length,
			/** Zum Nachgehen: jede Position, bei der Bezahlung und Server nicht zusammenpassen. */
			bezahlAbweichungen: zeilen
				.filter(([id]) => {
					const s = server.get(id)?.paidQty ?? 0;
					return s < bezahlt(id).sicher || s > bezahlt(id).sicher + bezahlt(id).unsicher;
				})
				.slice(0, 50)
				.map(([id, z]) => ({ lineId: id, tischId: z.tischId, ...bezahlt(id), server: server.get(id) ?? null }))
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
			['Tische, die der Abgleich nicht lesen konnte (Server am Ende nicht erreichbar?)', abgleich.tischeNichtGelesen, abgleich.tischeNichtGelesen === 0],
			['Verloren (bestätigt gebucht, beim Server nicht da)', abgleich.verloren, abgleich.verloren === 0],
			['Am Ende noch in einer Outbox', abgleich.nochInOutbox, abgleich.nochInOutbox === 0],
			['Gebucht, obwohl die Antwort nie ankam', abgleich.gebuchtOhneAntwort, true],
			['Gebucht, aber nie an der Station angezeigt', abgleich.nieAnStation, abgleich.nieAnStation === 0],
			['Mehr bezahlt als kassiert (Doppelbuchung)', abgleich.zuVielBezahlt, abgleich.zuVielBezahlt === 0],
			['Kassieren bestätigt, beim Server nicht bezahlt', abgleich.bezahltAberNichtGebucht, abgleich.bezahltAberNichtGebucht === 0],
			...(this.drucker.length > 0
				? ([
						['Bon verloren (abgeschlossen, nie gedruckt, nicht mehr in der Warteschlange)', abgleich.bonsVerloren, abgleich.bonsVerloren === 0],
						['Bon zu viel oder doppelt gedruckt', abgleich.bonsZuViel, abgleich.bonsZuViel === 0],
						['Bon am Ende noch in der Warteschlange', abgleich.bonsWartend, abgleich.bonsWartend === 0],
						['Bon verfallen (älter als 30 min, nicht mehr gedruckt)', abgleich.bonsVerfallen, abgleich.bonsVerfallen === 0]
					] as [string, number, boolean][])
				: [])
		];
		zeilen.push('## Abgleich mit dem Server', '');
		zeilen.push(
			`${abgleich.verfolgtePositionen} Positionen verfolgt: ${abgleich.gebucht} gebucht, ${abgleich.ausverkauft} ausverkauft, ${abgleich.abgelehnt} abgelehnt.`,
			''
		);
		zeilen.push('| Prüfung | Anzahl | |', '| --- | ---: | --- |');
		for (const [text, n, ok] of pruefung) zeilen.push(`| ${text} | ${n} | ${ok ? 'ok' : '**prüfen**'} |`);
		zeilen.push('');
		if (abgleich.drucker.length > 0) {
			zeilen.push('| Drucker | Weg | erwartet | gedruckt | doppelt | wartend | verfallen |', '| --- | --- | ---: | ---: | ---: | ---: | ---: |');
			for (const d of abgleich.drucker) {
				zeilen.push(`| ${d.name} | ${d.art === 'netz' ? 'Netzwerk' : 'Agent'} | ${d.erwartet} | ${d.erhalten} | ${d.doppelt} | ${d.wartend} | ${d.verfallen} |`);
			}
			zeilen.push('');
		}

		if (this.minuten.length > 0) {
			zeilen.push('## Verlauf je Minute', '');
			zeilen.push('Werte der jeweils letzten Minute.', '');
			zeilen.push('| Min | Einstellung | bestätigt/min | in Outboxen | offline | p95 Bestellung | p95 bis Station | p95 bis Bon | p95 Referenz |');
			zeilen.push('| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
			for (const m of this.minuten) {
				const k = m.kurz;
				zeilen.push(`| ${m.minute} | ${m.einstellungen} | ${k.bestaetigtProMin} | ${k.inOutboxen} | ${k.offline} | ${ms(k.bestellungP95)} | ${ms(k.stationP95)} | ${ms(k.bonP95)} | ${ms(k.referenzP95)} |`);
			}
			zeilen.push('');
		}

		zeilen.push('## Zähler', '', '| Was | Anzahl |', '| --- | ---: |');
		for (const [name, n] of Object.entries(stand.zaehler)) zeilen.push(`| ${name} | ${Math.round(n)} |`);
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
		await writeFile(`${datei}.json`, JSON.stringify({ stand, abgleich, minuten: this.minuten }, null, 2), 'utf8');
		this.bericht = {
			datei: `${datei}.md`,
			zusammenfassung: pruefung.map(([text, n, ok]) => `${ok ? 'ok' : 'PRÜFEN'}  ${text}: ${n}`)
		};
		this.notiere(`Bericht: ${datei}.md`);
		for (const z of this.bericht.zusammenfassung) console.log(`  ${z}`);
		return `${datei}.md`;
	}
}
