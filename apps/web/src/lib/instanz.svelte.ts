import { browser } from '$app/environment';
import type { TextSchluessel } from '$lib/i18n/de';

/**
 * Übung, Demo, Entwicklung -- oder Festbetrieb? (Feedback Weihnachtsfeier
 * 2026-12-19: eine Bedienung hatte die Übungsinstanz als App auf dem Handy
 * und hat den ganzen Abend dorthin bestellt; in der Küche kam nichts an.)
 *
 * Der Server meldet es über `/health` (`instanz`, siehe
 * apps/server/src/instanz.ts; mitgelesen von haStatus.svelte.ts, keine
 * eigene Abfrage). `null` = Festbetrieb, keine Markierung.
 *
 * Im localStorage gespiegelt: Eine App, die ohne Verbindung startet, soll
 * die Markierung trotzdem sofort zeigen -- gerade die Übungs-App auf dem
 * Handy startet am Festplatz vielleicht ohne Internet und sähe sonst aus wie
 * die echte.
 */
export type InstanzArt = 'uebung' | 'demo' | 'entwicklung' | 'test';

const ARTEN: readonly InstanzArt[] = ['uebung', 'demo', 'entwicklung', 'test'];
const SPEICHER = 'prosit-instanz';

/** Kurzname für Streifen und Fenstertitel. */
export const INSTANZ_NAME: Record<InstanzArt, TextSchluessel> = {
	uebung: 'instanz.uebung',
	demo: 'instanz.demo',
	entwicklung: 'instanz.entwicklung',
	test: 'instanz.test'
};

/** Liest einen Wert vom Server oder aus dem Speicher -- alles Unbekannte ist "Festbetrieb". */
export function instanzAus(wert: unknown): InstanzArt | null {
	return typeof wert === 'string' && (ARTEN as readonly string[]).includes(wert) ? (wert as InstanzArt) : null;
}

class Instanz {
	art = $state<InstanzArt | null>(null);

	constructor() {
		if (!browser) return;
		try {
			this.art = instanzAus(localStorage.getItem(SPEICHER));
		} catch {
			// Speicher gesperrt -- dann eben erst nach der ersten Antwort.
		}
	}

	/** Antwort von `/health`. Ein älterer Server ohne das Feld gilt als Festbetrieb. */
	setzen(wert: unknown) {
		const art = instanzAus(wert);
		this.art = art;
		if (!browser) return;
		try {
			if (art) localStorage.setItem(SPEICHER, art);
			else localStorage.removeItem(SPEICHER);
		} catch {
			// s. o.
		}
	}
}

export const instanz = new Instanz();
