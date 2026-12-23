import { z } from 'zod';

/**
 * Annahme der Telemetrie-Pakete (docs/konzept-telemetrie.md).
 *
 * Oberste Regel: Der Betrieb geht vor. Annehmen heißt nur, in den Speicher
 * legen und sofort antworten -- keine Datenbank, kein Warten. Geschrieben wird
 * gebündelt (siehe schreiben.ts). Im Zweifel wird verworfen.
 *
 * Verloren geht dadurch nichts: Das Gerät behält jedes Paket, bis es hier als
 * gespeichert gemeldet wird, und fragt beim nächsten Senden danach. Was der
 * Server nicht (mehr) kennt, etwa nach einem Failover, schickt es noch einmal.
 */

/** Zeitstempel in ms, grob begrenzt -- sonst scheitert `to_timestamp` am ganzen Bündel. */
const zeitpunkt = z.number().int().min(1_600_000_000_000).max(4_000_000_000_000);

const paketSchema = z.object({
	id: z.string().uuid(),
	lauf: z.string().uuid(),
	art: z.enum(['zaehler', 'protokoll']),
	von: zeitpunkt,
	bis: zeitpunkt,
	name: z.string().max(80).nullish(),
	rolle: z.string().max(40).nullish(),
	person: z.string().max(80).nullish(),
	daten: z.record(z.string(), z.unknown())
});

export const meldungSchema = z.object({
	deviceId: z.string().min(1).max(64),
	/** Einzeln geprüft: Ein kaputtes Paket darf die übrigen nicht aufhalten. */
	pakete: z.array(z.unknown()).max(20),
	/** Schon gesendete Pakete, deren Speicherung das Gerät noch nicht bestätigt bekam. */
	fragen: z.array(z.string().uuid()).max(100)
});

export type Meldung = z.infer<typeof meldungSchema>;

export interface WartendesPaket extends z.infer<typeof paketSchema> {
	deviceId: string;
	eingetroffen: number;
}

export interface Antwort {
	/** Darf das Gerät löschen: gespeichert oder endgültig unbrauchbar. */
	erledigt: string[];
	/** Liegt hier noch im Speicher: behalten, aber nicht noch einmal schicken. */
	offen: string[];
}

const MAX_WARTEND = 3000;
const MAX_WARTEND_BYTES = 8 * 1024 * 1024;
/** So lange merkt sich der Server gespeicherte Nummern. Normal ist die Rückfrage nach 5 Minuten da. */
const GEMERKT_MS = 2 * 60 * 60 * 1000;
const MAX_MELDUNGEN_JE_MINUTE = 10;
const MAX_GERAETE_JE_MINUTE = 500;

/**
 * Was Postgres in jsonb nicht annimmt: das Nullzeichen und halbe
 * Ersatzzeichenpaare (ein mitten durchgeschnittenes Emoji). Ein einziges
 * solches Paket ließe sonst das ganze Bündel scheitern.
 */
const UNSPEICHERBAR = /\\u0000|\\ud[89a-f][0-9a-f]{2}/i;

export class TelemetrieAnnahme {
	private wartend = new Map<string, { paket: WartendesPaket; bytes: number }>();
	private wartendBytes = 0;
	private gespeichert = new Map<string, number>();
	private meldungen = new Map<string, number>();
	private minute = 0;

	/** `null` = zu viele Meldungen, bitte später. */
	annehmen(meldung: Meldung, jetzt = Date.now()): Antwort | null {
		if (!this.erlaubt(meldung.deviceId, jetzt)) return null;
		const erledigt: string[] = [];
		const offen: string[] = [];

		for (const roh of meldung.pakete) {
			const gelesen = paketSchema.safeParse(roh);
			if (!gelesen.success) {
				// Käme beim nächsten Mal genauso -- das Gerät soll es loswerden.
				const id = (roh as { id?: unknown } | null)?.id;
				if (typeof id === 'string') erledigt.push(id);
				continue;
			}
			const paket = gelesen.data;
			if (this.gespeichert.has(paket.id)) {
				erledigt.push(paket.id);
				continue;
			}
			if (this.wartend.has(paket.id)) {
				offen.push(paket.id);
				continue;
			}
			const text = JSON.stringify(paket);
			if (UNSPEICHERBAR.test(text)) {
				erledigt.push(paket.id);
				continue;
			}
			// Voll: weder erledigt noch offen, das Gerät versucht es später wieder.
			if (this.wartend.size >= MAX_WARTEND || this.wartendBytes + text.length > MAX_WARTEND_BYTES) continue;
			this.wartend.set(paket.id, {
				paket: { ...paket, deviceId: meldung.deviceId, eingetroffen: jetzt },
				bytes: text.length
			});
			this.wartendBytes += text.length;
			offen.push(paket.id);
		}

		for (const id of meldung.fragen) {
			if (this.gespeichert.has(id)) erledigt.push(id);
			else if (this.wartend.has(id)) offen.push(id);
		}
		return { erledigt, offen };
	}

	/** Das nächste Bündel zum Schreiben. Bleibt liegen, bis `fertig` es bestätigt. */
	buendel(max = 500): WartendesPaket[] {
		const liste: WartendesPaket[] = [];
		for (const { paket } of this.wartend.values()) {
			if (liste.length >= max) break;
			liste.push(paket);
		}
		return liste;
	}

	fertig(ids: string[], jetzt = Date.now()): void {
		for (const id of ids) {
			this.entfernen(id);
			this.gespeichert.set(id, jetzt);
		}
		// Eingefügt wird zeitlich aufsteigend, also steht das Älteste vorn.
		for (const [id, um] of this.gespeichert) {
			if (jetzt - um <= GEMERKT_MS) break;
			this.gespeichert.delete(id);
		}
	}

	/** Ohne Merken: Das Gerät hat die Pakete noch und schickt sie bei Gelegenheit neu. */
	verwerfen(ids: string[]): void {
		for (const id of ids) this.entfernen(id);
	}

	get anzahlWartend(): number {
		return this.wartend.size;
	}

	/** Nur für Tests. */
	leeren(): void {
		this.wartend.clear();
		this.wartendBytes = 0;
		this.gespeichert.clear();
		this.meldungen.clear();
	}

	private entfernen(id: string): void {
		const eintrag = this.wartend.get(id);
		if (!eintrag) return;
		this.wartendBytes -= eintrag.bytes;
		this.wartend.delete(id);
	}

	private erlaubt(deviceId: string, jetzt: number): boolean {
		const minute = Math.floor(jetzt / 60_000);
		if (minute !== this.minute) {
			this.minute = minute;
			this.meldungen.clear();
		}
		const bisher = this.meldungen.get(deviceId) ?? 0;
		if (bisher >= MAX_MELDUNGEN_JE_MINUTE) return false;
		if (bisher === 0 && this.meldungen.size >= MAX_GERAETE_JE_MINUTE) return false;
		this.meldungen.set(deviceId, bisher + 1);
		return true;
	}
}

export const telemetrieAnnahme = new TelemetrieAnnahme();
