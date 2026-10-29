/**
 * Sammelt, was die virtuellen Geräte messen, und rechnet es am Ende zu
 * Perzentilen zusammen. Jeder Wert behält seinen Zeitpunkt, damit die
 * Live-Anzeige nur die letzten Sekunden betrachten kann.
 */

import { perzentil } from '../src/routes/messwerte.js';

interface Reihe {
	werte: { t: number; ms: number }[];
	fehler: { t: number; art: string }[];
	bytes: number;
}

export interface Kennzahl {
	name: string;
	anzahl: number;
	fehler: number;
	fehlerArten: Record<string, number>;
	p50: number;
	p95: number;
	p99: number;
	max: number;
	/** Durchschnittliche Antwortgröße (nur bei Anfragen). */
	kb: number | null;
}

export class Messung {
	private reihen = new Map<string, Reihe>();
	private zaehler = new Map<string, number>();
	readonly beginn = Date.now();

	private reihe(name: string): Reihe {
		let r = this.reihen.get(name);
		if (!r) {
			r = { werte: [], fehler: [], bytes: 0 };
			this.reihen.set(name, r);
		}
		return r;
	}

	wert(name: string, ms: number, bytes = 0): void {
		const r = this.reihe(name);
		r.werte.push({ t: Date.now(), ms });
		r.bytes += bytes;
	}

	fehler(name: string, art: string): void {
		this.reihe(name).fehler.push({ t: Date.now(), art });
	}

	zaehle(name: string, n = 1): void {
		this.zaehler.set(name, (this.zaehler.get(name) ?? 0) + n);
	}

	zahl(name: string): number {
		return this.zaehler.get(name) ?? 0;
	}

	zaehlerstand(): Record<string, number> {
		return Object.fromEntries([...this.zaehler.entries()].sort(([a], [b]) => a.localeCompare(b)));
	}

	/** Kennzahlen der letzten `fensterMs`, für die Live-Anzeige. */
	fenster(name: string, fensterMs: number): { anzahl: number; fehler: number; p50: number; p95: number } {
		const ab = Date.now() - fensterMs;
		const r = this.reihen.get(name);
		const werte = (r?.werte ?? []).filter((w) => w.t >= ab).map((w) => w.ms);
		werte.sort((a, b) => a - b);
		return {
			anzahl: werte.length,
			fehler: (r?.fehler ?? []).filter((f) => f.t >= ab).length,
			p50: Math.round(perzentil(werte, 50)),
			p95: Math.round(perzentil(werte, 95))
		};
	}

	fensterAlle(fensterMs: number) {
		return [...this.reihen.keys()].sort().map((name) => ({ name, ...this.fenster(name, fensterMs) }));
	}

	kennzahlen(): Kennzahl[] {
		return [...this.reihen.entries()]
			.map(([name, r]) => {
				const ms = r.werte.map((w) => w.ms).sort((a, b) => a - b);
				const fehlerArten: Record<string, number> = {};
				for (const f of r.fehler) fehlerArten[f.art] = (fehlerArten[f.art] ?? 0) + 1;
				return {
					name,
					anzahl: ms.length,
					fehler: r.fehler.length,
					fehlerArten,
					p50: Math.round(perzentil(ms, 50)),
					p95: Math.round(perzentil(ms, 95)),
					p99: Math.round(perzentil(ms, 99)),
					max: Math.round(ms[ms.length - 1] ?? 0),
					kb: name.includes(' /') && ms.length > 0 ? Math.round(r.bytes / ms.length / 102.4) / 10 : null
				};
			})
			.sort((a, b) => a.name.localeCompare(b.name));
	}
}
