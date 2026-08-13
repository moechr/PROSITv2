import { browser } from '$app/environment';

/**
 * Welche Rückerstattungen die Bedienung schon erledigt hat.
 *
 * Hintergrund (hands-on gewünscht, 2026-08-13): wird eine bereits bezahlte
 * Position storniert -- weil der Gast nach "ausverkauft" lieber gar nichts
 * mag --, muss jemand Geld zurückgeben. Der Server weiß, dass storniert und
 * bezahlt wurde; ob das Bargeld tatsächlich über den Tisch ging, weiß er
 * nicht, und es gibt dafür (bewusst, siehe "Kassenfunktionen" in
 * docs/architecture.md) keine Buchung.
 *
 * Deshalb hier ein reiner Merkzettel auf dem Gerät: die Liste offener
 * Rückgaben bleibt stehen, bis jemand sie abhakt. Kein Geldfluss, keine
 * Buchhaltung -- nur die Erinnerung, die sonst niemand hat.
 *
 * Bewusst gerätelokal: es ist die Bedienung, die das Geld in der Hand hat.
 * Ein serverseitiger "erstattet"-Vermerk wäre die genauere Lösung, braucht
 * aber ein Feld, das jemand auch pflegen muss.
 */

const STORAGE_KEY = 'prosit-refunds-done';

function lesen(): Set<string> {
	if (!browser) return new Set();
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return new Set();
		const gelesen = JSON.parse(raw) as unknown;
		return Array.isArray(gelesen) ? new Set(gelesen.filter((x): x is string => typeof x === 'string')) : new Set();
	} catch {
		return new Set();
	}
}

export function erledigteRueckerstattungen(): Set<string> {
	return lesen();
}

export function markiereRueckerstattungErledigt(lineId: string): Set<string> {
	const erledigt = lesen();
	erledigt.add(lineId);
	if (browser) {
		try {
			// Nur die letzten 200 -- die Liste wächst sonst über ein ganzes Fest
			// hinweg unbegrenzt, obwohl alte Einträge nie wieder gebraucht werden.
			localStorage.setItem(STORAGE_KEY, JSON.stringify([...erledigt].slice(-200)));
		} catch {
			// Speicher voll/gesperrt -- dann bleibt der Eintrag eben stehen.
		}
	}
	return erledigt;
}
