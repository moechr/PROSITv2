/**
 * Das Funknetz eines einzelnen virtuellen Geräts.
 *
 * Jedes Gerät hat sein eigenes Profil und seinen eigenen Zustand: Das eine
 * steht neben dem Access Point, das andere am Zeltrand hinter der Schank.
 * Gestört wird so, wie es ein Browser im echten WLAN erlebt:
 *
 * - **Latenz:** jede Richtung zusätzlich verzögert.
 * - **Verlust:** die Anfrage kommt nie an, das Gerät wartet bis zum Timeout.
 * - **Antwort verloren:** der Server hat gebucht, die Antwort kommt nicht an.
 *   Genau der Fall, gegen den die Idempotenz von Bestellung und Zahlung
 *   gebaut ist.
 * - **Funkloch:** das Gerät ist für einige Sekunden ganz weg, jede Anfrage
 *   scheitert sofort, der Live-Kanal (SSE) bricht ab.
 * - **SSE-Hänger:** der Live-Kanal steht, ohne abzubrechen (der iPhone-Fall,
 *   siehe architecture.md). Dann rettet nur das 25-Sekunden-Polling.
 *
 * Für echte Paketverluste auf der Leitung siehe README.md (tc netem); das hier
 * deckt die Unterschiede ZWISCHEN den Geräten ab, die netem nicht kann.
 */

import type { Telemetrie } from '../../web/src/lib/telemetrie.js';

export interface Funkprofil {
	latenzMs: [number, number];
	verlust: number;
	antwortVerloren: number;
	funklochProMin: number;
	funklochSek: [number, number];
	sseHaengerProMin: number;
	sseHaengerSek: [number, number];
}

export const FUNKPROFILE = {
	stabil: {
		latenzMs: [1, 8],
		verlust: 0,
		antwortVerloren: 0,
		funklochProMin: 0,
		funklochSek: [0, 0],
		sseHaengerProMin: 0,
		sseHaengerSek: [0, 0]
	},
	wackelig: {
		latenzMs: [20, 150],
		verlust: 0.01,
		antwortVerloren: 0.01,
		funklochProMin: 0.1,
		funklochSek: [3, 20],
		sseHaengerProMin: 0.07,
		sseHaengerSek: [10, 40]
	},
	schlecht: {
		latenzMs: [50, 600],
		verlust: 0.05,
		antwortVerloren: 0.03,
		funklochProMin: 0.33,
		funklochSek: [5, 60],
		sseHaengerProMin: 0.2,
		sseHaengerSek: [10, 60]
	}
} satisfies Record<string, Funkprofil>;

export type FunkprofilName = keyof typeof FUNKPROFILE;

export type Fehlerart = 'offline' | 'timeout' | 'antwort_verloren' | 'verbindung';

export class Netzfehler extends Error {
	/** Hat der Server die Anfrage womöglich trotzdem verarbeitet? */
	readonly vielleichtAngekommen: boolean;
	constructor(
		readonly art: Fehlerart,
		vielleichtAngekommen = art !== 'offline'
	) {
		super(art);
		this.vielleichtAngekommen = vielleichtAngekommen;
	}
}

export interface Antwort<T = unknown> {
	status: number;
	daten: T;
	bytes: number;
}

export const schlafen = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));
export const zufall = (von: number, bis: number) => von + Math.random() * (bis - von);

export class Funk {
	private offlineBis = 0;
	private sseHaengtBis = 0;
	/** Aufsummiert, für die Auswertung. */
	funkloecher = 0;
	sseHaenger = 0;
	/** Meldet, was die App ihrer Telemetrie melden würde; `null` = Messung aus (telemetrie.ts). */
	telemetrie: Telemetrie | null = null;
	/** Für die Steuerseite: was zuletzt schiefging. */
	letzterFehler: { text: string; am: number } | null = null;

	constructor(
		/** Änderbar, damit die Steuerseite die WLAN-Qualität im Lauf umstellen kann. */
		public profilName: FunkprofilName,
		private readonly basis: string,
		private readonly kopf: Record<string, string> = {}
	) {}

	private get profil(): Funkprofil {
		return FUNKPROFILE[this.profilName];
	}

	/** Einmal pro Sekunde aufrufen: würfelt neue Funklöcher und Hänger aus. */
	ticken(now = Date.now()): void {
		const p = this.profil;
		if (now >= this.offlineBis && Math.random() < p.funklochProMin / 60) {
			this.offlineBis = now + zufall(...p.funklochSek) * 1000;
			this.funkloecher++;
		}
		if (now >= this.sseHaengtBis && Math.random() < p.sseHaengerProMin / 60) {
			this.sseHaengtBis = now + zufall(...p.sseHaengerSek) * 1000;
			this.sseHaenger++;
		}
	}

	get offline(): boolean {
		return Date.now() < this.offlineBis;
	}

	get sseHaengt(): boolean {
		return Date.now() < this.sseHaengtBis;
	}

	/** Von außen ausgelöst, z. B. "Access Point aus" auf der Steuerseite. */
	funklochJetzt(sek: number): void {
		this.offlineBis = Math.max(this.offlineBis, Date.now() + sek * 1000);
		this.funkloecher++;
	}

	/** Am Ende eines Laufs: keine neuen Störungen, damit die Outboxen leerlaufen können. */
	beruhigen(): void {
		this.offlineBis = 0;
		this.sseHaengtBis = 0;
	}

	private latenz(): number {
		return zufall(...this.profil.latenzMs);
	}

	async anfrage<T>(
		methode: string,
		pfad: string,
		optionen: { body?: unknown; token?: string | null; timeoutMs?: number; stoerungen?: boolean } = {}
	): Promise<Antwort<T>> {
		const timeoutMs = optionen.timeoutMs ?? 8000;
		const stoeren = optionen.stoerungen !== false;
		const beginn = Date.now();
		const rest = () => timeoutMs - (Date.now() - beginn);

		if (stoeren) {
			if (this.offline) throw new Netzfehler('offline');
			await schlafen(this.latenz());
			if (Math.random() < this.profil.verlust) {
				await schlafen(rest());
				throw new Netzfehler('timeout', false);
			}
		}

		const abbruch = new AbortController();
		const frist = setTimeout(() => abbruch.abort(), Math.max(1, rest()));
		let res: Response;
		let text: string;
		try {
			res = await fetch(`${this.basis}${pfad}`, {
				method: methode,
				headers: {
					...this.kopf,
					...(optionen.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
					...(optionen.token ? { Authorization: `Bearer ${optionen.token}` } : {})
				},
				body: optionen.body !== undefined ? JSON.stringify(optionen.body) : undefined,
				signal: abbruch.signal
			});
			text = await res.text();
		} catch (err) {
			if (abbruch.signal.aborted) throw new Netzfehler('timeout');
			throw new Netzfehler('verbindung');
		} finally {
			clearTimeout(frist);
		}

		if (stoeren) {
			await schlafen(this.latenz());
			if (this.offline) throw new Netzfehler('verbindung');
			if (Math.random() < this.profil.antwortVerloren) {
				await schlafen(rest());
				throw new Netzfehler('antwort_verloren');
			}
		}

		let daten: unknown = null;
		if (text) {
			try {
				daten = JSON.parse(text);
			} catch {
				daten = text;
			}
		}
		return { status: res.status, daten: daten as T, bytes: text.length };
	}

	/**
	 * Hält einen Live-Kanal offen wie `lib/sse.ts` in der App: Bei jedem
	 * (Wieder-)Verbinden ein `orders`-Ereignis, damit die Ansicht nachlädt;
	 * nach einem Abbruch neu verbinden mit wachsender Pause.
	 */
	async liveKanal(pfad: string, beiEreignis: (typ: string) => void, aktiv: () => boolean): Promise<void> {
		let versuche = 0;
		while (aktiv()) {
			if (this.offline) {
				await schlafen(1000);
				continue;
			}
			const abbruch = new AbortController();
			const wache = setInterval(() => {
				if (this.offline || !aktiv()) abbruch.abort();
			}, 500);
			try {
				const res = await fetch(`${this.basis}${pfad}`, { headers: this.kopf, signal: abbruch.signal });
				if (!res.ok || !res.body) throw new Error(`SSE ${res.status}`);
				versuche = 0;
				this.telemetrie?.live(true);
				beiEreignis('orders');
				const leser = res.body.getReader();
				const dekoder = new TextDecoder();
				let rest = '';
				for (;;) {
					const { value, done } = await leser.read();
					if (done) break;
					rest += dekoder.decode(value, { stream: true });
					let ende: number;
					while ((ende = rest.indexOf('\n\n')) >= 0) {
						const block = rest.slice(0, ende);
						rest = rest.slice(ende + 2);
						const daten = block
							.split('\n')
							.filter((z) => z.startsWith('data: '))
							.map((z) => z.slice(6))
							.join('');
						if (!daten || this.sseHaengt) continue;
						try {
							const ereignis = JSON.parse(daten) as { type?: string };
							if (ereignis.type) beiEreignis(ereignis.type);
						} catch {
							// Kaputter Block: ignorieren wie der Browser.
						}
					}
				}
			} catch {
				// Abbruch durch Funkloch oder Server weg: unten neu verbinden.
			} finally {
				clearInterval(wache);
			}
			this.telemetrie?.live(false);
			if (!aktiv()) return;
			// Dieselbe Pause wie lib/sse.ts (BACKOFF_BASE_MS/BACKOFF_MAX_MS).
			await schlafen(Math.min(1500 * 2 ** versuche, 20000));
			versuche++;
		}
	}
}
