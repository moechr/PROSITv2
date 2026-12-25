/**
 * Telemetrie im Betrieb (docs/konzept-telemetrie.md): Zähler je 5 Minuten und
 * ein kurzes Ereignisprotokoll, das nur bei einem Anlass hinausgeht.
 *
 * Oberste Regel: App und Handy bleiben unbeeinflusst. Deshalb
 * - läuft hier kein Timer. Gesendet wird höchstens alle 5 Minuten im
 *   Nachgang einer Anfrage, die die App ohnehin gestellt hat (Funk ist wach),
 * - geschieht bei verdeckter App oder gesperrtem Bildschirm nichts,
 * - wartet nie etwas auf die Messung, und ein Fehler darin schaltet sie bis
 *   zum nächsten App-Start ab, statt nach außen zu dringen.
 *
 * Diese Datei kennt den Rest der App nicht: Sie wird aus `fetchWithTimeout`,
 * `sse` und der Outbox aufgerufen, ein Import in die Gegenrichtung ergäbe
 * einen Kreis. Was sie braucht, bekommt sie über `verbinden()`
 * (telemetrieStart.ts).
 */

export type Speicher = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

export interface Umgebung {
	speicher: Speicher;
	/** Geräteuhr in ms. */
	uhr(): number;
	/** Serverzeit minus Geräteuhr, `null` solange unbekannt. */
	versatz(): number | null;
	sichtbar(): boolean;
	online(): boolean;
	/** Wartet keine Bestellung auf den Versand? */
	ausgangLeer(): boolean;
	person(): string | null;
	name(): string | null;
	rolle(): string | null;
	deviceId(): string;
	/** App-Version, Plattform usw., einmal je Paket. */
	geraet(): Record<string, unknown>;
	muster(url: string): string;
	neueId(): string;
	zufall(): number;
	spaeter(fn: () => void, ms: number): void;
	senden(meldung: { deviceId: string; pakete: unknown[]; fragen: string[] }): Promise<SendeErgebnis>;
}

/** `null` = keine brauchbare Antwort, Pakete behalten. `'abgelehnt'` = käme immer wieder zurück. */
export type SendeErgebnis = { erledigt: string[]; offen: string[] } | 'abgelehnt' | null;

const PAKET_MS = 5 * 60 * 1000;
const SENDEABSTAND_MS = 5 * 60 * 1000;
const STREUUNG_MS = 60 * 1000;
/** Nach dem App-Start hat die App selbst genug zu laden. */
const SCHONFRIST_MS = 30 * 1000;
const NACH_ANFRAGE_MS = 1000;
const MAX_SPEICHER = 200 * 1024;
const MAX_PROTOKOLLE = 3;
const MAX_PAKETE_JE_MELDUNG = 20;
const MAX_ZEICHEN_JE_MELDUNG = 60 * 1024;
const MAX_EREIGNISSE = 200;
const MAX_PROTOKOLL_ZEICHEN = 16 * 1024;
const PROTOKOLL_WARTEN_MS = 30 * 1000;
const PROTOKOLL_ABSTAND_MS = 10 * 60 * 1000;
const LANGSAM_MS = 3000;
const STOERUNG_MS = 60 * 1000;
const MAX_MUSTER = 80;
const MAX_FEHLERTEXTE = 20;
const MAX_FEHLER_JE_PAKET = 200;
const MAX_FEHLERTEXT = 300;
/** Obergrenzen der Zeitklassen in ms, die letzte Klasse ist "darüber". */
export const ZEITKLASSEN = [100, 300, 1000, 3000, 10_000];

const PRAEFIX = 'prosit-tm-p-';
const ENTWURF = 'prosit-tm-entwurf';
const STAND = 'prosit-tm-stand';

type Fehlerart = 'zeit' | 'netz' | '4xx' | '5xx';

interface Anfragezaehler {
	n: number;
	klassen: number[];
	fehler?: Partial<Record<Fehlerart, number>>;
}

interface Dauer {
	n: number;
	summeMs: number;
	maxMs: number;
}

interface Daten {
	anfragen: Record<string, Anfragezaehler>;
	ausgang: { bestaetigt: Dauer; wiederholt: number; gescheitert: number; abgelehnt: number };
	live: Dauer;
	ohneNetz: Dauer;
	anzeige: { n: number; klassen: number[] };
	fehler: { text: string; n: number }[];
	fehlerGesamt: number;
}

interface Ereignis {
	t: number;
	was: string;
	[angabe: string]: unknown;
}

interface Paket {
	id: string;
	lauf: string;
	art: 'zaehler' | 'protokoll';
	von: number;
	bis: number;
	/** `null` = beim Messen war die Serverzeit noch unbekannt; wird vor dem Senden ergänzt. */
	versatz: number | null;
	name: string | null;
	rolle: string | null;
	person: string | null;
	daten: Record<string, unknown>;
}

interface Offen {
	id: string;
	von: number;
	person: string | null;
	daten: Daten;
	belegt: boolean;
}

interface Anlass {
	grund: string;
	um: number;
}

interface Stand {
	lauf: string;
	app?: unknown;
	protokollUm?: number;
}

const leereDauer = (): Dauer => ({ n: 0, summeMs: 0, maxMs: 0 });
const leereKlassen = () => new Array<number>(ZEITKLASSEN.length + 1).fill(0);

function leereDaten(): Daten {
	return {
		anfragen: {},
		ausgang: { bestaetigt: leereDauer(), wiederholt: 0, gescheitert: 0, abgelehnt: 0 },
		live: leereDauer(),
		ohneNetz: leereDauer(),
		anzeige: { n: 0, klassen: leereKlassen() },
		fehler: [],
		fehlerGesamt: 0
	};
}

function klasse(ms: number): number {
	const i = ZEITKLASSEN.findIndex((grenze) => ms < grenze);
	return i === -1 ? ZEITKLASSEN.length : i;
}

function dazu(d: Dauer, ms: number) {
	d.n += 1;
	d.summeMs += Math.round(ms);
	d.maxMs = Math.max(d.maxMs, Math.round(ms));
}

/**
 * Fehlertext fürs Protokoll: ohne Adressparameter und Token, auf 300 Zeichen
 * gekürzt, ohne halbe Emojis am Schnitt (Postgres nimmt sie nicht an).
 */
export function fehlertext(fehler: unknown, ort?: string): string {
	let text: string;
	if (fehler instanceof Error) {
		const stelle = ort ?? fehler.stack?.split('\n').find((zeile) => /:\d+:\d+/.test(zeile))?.trim();
		text = `${fehler.name}: ${fehler.message}${stelle ? ` @ ${stelle}` : ''}`;
	} else {
		// Kein JSON eines beliebigen Objekts -- darin könnte eine ganze Bestellung stecken.
		text = `${typeof fehler === 'string' ? fehler : `Fehler vom Typ ${typeof fehler}`}${ort ? ` @ ${ort}` : ''}`;
	}
	return text
		.replace(/Bearer\s+\S+/gi, 'Bearer …')
		.replace(/\?[^\s:)]*/g, '')
		.replace(/\u0000/g, '')
		.slice(0, MAX_FEHLERTEXT)
		.replace(/[\ud800-\udbff]$/, '');
}

export class Telemetrie {
	private u: Umgebung | null = null;
	private lauf: string | null = null;
	private defekt = false;

	private offen: Offen | null = null;
	private ring: Ereignis[] = [];
	private anlass: Anlass | null = null;
	private protokollUm = 0;
	private person: string | null = null;

	private liveWegSeit: number | null = null;
	private liveVerbunden = true;
	private netzWegSeit: number | null = null;

	private laufend = 0;
	private naechstesSenden = 0;
	private sendet = false;
	/** Schon hinausgegangen, Speicherung noch nicht bestätigt. Nach einem Neuladen leer, dann geht es eben noch einmal hinaus. */
	private gesendet = new Set<string>();

	/** Misst dieses Gerät gerade? */
	get aktiv(): boolean {
		return this.lauf !== null && !this.defekt;
	}

	/** Einmal beim App-Start. Der letzte bekannte Messlauf gilt, bis der Server etwas anderes sagt. */
	verbinden(umgebung: Umgebung): void {
		if (this.u) return;
		this.u = umgebung;
		this.sicher(() => {
			const u = this.u!;
			this.naechstesSenden = u.uhr() + SCHONFRIST_MS + u.zufall() * STREUUNG_MS;
			const stand = this.lesen<Stand>(STAND);
			if (stand?.lauf) this.einschalten(stand);
		});
	}

	/** Aus den Event-Einstellungen: Kennung des Messlaufs, `null` = Messung aus. */
	einstellen(lauf: string | null | undefined): void {
		this.sicher(() => {
			if (!this.u || (lauf ?? null) === this.lauf) return;
			this.zuruecksetzen();
			if (lauf) this.einschalten({ lauf });
		});
	}

	// ── Was die App meldet ───────────────────────────────────────────────

	anfrageBeginnt(): void {
		this.laufend += 1;
	}

	/** `status` 0 = keine Antwort; `zeitueberschreitung` unterscheidet Funkloch und hängende Verbindung. */
	anfrageFertig(methode: string, url: string, status: number, ms: number, zeitueberschreitung = false): void {
		this.laufend = Math.max(0, this.laufend - 1);
		this.messen((jetzt) => {
			const u = this.u!;
			const daten = this.paket(jetzt).daten;
			let muster = `${methode.toUpperCase()} ${u.muster(url)}`.slice(0, 120);
			if (!daten.anfragen[muster] && Object.keys(daten.anfragen).length >= MAX_MUSTER) muster = 'andere';
			const z = (daten.anfragen[muster] ??= { n: 0, klassen: leereKlassen() });
			z.n += 1;
			z.klassen[klasse(ms)] += 1;
			const art: Fehlerart | null =
				status === 0 ? (zeitueberschreitung ? 'zeit' : 'netz')
				: status >= 500 ? '5xx'
				: status >= 400 ? '4xx'
				: null;
			if (art) {
				z.fehler ??= {};
				z.fehler[art] = (z.fehler[art] ?? 0) + 1;
			}
			if (art || ms >= LANGSAM_MS) {
				this.ereignis(jetzt, art ? 'anfrage gescheitert' : 'anfrage langsam', {
					anfrage: muster,
					status: art === 'zeit' ? 'zeitüberschreitung' : art === 'netz' ? 'kein netz' : status,
					ms: Math.round(ms)
				});
			}
			if (status > 0 && jetzt >= this.naechstesSenden && !this.sendet) this.sendenPlanen();
		});
	}

	ansicht(muster: string | null): void {
		this.messen((jetzt) => this.ereignis(jetzt, 'ansicht', { ziel: muster ?? '?' }));
	}

	live(verbunden: boolean): void {
		// Auch bei ausgeschalteter Messung merken, sonst stimmt der Zustand nach dem Einschalten nicht.
		const vorher = this.liveVerbunden;
		this.liveVerbunden = verbunden;
		this.messen((jetzt) => {
			if (!verbunden) {
				if (!vorher || !this.u!.sichtbar()) return;
				this.liveWegSeit = jetzt;
				this.ereignis(jetzt, 'live getrennt');
				return;
			}
			if (this.liveWegSeit === null) return;
			const weg = Math.max(0, jetzt - this.liveWegSeit);
			this.liveWegSeit = null;
			dazu(this.paket(jetzt).daten.live, weg);
			this.ereignis(jetzt, 'live verbunden', { wegMs: weg });
			if (weg >= STOERUNG_MS) this.anlassMerken('lange ohne Verbindung', jetzt);
		});
	}

	netz(online: boolean): void {
		this.messen((jetzt) => {
			if (!online) {
				if (this.netzWegSeit !== null || !this.u!.sichtbar()) return;
				this.netzWegSeit = jetzt;
				this.ereignis(jetzt, 'netz weg');
				return;
			}
			if (this.netzWegSeit === null) return;
			const weg = Math.max(0, jetzt - this.netzWegSeit);
			this.netzWegSeit = null;
			dazu(this.paket(jetzt).daten.ohneNetz, weg);
			this.ereignis(jetzt, 'netz da', { wegMs: weg });
			if (weg >= STOERUNG_MS) this.anlassMerken('lange ohne Netz', jetzt);
		});
	}

	bestellung(
		was: 'angelegt' | 'bestaetigt' | 'abgelehnt' | 'versuch gescheitert' | 'endgueltig gescheitert' | 'anmeldung noetig',
		bestellung: { id: string; createdAt: number; attempts: number }
	): void {
		this.messen((jetzt) => {
			const alter = Math.max(0, jetzt - bestellung.createdAt);
			const { ausgang } = this.paket(jetzt).daten;
			if (was === 'bestaetigt') dazu(ausgang.bestaetigt, alter);
			else if (was === 'abgelehnt') ausgang.abgelehnt += 1;
			else if (was === 'versuch gescheitert') ausgang.wiederholt += 1;
			else if (was === 'endgueltig gescheitert') ausgang.gescheitert += 1;
			this.ereignis(jetzt, `bestellung ${was}`, { bestellung: bestellung.id, alterMs: alter, versuche: bestellung.attempts });
			if (was === 'endgueltig gescheitert') this.anlassMerken('Bestellung gescheitert', jetzt);
			else if (was !== 'angelegt' && alter >= STOERUNG_MS) this.anlassMerken('Bestellung hing', jetzt);
		});
	}

	/** Von der Bestellung bis auf den Bildschirm der Ausgabestelle. */
	anzeige(ms: number): void {
		this.messen((jetzt) => {
			const { anzeige } = this.paket(jetzt).daten;
			anzeige.n += 1;
			anzeige.klassen[klasse(ms)] += 1;
		});
	}

	fehler(fehler: unknown, ort?: string): void {
		this.messen((jetzt) => {
			const daten = this.paket(jetzt).daten;
			daten.fehlerGesamt += 1;
			// Fehlerschleife: ab hier nur noch zählen.
			if (daten.fehlerGesamt > MAX_FEHLER_JE_PAKET) return;
			const text = fehlertext(fehler, ort);
			const bekannt = daten.fehler.find((f) => f.text === text);
			if (bekannt) {
				bekannt.n += 1;
				return;
			}
			if (daten.fehler.length >= MAX_FEHLERTEXTE) return;
			daten.fehler.push({ text, n: 1 });
			this.ereignis(jetzt, 'fehler', { text });
			this.anlassMerken('Fehler im Browser', jetzt);
		});
	}

	/** App verdeckt oder Bildschirm gesperrt: einmal kurz sichern, nichts senden. */
	hintergrund(): void {
		this.messen((jetzt) => {
			if (this.ring[this.ring.length - 1]?.was === 'hintergrund') return;
			this.ereignis(jetzt, 'hintergrund');
			// Im Hintergrund kappt das Betriebssystem die Verbindung -- das ist keine Störung.
			this.liveWegSeit = null;
			this.netzWegSeit = null;
			this.entwurfSichern();
		});
	}

	vordergrund(): void {
		this.messen((jetzt) => {
			this.ereignis(jetzt, 'vordergrund');
			if (!this.liveVerbunden) this.liveWegSeit = jetzt;
			if (!this.u!.online()) this.netzWegSeit = jetzt;
		});
	}

	// ── Senden ───────────────────────────────────────────────────────────

	private sendenPlanen(): void {
		this.sendet = true;
		this.u!.spaeter(() => void this.sendenVersuchen(), NACH_ANFRAGE_MS);
	}

	private async sendenVersuchen(): Promise<void> {
		try {
			const u = this.u;
			if (!u || !this.aktiv) return;
			// Passt es gerade nicht, bleibt das Senden fällig und kommt mit der nächsten Anfrage.
			if (!u.online() || !u.sichtbar() || !u.ausgangLeer() || this.laufend > 0) return;
			const jetzt = u.uhr();
			if (this.offen && jetzt - this.offen.von >= PAKET_MS) this.abschliessen(jetzt);
			this.naechstesSenden = jetzt + SENDEABSTAND_MS + u.zufall() * STREUUNG_MS;

			const deviceId = u.deviceId();
			const eintraege = this.eintraege();
			if (!deviceId || eintraege.length === 0) return;
			const lauf = this.lauf;
			const { pakete, schluessel } = this.auswahl(eintraege);
			const fragen = eintraege.filter((e) => this.gesendet.has(e.id)).map((e) => e.id).slice(0, 100);

			const antwort = await u.senden({ deviceId, pakete, fragen });
			if (antwort === null || this.lauf !== lauf) return;
			if (antwort === 'abgelehnt') {
				for (const s of schluessel.values()) u.speicher.removeItem(s);
				for (const id of fragen) this.gesendet.delete(id);
				return;
			}
			const offen = new Set(antwort.offen);
			const erledigt = new Set(antwort.erledigt);
			for (const e of eintraege) {
				if (erledigt.has(e.id)) {
					u.speicher.removeItem(e.schluessel);
					this.gesendet.delete(e.id);
				} else if (offen.has(e.id)) this.gesendet.add(e.id);
				// Der Server kennt es nicht mehr (Failover, Neustart): beim nächsten Mal neu schicken.
				else if (fragen.includes(e.id)) this.gesendet.delete(e.id);
			}
		} catch {
			this.defekt = true;
		} finally {
			this.sendet = false;
		}
	}

	/** Bis zu 20 noch nicht gesendete Pakete, die ältesten zuerst, mit Serverzeit. */
	private auswahl(eintraege: { id: string; schluessel: string }[]) {
		const u = this.u!;
		const pakete: unknown[] = [];
		const schluessel = new Map<string, string>();
		let zeichen = 0;
		for (const e of eintraege) {
			if (pakete.length >= MAX_PAKETE_JE_MELDUNG) break;
			if (this.gesendet.has(e.id)) continue;
			const paket = this.lesen<Paket>(e.schluessel);
			if (!paket || paket.lauf !== this.lauf) {
				u.speicher.removeItem(e.schluessel);
				continue;
			}
			const fertig = this.inServerzeit(paket);
			const laenge = JSON.stringify(fertig).length;
			if (pakete.length > 0 && zeichen + laenge > MAX_ZEICHEN_JE_MELDUNG) break;
			zeichen += laenge;
			pakete.push(fertig);
			schluessel.set(e.id, e.schluessel);
		}
		return { pakete, schluessel };
	}

	private inServerzeit(paket: Paket): Record<string, unknown> {
		const bekannt = paket.versatz ?? this.u!.versatz();
		const versatz = bekannt ?? 0;
		const { versatz: gemessen, ...rest } = paket;
		const daten: Record<string, unknown> = { ...paket.daten, uhrVersatzMs: versatz };
		if (bekannt === null) daten.uhrUnbekannt = true;
		else if (gemessen === null) daten.uhrNachtraeglich = true;
		if (Array.isArray(daten.ereignisse)) {
			daten.ereignisse = (daten.ereignisse as Ereignis[]).map((e) => ({ ...e, t: Math.round(e.t + versatz) }));
		}
		return { ...rest, von: Math.round(paket.von + versatz), bis: Math.round(paket.bis + versatz), daten };
	}

	// ── Pakete und Protokoll ─────────────────────────────────────────────

	/** Das laufende Zählerpaket. Beginnt neu nach 5 Minuten oder wenn jemand anderes angemeldet ist. */
	private paket(jetzt: number): Offen {
		if (this.offen && (jetzt - this.offen.von >= PAKET_MS || jetzt < this.offen.von)) this.abschliessen(jetzt);
		this.offen ??= { id: this.u!.neueId(), von: jetzt, person: this.person, daten: leereDaten(), belegt: false };
		this.offen.belegt = true;
		return this.offen;
	}

	private abschliessen(jetzt: number): void {
		const offen = this.offen;
		this.offen = null;
		if (!offen?.belegt) return;
		// Nach einer langen Pause endet das Paket nicht erst jetzt.
		const bis = Math.max(offen.von, Math.min(jetzt, offen.von + PAKET_MS));
		this.ablegen(this.zaehlerpaket(offen, bis));
		// Ein noch offener Anlass soll einen Absturz trotzdem überstehen.
		if (this.anlass) this.entwurfSichern();
		else this.u!.speicher.removeItem(ENTWURF);
	}

	private zaehlerpaket(offen: Offen, bis: number): Paket {
		return this.huelle(offen.id, 'zaehler', offen.von, bis, offen.person, { ...offen.daten });
	}

	private huelle(id: string, art: Paket['art'], von: number, bis: number, person: string | null, daten: Record<string, unknown>): Paket {
		const u = this.u!;
		return {
			id,
			lauf: this.lauf!,
			art,
			von,
			bis,
			versatz: u.versatz(),
			name: u.name()?.slice(0, 80) ?? null,
			rolle: u.rolle()?.slice(0, 40) ?? null,
			person: person?.slice(0, 80) ?? null,
			daten: { ...daten, geraet: u.geraet() }
		};
	}

	private ereignis(jetzt: number, was: string, angaben: Record<string, unknown> = {}): void {
		this.ring.push({ t: jetzt, was, ...angaben });
		if (this.ring.length > MAX_EREIGNISSE) this.ring.shift();
	}

	private anlassMerken(grund: string, jetzt: number): void {
		if (this.anlass) return;
		this.anlass = { grund, um: jetzt };
		this.entwurfSichern();
	}

	/** Frühestens 30 s nach dem Anlass, damit die Folgen mit drinstehen. */
	private protokollFaellig(jetzt: number): void {
		if (!this.anlass || jetzt - this.anlass.um < PROTOKOLL_WARTEN_MS) return;
		if (jetzt - this.protokollUm < PROTOKOLL_ABSTAND_MS && jetzt >= this.protokollUm) return;
		const { grund } = this.anlass;
		this.anlass = null;
		this.protokollUm = jetzt;
		let ereignisse = [...this.ring];
		let zeichen = ereignisse.reduce((s, e) => s + JSON.stringify(e).length + 1, 0);
		while (zeichen > MAX_PROTOKOLL_ZEICHEN && ereignisse.length > 1) {
			zeichen -= JSON.stringify(ereignisse[0]).length + 1;
			ereignisse = ereignisse.slice(1);
		}
		if (ereignisse.length === 0) return;
		this.ablegen(this.huelle(this.u!.neueId(), 'protokoll', ereignisse[0].t, jetzt, this.person, { grund, ereignisse }));
		this.standSichern();
	}

	private personPruefen(jetzt: number): void {
		const person = this.u!.person();
		if (person === this.person) return;
		if (this.offen) this.abschliessen(jetzt);
		if (this.person) this.ereignis(jetzt, 'abgemeldet', { person: this.person });
		if (person) this.ereignis(jetzt, 'angemeldet', { person });
		this.person = person;
	}

	// ── Speicher im Gerät ────────────────────────────────────────────────

	private eintraege(): { schluessel: string; id: string; laenge: number; protokoll: boolean }[] {
		const { speicher } = this.u!;
		const liste = [];
		for (let i = 0; i < speicher.length; i++) {
			const schluessel = speicher.key(i);
			if (!schluessel?.startsWith(PRAEFIX)) continue;
			const [, art, id] = /^\d+-([zp])-(.+)$/.exec(schluessel.slice(PRAEFIX.length)) ?? [];
			liste.push({
				schluessel,
				id: id ?? '',
				laenge: schluessel.length + (speicher.getItem(schluessel)?.length ?? 0),
				protokoll: art === 'p'
			});
		}
		return liste.sort((a, b) => (a.schluessel < b.schluessel ? -1 : 1));
	}

	private ablegen(paket: Paket): void {
		const { speicher } = this.u!;
		const text = JSON.stringify(paket);
		let eintraege = this.eintraege();
		const weg = (e: (typeof eintraege)[number]) => {
			speicher.removeItem(e.schluessel);
			this.gesendet.delete(e.id);
			eintraege = eintraege.filter((x) => x !== e);
		};
		if (paket.art === 'protokoll') {
			const protokolle = eintraege.filter((e) => e.protokoll);
			for (const e of protokolle.slice(0, Math.max(0, protokolle.length - MAX_PROTOKOLLE + 1))) weg(e);
		}
		let belegt = eintraege.reduce((s, e) => s + e.laenge, 0) + text.length + 80;
		while (belegt > MAX_SPEICHER && eintraege.length > 0) {
			belegt -= eintraege[0].laenge;
			weg(eintraege[0]);
		}
		const zeit = String(Math.max(0, Math.round(paket.von))).padStart(14, '0');
		this.schreiben(`${PRAEFIX}${zeit}-${paket.art === 'protokoll' ? 'p' : 'z'}-${paket.id}`, text);
	}

	/** Damit nichts fehlt, wenn das Betriebssystem die App im Hintergrund beendet. */
	private entwurfSichern(): void {
		const jetzt = this.u!.uhr();
		const paket = this.offen?.belegt ? this.zaehlerpaket(this.offen, Math.min(jetzt, this.offen.von + PAKET_MS)) : null;
		this.schreiben(ENTWURF, JSON.stringify({ lauf: this.lauf, paket, ring: this.ring, anlass: this.anlass }));
	}

	private entwurfUebernehmen(): void {
		const entwurf = this.lesen<{ lauf: string; paket: Paket | null; ring: Ereignis[]; anlass: Anlass | null }>(ENTWURF);
		this.u!.speicher.removeItem(ENTWURF);
		if (!entwurf || entwurf.lauf !== this.lauf) return;
		if (entwurf.paket) this.ablegen(entwurf.paket);
		if (Array.isArray(entwurf.ring)) this.ring = entwurf.ring.slice(-MAX_EREIGNISSE);
		this.anlass = entwurf.anlass ?? null;
	}

	private standSichern(): void {
		this.schreiben(STAND, JSON.stringify({ lauf: this.lauf!, app: this.u!.geraet().app, protokollUm: this.protokollUm } satisfies Stand));
	}

	private einschalten(stand: Stand): void {
		const u = this.u!;
		this.lauf = stand.lauf;
		this.protokollUm = stand.protokollUm ?? 0;
		this.person = u.person();
		this.entwurfUebernehmen();
		const jetzt = u.uhr();
		const { app } = u.geraet();
		this.ereignis(jetzt, 'gestartet', { app });
		if (stand.app !== undefined && stand.app !== app) this.ereignis(jetzt, 'aktualisiert', { von: stand.app });
		this.standSichern();
	}

	private zuruecksetzen(): void {
		const { speicher } = this.u!;
		for (const e of this.eintraege()) speicher.removeItem(e.schluessel);
		speicher.removeItem(ENTWURF);
		speicher.removeItem(STAND);
		this.lauf = null;
		this.offen = null;
		this.ring = [];
		this.anlass = null;
		this.liveWegSeit = null;
		this.netzWegSeit = null;
		this.gesendet.clear();
	}

	private lesen<T>(schluessel: string): T | null {
		try {
			const roh = this.u!.speicher.getItem(schluessel);
			return roh ? (JSON.parse(roh) as T) : null;
		} catch {
			return null;
		}
	}

	private schreiben(schluessel: string, text: string): void {
		try {
			this.u!.speicher.setItem(schluessel, text);
		} catch {
			// Speicher voll oder gesperrt: Warenkorb und Anmeldung brauchen ihn dringender.
		}
	}

	private messen(fn: (jetzt: number) => void): void {
		if (!this.u || !this.aktiv) return;
		this.sicher(() => {
			const jetzt = this.u!.uhr();
			this.personPruefen(jetzt);
			this.protokollFaellig(jetzt);
			fn(jetzt);
		});
	}

	private sicher(fn: () => void): void {
		if (this.defekt) return;
		try {
			fn();
		} catch {
			this.defekt = true;
		}
	}
}

export const telemetrie = new Telemetrie();

/** Für die wenigen direkten `fetch`-Aufrufe, die nicht über `fetchWithTimeout` laufen. */
export async function gemessen(methode: string, url: string, anfrage: () => Promise<Response>): Promise<Response> {
	const beginn = performance.now();
	telemetrie.anfrageBeginnt();
	let status = 0;
	try {
		const res = await anfrage();
		status = res.status;
		return res;
	} finally {
		telemetrie.anfrageFertig(methode, url, status, performance.now() - beginn);
	}
}
