/**
 * Die virtuellen Geräte: Bedienungen und Stationsbildschirme. Sie verhalten
 * sich wie die App, nicht wie ein reiner Lastgenerator -- denn die Last im
 * Zelt kommt weniger von den Bestellungen selbst als von dem, was jede
 * Bestellung auslöst: Der Server meldet `orders` und `menu` an ALLE Geräte,
 * und jedes lädt daraufhin seine Ansicht neu (Ebene 4). Bei 30 Bedienungen
 * sind das pro Bestellung rund 60 Abrufe plus einer je Station.
 *
 * Nachgebildet aus der App:
 * - Bedienung: Tischübersicht bei `orders` und alle 25 s
 *   (`(bedienung)/tables/+page.svelte`), Speisekarte bei `menu`
 *   (`catalog.svelte.ts`), Bestellungen über eine Outbox mit 20 s Timeout und
 *   Wiederholung (`lib/api.ts`, `lib/outbox/`), Kassieren mit Zahlungs-ID.
 * - Station: offene Positionen bei `orders` und alle 25 s
 *   (`(station)/station/[id]/+page.svelte`), abschließen per Batch: mit
 *   Bon-Modus über `print-batch` ("Bon abschließen", erzeugt den Laufzettel),
 *   ohne über `status-batch`.
 */

import { randomUUID } from 'node:crypto';
import { Funk, Netzfehler, schlafen, zufall, type Antwort, type FunkprofilName } from './funk.js';
import type { VirtuellerDrucker } from './drucker.js';
import type { Messung } from './messung.js';
import { telemetrieFuer, type TelemetrieVorgabe } from './telemetrie.js';

export interface Lastprofil {
	/** Mittlere Pause einer Bedienung zwischen zwei Aktionen. */
	pauseSek: number;
	/** Anteil der Aktionen, die Kassieren sind (sofern es etwas zu kassieren gibt). */
	anteilKassieren: number;
	/** So lange braucht eine Station, bis sie eine Position fertig meldet. */
	zubereitungSek: [number, number];
}

export const LASTPROFILE = {
	normal: { pauseSek: 60, anteilKassieren: 0.25, zubereitungSek: [30, 180] },
	spitze: { pauseSek: 12, anteilKassieren: 0.25, zubereitungSek: [20, 120] },
	ueberlast: { pauseSek: 4, anteilKassieren: 0.25, zubereitungSek: [10, 60] }
} satisfies Record<string, Lastprofil>;

export type LastprofilName = keyof typeof LASTPROFILE;

export interface Produkt {
	id: string;
	name: string;
	price: number;
	available: boolean;
	stationId: string | null;
	choices?: unknown[];
}

/** Eine Position, wie der Lastgenerator sie verfolgt. */
export interface Zeile {
	tischId: string;
	produktId: string;
	stationId: string | null;
	qty: number;
	erstellt: number;
	funk: FunkprofilName;
	bestaetigt?: number;
	/** `gebucht`, `ausverkauft` oder `abgelehnt`; leer, solange sie in der Outbox steckt. */
	ergebnis?: string;
	anStation?: number;
}

export interface Kontext {
	messung: Messung;
	last: Lastprofil;
	produkte: Produkt[];
	tische: string[];
	zeilen: Map<string, Zeile>;
	/** Je Position: sicher bezahlt, und bezahlt ohne bestätigte Antwort. */
	bezahlt: Map<string, { sicher: number; unsicher: number }>;
	/** Pausiert: keine neuen Aktionen, aber Outbox, Live-Kanal und Polling laufen weiter. */
	pausiert: boolean;
	/** Geräte überhaupt noch am Leben (Live-Kanal, Polling, Outbox)? */
	aktiv: boolean;
	/** Messung im Betrieb eingeschaltet? Dann melden die Geräte wie die App. */
	telemetrie: TelemetrieVorgabe | null;
}

/** Eine Anfrage, deren Dauer und Ausgang in die Messung geht. */
async function rufe<T>(
	ctx: Kontext,
	funk: Funk,
	token: string | null,
	name: string,
	methode: string,
	pfad: string,
	optionen: { body?: unknown; timeoutMs?: number } = {}
): Promise<Antwort<T>> {
	const beginn = Date.now();
	const [, muster] = name.split(' ');
	funk.telemetrie?.anfrageBeginnt();
	try {
		const antwort = await funk.anfrage<T>(methode, pfad, { ...optionen, token });
		funk.telemetrie?.anfrageFertig(methode, muster, antwort.status, Date.now() - beginn);
		if (antwort.status >= 500) {
			ctx.messung.fehler(name, `http_${antwort.status}`);
			funk.letzterFehler = { text: `${name}: HTTP ${antwort.status}`, am: Date.now() };
		}
		else ctx.messung.wert(name, Date.now() - beginn, antwort.bytes);
		if (antwort.status >= 400) ctx.messung.zaehle(`${name} → ${antwort.status}`);
		return antwort;
	} catch (err) {
		const art = err instanceof Netzfehler ? err.art : 'unbekannt';
		funk.telemetrie?.anfrageFertig(methode, muster, 0, Date.now() - beginn, art === 'timeout' || art === 'antwort_verloren');
		ctx.messung.fehler(name, art);
		funk.letzterFehler = { text: `${name}: ${art}`, am: Date.now() };
		throw err;
	}
}

/** Ruft `schritt` in festem Abstand auf, solange das Gerät lebt. Fehler sind dabei normal. */
async function wiederholen(lebt: () => boolean, abstandMs: number, schritt: () => unknown): Promise<void> {
	while (lebt()) {
		await schlafen(abstandMs);
		if (!lebt()) return;
		try {
			await schritt();
		} catch {
			// Netzfehler sind schon gezählt; das Gerät macht einfach weiter.
		}
	}
}

function auswahl<T>(liste: T[]): T {
	return liste[Math.floor(Math.random() * liste.length)];
}

/** Exponentiell verteilte Pause: meistens kurz, manchmal lang, wie echte Menschen. */
function denkpause(mittelSek: number): number {
	const sek = -Math.log(1 - Math.random()) * mittelSek;
	return Math.min(Math.max(sek, 1), mittelSek * 5) * 1000;
}

interface Bestellung {
	id: string;
	tischId: string;
	zeilen: { id: string; productId: string; name: string; price: number; qty: number }[];
	erstellt: number;
	versuche: number;
	naechsterVersuch: number;
}

export class Bedienung {
	private token: string | null = null;
	private outbox: Bestellung[] = [];
	private offeneTische = new Set<string>();
	private readonly revier: string[];
	/** Von der Steuerseite abgezogen: nichts Neues mehr, die Outbox läuft noch leer. */
	private abgezogen = false;
	angemeldet = false;

	constructor(
		readonly nr: number,
		private readonly person: { id: string; name: string },
		readonly funk: Funk,
		private readonly ctx: Kontext
	) {
		// Ein paar Tische je Bedienung, mit Überschneidungen -- im Zelt hilft
		// man sich aus, und genau dann kassieren zwei am selben Tisch.
		const t = ctx.tische;
		this.revier = [...new Set([0, 1, 2, 3].map((k) => t[(nr * 3 + k * 7) % t.length]))];
	}

	get outboxLaenge(): number {
		return this.outbox.length;
	}

	/** Ein Kassiervorgang samt Wiederholungen läuft gerade -- der Abgleich wartet darauf. */
	kassiertGerade = false;

	get name(): string {
		return this.person.name;
	}

	/** Lebt, bis sie abgezogen ist UND ihre Outbox leer hat -- Bestellungen gehen nicht verloren. */
	lebt = (): boolean => this.ctx.aktiv && !(this.abgezogen && this.outbox.length === 0);

	abziehen(): void {
		this.abgezogen = true;
	}

	private rufe<T>(name: string, methode: string, pfad: string, optionen?: { body?: unknown; timeoutMs?: number }) {
		return rufe<T>(this.ctx, this.funk, this.token, name, methode, pfad, optionen);
	}

	async starten(verzoegerungMs: number): Promise<void> {
		await schlafen(verzoegerungMs);
		if (this.ctx.telemetrie) {
			this.funk.telemetrie = telemetrieFuer(
				{ deviceId: `lasttest-${this.nr}`, name: this.person.name, rolle: 'bedienung', ausgangLeer: () => this.outbox.length === 0 },
				this.funk,
				this.ctx.messung,
				this.ctx.telemetrie
			);
		}
		await this.anmelden();
		const kanal = new URLSearchParams({ deviceId: `lasttest-${this.nr}`, role: 'bedienung', name: this.person.name });
		void this.funk.liveKanal(`/events?${kanal}`, (typ) => this.ereignis(typ), this.lebt);
		void wiederholen(this.lebt, 1000, () => this.funk.ticken());
		void wiederholen(this.lebt, 25_000, () => this.uebersicht());
		void this.outboxAbarbeiten();
		await this.handeln();
	}

	private async anmelden(): Promise<void> {
		while (this.lebt()) {
			try {
				const a = await this.rufe<{ token: string }>('POST /login', 'POST', '/login', { body: { staffId: this.person.id } });
				if (a.status === 200) {
					this.token = a.daten.token;
					this.angemeldet = true;
					return;
				}
			} catch {
				// WLAN-Störung beim Anmelden: gleich noch mal.
			}
			await schlafen(2000);
		}
	}

	private ereignis(typ: string): void {
		if (typ === 'orders') void this.uebersicht().catch(() => {});
		if (typ === 'menu') void this.speisekarte().catch(() => {});
	}

	private async uebersicht(): Promise<void> {
		await this.rufe('GET /tables/overview', 'GET', '/tables/overview');
	}

	private async speisekarte(): Promise<void> {
		const a = await this.rufe<{ products: Produkt[] }>('GET /menu', 'GET', '/menu');
		if (a.status === 200 && a.daten?.products) this.ctx.produkte = a.daten.products;
	}

	private async handeln(): Promise<void> {
		while (!this.abgezogen && this.ctx.aktiv) {
			await schlafen(denkpause(this.ctx.last.pauseSek));
			if (this.abgezogen || !this.ctx.aktiv) return;
			if (this.ctx.pausiert) continue;
			if (this.offeneTische.size > 0 && Math.random() < this.ctx.last.anteilKassieren) await this.kassieren();
			else this.bestellen();
		}
	}

	private bestellen(): void {
		// Produkte mit Zutatenwahl (Cocktails) bleiben außen vor: Die Auswahl
		// bildet der Generator nicht nach, und für die Last spielt sie keine Rolle.
		const angebot = this.ctx.produkte.filter((p) => p.available && !(p.choices && p.choices.length > 0));
		if (angebot.length === 0) return;
		const anzahl = auswahl([1, 1, 2, 2, 2, 3, 3, 4]);
		const gewaehlt = new Set<Produkt>();
		while (gewaehlt.size < Math.min(anzahl, angebot.length)) gewaehlt.add(auswahl(angebot));

		const tischId = auswahl(this.revier);
		const jetzt = Date.now();
		const bestellung: Bestellung = {
			id: randomUUID(),
			tischId,
			zeilen: [...gewaehlt].map((p) => ({ id: randomUUID(), productId: p.id, name: p.name, price: p.price, qty: auswahl([1, 1, 1, 2, 2, 3]) })),
			erstellt: jetzt,
			versuche: 0,
			naechsterVersuch: jetzt
		};
		for (const z of bestellung.zeilen) {
			const produkt = [...gewaehlt].find((p) => p.id === z.productId);
			this.ctx.zeilen.set(z.id, { tischId, produktId: z.productId, stationId: produkt?.stationId ?? null, qty: z.qty, erstellt: jetzt, funk: this.funk.profilName });
		}
		this.outbox.push(bestellung);
		this.melden('angelegt', bestellung);
		this.ctx.messung.zaehle('Bestellungen angetippt');
	}

	/** Eine Bestellung nach der anderen, wie die Outbox der App. */
	private async outboxAbarbeiten(): Promise<void> {
		while (this.lebt()) {
			const b = this.outbox[0];
			if (!b || Date.now() < b.naechsterVersuch) {
				await schlafen(200);
				continue;
			}
			b.versuche++;
			try {
				const a = await this.rufe<{ lines: { lineId: string; result: string }[] }>('POST /orders', 'POST', '/orders', {
					body: { id: b.id, tableId: b.tischId, lines: b.zeilen },
					timeoutMs: 20_000
				});
				if (a.status === 201) {
					const jetzt = Date.now();
					for (const ergebnis of a.daten.lines) {
						const zeile = this.ctx.zeilen.get(ergebnis.lineId);
						if (zeile) Object.assign(zeile, { bestaetigt: jetzt, ergebnis: ergebnis.result });
					}
					if (a.daten.lines.some((l) => l.result === 'gebucht')) this.offeneTische.add(b.tischId);
					this.ctx.messung.wert('Outbox: angetippt → bestätigt', jetzt - b.erstellt);
					this.ctx.messung.zaehle('Bestellungen bestätigt');
					if (b.versuche > 1) this.ctx.messung.zaehle('Bestellungen erst nach Wiederholung bestätigt');
					this.outbox.shift();
					this.melden('bestaetigt', b);
					continue;
				}
				if (a.status === 401) {
					await this.anmelden();
				} else if (a.status >= 400 && a.status < 500) {
					for (const z of b.zeilen) {
						const zeile = this.ctx.zeilen.get(z.id);
						if (zeile) zeile.ergebnis = 'abgelehnt';
					}
					this.ctx.messung.zaehle('Bestellungen abgelehnt');
					this.melden('abgelehnt', b);
					this.outbox.shift();
					continue;
				}
			} catch {
				// Netzfehler: unten neu planen.
			}
			this.melden('versuch gescheitert', b);
			b.naechsterVersuch = Date.now() + Math.min(1500 * 2 ** (b.versuche - 1), 20_000);
		}
	}

	private melden(was: 'angelegt' | 'bestaetigt' | 'abgelehnt' | 'versuch gescheitert', b: Bestellung): void {
		this.funk.telemetrie?.bestellung(was, { id: b.id, createdAt: b.erstellt, attempts: b.versuche });
	}

	private async kassieren(): Promise<void> {
		this.kassiertGerade = true;
		try {
			await this.kassierenVersuchen();
		} finally {
			this.kassiertGerade = false;
		}
	}

	private async kassierenVersuchen(): Promise<void> {
		const tischId = auswahl([...this.offeneTische]);
		// Was noch in der Outbox steckt, steht auch nicht auf der Rechnung.
		if (this.outbox.some((b) => b.tischId === tischId)) return;

		let rechnung: Antwort<{ lines: { lineId: string; openQty: number }[] }>;
		try {
			rechnung = await this.rufe('GET /tables/:id/bill', 'GET', `/tables/${tischId}/bill`);
		} catch {
			return; // Die Bedienung versucht es beim nächsten Mal.
		}
		if (rechnung.status !== 200) return;
		const auswahlZeilen = rechnung.daten.lines.filter((l) => l.openQty > 0).map((l) => ({ lineId: l.lineId, qty: l.openQty }));
		if (auswahlZeilen.length === 0) {
			this.offeneTische.delete(tischId);
			return;
		}

		// Dieselbe ID für jeden erneuten Versuch, wie PaymentDialog.svelte.
		const zahlungsId = randomUUID();
		let vielleichtDurch = false;
		for (let versuch = 1; versuch <= 4; versuch++) {
			try {
				const a = await this.rufe('POST /tables/:id/pay', 'POST', `/tables/${tischId}/pay`, {
					body: { id: zahlungsId, lines: auswahlZeilen, tipAmount: 0 }
				});
				if (a.status === 200) {
					for (const l of auswahlZeilen) this.bezahlt(l.lineId).sicher += l.qty;
					this.ctx.messung.zaehle('Zahlungen bestätigt');
					if (versuch > 1) this.ctx.messung.zaehle('Zahlungen erst nach Wiederholung bestätigt');
					this.offeneTische.delete(tischId);
					return;
				}
				if (a.status >= 400 && a.status < 500) {
					// Meist hat jemand anderes den Tisch gerade kassiert.
					this.ctx.messung.zaehle('Zahlungen abgelehnt');
					return;
				}
			} catch (err) {
				if (err instanceof Netzfehler && err.vielleichtAngekommen) vielleichtDurch = true;
			}
			await schlafen(2000);
		}
		if (vielleichtDurch) for (const l of auswahlZeilen) this.bezahlt(l.lineId).unsicher += l.qty;
		this.ctx.messung.zaehle('Zahlungen ohne Gewissheit aufgegeben');
	}

	private bezahlt(lineId: string) {
		let eintrag = this.ctx.bezahlt.get(lineId);
		if (!eintrag) {
			eintrag = { sicher: 0, unsicher: 0 };
			this.ctx.bezahlt.set(lineId, eintrag);
		}
		return eintrag;
	}
}

export class Station {
	private bekannt = new Set<string>();
	private faellig = new Map<string, number>();

	/** Für die Steuerseite: Positionen, die gerade "zubereitet" werden. */
	get inArbeit(): number {
		return this.faellig.size;
	}

	constructor(
		readonly id: string,
		readonly name: string,
		readonly funk: Funk,
		private readonly token: string,
		private readonly ctx: Kontext,
		/** Änderungsfenster der Station: so lange hält der Server eine Position absichtlich zurück. */
		readonly fensterSek = 0,
		readonly bonModus: 'kein' | 'fertigstellung' | 'eingang' = 'kein',
		/** `false`: zeigt an wie ein Display, hakt aber nichts ab (Station arbeitet nur mit dem Bon). */
		readonly abhaken = true
	) {}

	/** Virtueller Drucker dieser Station, falls einer zugeordnet ist (drucker.ts). */
	drucker: VirtuellerDrucker | null = null;

	private rufe<T>(name: string, methode: string, pfad: string, optionen?: { body?: unknown }) {
		return rufe<T>(this.ctx, this.funk, this.token, name, methode, pfad, optionen);
	}

	async starten(): Promise<void> {
		if (this.ctx.telemetrie) {
			this.funk.telemetrie = telemetrieFuer(
				{ deviceId: `lasttest-station-${this.id}`, name: this.name, rolle: 'station', ausgangLeer: () => true },
				this.funk,
				this.ctx.messung,
				this.ctx.telemetrie
			);
		}
		const kanal = new URLSearchParams({ deviceId: `lasttest-station-${this.id}`, role: 'station', name: `Lasttest ${this.name}` });
		const lebt = () => this.ctx.aktiv;
		void this.funk.liveKanal(`/events?${kanal}`, (typ) => typ === 'orders' && void this.laden().catch(() => {}), lebt);
		void wiederholen(lebt, 1000, () => this.funk.ticken());
		void wiederholen(lebt, 25_000, () => this.laden());
		void wiederholen(lebt, 2000, () => this.abarbeiten());
	}

	private async laden(): Promise<void> {
		const a = await this.rufe<{ line: { lineId: string; status: string } }[]>(
			'GET /stations/:id/open-lines',
			'GET',
			`/stations/${this.id}/open-lines`
		);
		if (a.status !== 200 || !Array.isArray(a.daten)) return;
		const jetzt = Date.now();
		for (const { line } of a.daten) {
			if ((line.status !== 'offen' && line.status !== 'in_arbeit') || this.bekannt.has(line.lineId)) continue;
			this.bekannt.add(line.lineId);
			const zeile = this.ctx.zeilen.get(line.lineId);
			if (!zeile) continue; // stammt nicht aus diesem Lauf
			// Ab Antippen, also mit allem, was die Outbox durch Funklöcher aufhält --
			// aber ohne das gewollte Änderungsfenster der Station.
			this.ctx.messung.wert(`Bestellung → Station (Bedienung ${zeile.funk})`, Math.max(0, jetzt - zeile.erstellt - this.fensterSek * 1000));
			zeile.anStation ??= jetzt;
			this.funk.telemetrie?.anzeige(Math.max(0, jetzt - zeile.erstellt));
			if (!this.abhaken) continue;
			this.faellig.set(line.lineId, jetzt + zufall(...this.ctx.last.zubereitungSek) * 1000);
		}
	}

	private async abarbeiten(): Promise<void> {
		const jetzt = Date.now();
		const ids = [...this.faellig.entries()]
			.filter(([, ab]) => ab <= jetzt)
			.map(([id]) => id)
			// Mit 20 je Takt kam die Theke unter `ueberlast` nicht hinterher und
			// schob am Ende 8.000 offene Positionen vor sich her (Lauf auf echter
			// Hardware, 2026-10-29) -- das maß dann vor allem diesen Rückstau.
			.slice(0, 60);
		if (ids.length === 0) return;
		// Schlägt ein Batch mit 4xx fehl (eine Position ist z. B. schon von einer
		// anderen Station abgeschlossen), alle einzeln -- sonst blieben die übrigen
		// für immer offen.
		if (await this.abschliessen(ids)) return;
		for (const id of ids) await this.abschliessen([id]);
	}

	/**
	 * Positionen, deren Abschluss womöglich beim Server ankam, ohne dass die
	 * Antwort zurückkam. Meldet der nächste Versuch "schon abgeschlossen", ist
	 * der Bon trotzdem eingereiht -- sonst zählte der Abgleich ihn als Doppeldruck.
	 */
	private vielleichtAbgeschlossen = new Set<string>();

	/** true, wenn der Server geantwortet hat (auch mit 4xx); dann sind die Positionen erledigt. */
	private async abschliessen(ids: string[]): Promise<boolean> {
		const mitBon = this.bonModus !== 'kein';
		let a: Antwort;
		try {
			a = mitBon
				? await this.rufe('POST /order-lines/print-batch', 'POST', '/order-lines/print-batch', { body: { lineIds: ids, scope: 'all' } })
				: await this.rufe('PATCH /order-lines/status-batch', 'PATCH', '/order-lines/status-batch', { body: { lineIds: ids, status: 'fertig' } });
		} catch (err) {
			if (err instanceof Netzfehler && err.vielleichtAngekommen) for (const id of ids) this.vielleichtAbgeschlossen.add(id);
			throw err; // bleibt in `faellig`, nächster Takt versucht es erneut
		}
		if (a.status >= 500) return true; // dito
		if (a.status >= 400 && ids.length > 1) return false;
		for (const id of ids) this.faellig.delete(id);
		if (this.bonModus === 'fertigstellung' && this.drucker) {
			const mitBonAngekommen = a.status < 300 ? ids.length : ids.filter((id) => this.vielleichtAbgeschlossen.has(id)).length;
			if (mitBonAngekommen > 0) this.drucker.fertigGemeldet(mitBonAngekommen);
		}
		for (const id of ids) this.vielleichtAbgeschlossen.delete(id);
		return true;
	}
}
