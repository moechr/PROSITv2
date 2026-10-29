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
 * - **Eine Berechnung, die vor dem Ereignis begann**, wird nicht gemerkt und
 *   nicht an spätere Abrufe weitergegeben: Sie kann den Stand vor dem Commit
 *   gelesen haben.
 * - **Höchstens eine Berechnung je Antwort läuft, eine weitere wartet.** Wer
 *   nach einem Ereignis fragt, während noch eine Berechnung von vorher läuft,
 *   wartet sie ab; danach wird genau einmal neu gerechnet, für alle, die bis
 *   dahin gefragt haben. Ohne das liefen unter Dauerfeuer (Ereignisse schneller,
 *   als eine Berechnung dauert) wieder viele parallel -- im Langlauf
 *   (2026-10-29) lief der Pool genau so voll.
 *
 * Nur für Antworten, die nicht von der Anfrage abhängen (kein Token, keine
 * Sprache, keine Person). Und nur im Speicher dieses Prozesses -- im
 * HA-Betrieb bedient ohnehin nur der aktive Knoten Anfragen.
 */

interface Eintrag {
	/** Gemerktes Ergebnis und der Stand, zu dem es gilt. */
	gemerkt: { stand: number; bis: number; wert: unknown } | null;
	/** Die gerade laufende Berechnung und der Stand, zu dem sie begann. */
	laufend: { stand: number; ergebnis: Promise<unknown> } | null;
	/** Die eine Berechnung, die nach der laufenden für alle Neueren folgt. */
	folgend: Promise<unknown> | null;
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
	for (const eintrag of eintraege.values()) eintrag.gemerkt = null;
}

/** Nur für Tests: alles vergessen, auch laufende Berechnungen. */
export function zuruecksetzen(): void {
	stand++;
	eintraege.clear();
}

function starten<T>(eintrag: Eintrag, maxAlterMs: number, berechnen: () => Promise<T>): Promise<T> {
	const meinStand = stand;
	const ergebnis = berechnen();
	eintrag.laufend = { stand: meinStand, ergebnis };
	ergebnis.then(
		(wert) => {
			if (eintrag.laufend?.ergebnis === ergebnis) eintrag.laufend = null;
			if (stand === meinStand) eintrag.gemerkt = { stand: meinStand, bis: Date.now() + maxAlterMs, wert };
		},
		() => {
			if (eintrag.laufend?.ergebnis === ergebnis) eintrag.laufend = null;
		}
	);
	return ergebnis;
}

export async function geteilt<T>(schluessel: string, maxAlterMs: number, berechnen: () => Promise<T>): Promise<T> {
	let eintrag = eintraege.get(schluessel);
	if (!eintrag) {
		eintrag = { gemerkt: null, laufend: null, folgend: null };
		eintraege.set(schluessel, eintrag);
	}
	const e = eintrag;

	if (e.gemerkt && e.gemerkt.stand === stand && Date.now() < e.gemerkt.bis) return e.gemerkt.wert as T;
	if (e.laufend && e.laufend.stand === stand) return e.laufend.ergebnis as Promise<T>;
	if (e.laufend) {
		// Eine Berechnung von vor dem letzten Ereignis läuft noch: nicht daneben
		// eine zweite starten, sondern danach genau eine für alle Neueren.
		e.folgend ??= e.laufend.ergebnis
			.catch(() => undefined)
			.then(() => {
				e.folgend = null;
				return starten(e, maxAlterMs, berechnen);
			});
		return e.folgend as Promise<T>;
	}
	return starten(e, maxAlterMs, berechnen);
}
