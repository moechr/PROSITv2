/**
 * Eine Berechnung für alle Geräte statt eine je Gerät.
 *
 * Jedes SSE-Ereignis lässt ALLE Geräte ihre Ansicht neu laden (Ebene 4). Bei
 * 30 Bedienungen kamen so auf eine Bestellung 30 Abrufe der Speisekarte und
 * 30 der Tischübersicht, jeder mit eigener Datenbankrunde -- im Lasttest
 * (2026-10-29) der Engpass, lange bevor die Bestellungen selbst ins Gewicht
 * fielen. Die Antworten sind für alle Geräte gleich; also wird einmal
 * gerechnet und das Ergebnis geteilt:
 *
 * - **Gleichzeitige Abrufe** warten auf dieselbe laufende Berechnung.
 * - **Spätere Abrufe** bekommen das Ergebnis, bis das nächste Ereignis kommt
 *   (`verwerfen()` aus `events/bus.ts`) oder `maxAlterMs` um ist. Die Frist
 *   fängt ab, was sich ohne Ereignis ändert -- etwa geschätzte Wartezeiten.
 * - **Eine Berechnung, die vor dem Ereignis begann**, wird nicht gemerkt: Sie
 *   kann den Stand vor dem Commit gelesen haben. Wer nach dem Ereignis fragt,
 *   löst eine neue aus.
 *
 * Nur für Antworten, die nicht von der Anfrage abhängen (kein Token, keine
 * Sprache, keine Person). Und nur im Speicher dieses Prozesses -- im
 * HA-Betrieb bedient ohnehin nur der aktive Knoten Anfragen.
 */

interface Eintrag {
	stand: number;
	bis: number;
	wert?: unknown;
	laufend?: Promise<unknown>;
}

/**
 * Längstens so alt wird eine geteilte Antwort, auch ohne Ereignis. Kurz genug,
 * dass sich die geschätzten Wartezeiten in der Speisekarte nicht merklich
 * verspäten; lang genug, um eine Welle von Abrufen abzufangen.
 */
export const GETEILT_MAX_ALTER_MS = 5000;

const eintraege = new Map<string, Eintrag>();
let stand = 0;

/** Alles Gemerkte gilt ab jetzt als veraltet. */
export function verwerfen(): void {
	stand++;
	eintraege.clear();
}

export async function geteilt<T>(schluessel: string, maxAlterMs: number, berechnen: () => Promise<T>): Promise<T> {
	const eintrag = eintraege.get(schluessel);
	if (eintrag && eintrag.stand === stand) {
		if ('wert' in eintrag && Date.now() < eintrag.bis) return eintrag.wert as T;
		if (eintrag.laufend) return eintrag.laufend as Promise<T>;
	}

	const meinStand = stand;
	const laufend = berechnen();
	eintraege.set(schluessel, { stand: meinStand, bis: 0, laufend });
	try {
		const wert = await laufend;
		if (stand === meinStand && eintraege.get(schluessel)?.laufend === laufend) {
			eintraege.set(schluessel, { stand: meinStand, bis: Date.now() + maxAlterMs, wert });
		}
		return wert;
	} catch (err) {
		if (eintraege.get(schluessel)?.laufend === laufend) eintraege.delete(schluessel);
		throw err;
	}
}
