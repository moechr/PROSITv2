/**
 * Die Logik der Kiosk-Bildschirmtastatur (siehe kiosk.svelte.ts für das Warum,
 * components/Bildschirmtastatur.svelte für die Oberfläche).
 *
 * Getrennt von der Komponente, damit sich das Einfügen ohne gerenderte Tasten
 * prüfen lässt -- genau dort sitzen die Stolperfallen: Cursorposition,
 * `maxlength`, Feldtypen ohne Auswahl-API, und dass Svelte eine Änderung nur
 * übernimmt, wenn ein `input`-Ereignis kommt.
 */

import type { Sprache } from './i18n/sprache';

export type Textfeld = HTMLInputElement | HTMLTextAreaElement;
/** buchstaben: QWERTZ mit Zahlenreihe; zeichen: Sonderzeichen; ziffern: Ziffernblock für PIN & Co. */
export type Anordnung = 'buchstaben' | 'zeichen' | 'ziffern';

/** Eingabefelder, in die man tippt. Checkbox, Datei, Farbe usw. brauchen keine Tastatur. */
const TIPP_TYPEN = new Set(['text', 'search', 'password', 'email', 'tel', 'url', 'number']);

/**
 * Braucht dieses Element die Bildschirmtastatur?
 *
 * `inputmode="none"` ist die übliche Ansage "hier bringe ich meine eigene
 * Eingabe mit" -- dann halten wir uns raus. Dasselbe gilt ausdrücklich für
 * `data-keine-bildschirmtastatur`.
 */
export function istTextfeld(el: EventTarget | null): el is Textfeld {
	if (!(el instanceof HTMLElement)) return false;
	if (el.dataset.keineBildschirmtastatur !== undefined) return false;
	if (el.getAttribute('inputmode') === 'none') return false;
	if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
	if (el instanceof HTMLInputElement) {
		return TIPP_TYPEN.has(el.type) && !el.readOnly && !el.disabled;
	}
	return false;
}

/**
 * Ziffernblock statt Buchstaben, wo das Feld Ziffern erwartet -- etwa die
 * PIN (`inputmode="numeric"`). Eine PIN auf einer QWERTZ-Tastatur zu suchen
 * wäre am Ausschank nur Zeitverlust.
 */
export function anordnungFuer(el: Textfeld): Anordnung {
	const modus = el.getAttribute('inputmode');
	if (modus === 'numeric' || modus === 'decimal' || modus === 'tel') return 'ziffern';
	if (el instanceof HTMLInputElement && (el.type === 'number' || el.type === 'tel')) return 'ziffern';
	return 'buchstaben';
}

/**
 * Deutsche Anordnung, mit Umlauten und ß -- auf einer Speisekarte und in
 * Namen kommen sie ständig vor. Kleinbuchstaben; die Umschalttaste macht
 * daraus Großbuchstaben.
 */
export const BUCHSTABEN_REIHEN: string[][] = [
	['q', 'w', 'e', 'r', 't', 'z', 'u', 'i', 'o', 'p', 'ü'],
	['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ö', 'ä'],
	['y', 'x', 'c', 'v', 'b', 'n', 'm', 'ß']
];

/**
 * Englisch: QWERTY, ohne Umlaute. Wer die Oberfläche auf Englisch benutzt,
 * kennt diese Anordnung -- auf einer deutschen Tastatur sucht er Y und Z an
 * der falschen Stelle.
 */
export const BUCHSTABEN_REIHEN_EN: string[][] = [
	['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
	['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
	['z', 'x', 'c', 'v', 'b', 'n', 'm']
];

export function buchstabenReihen(sprache: Sprache): string[][] {
	return sprache === 'en' ? BUCHSTABEN_REIHEN_EN : BUCHSTABEN_REIHEN;
}

/**
 * Zahlenreihe über den Buchstaben, wie auf einer echten Tastatur (hands-on
 * gewünscht, 2026-12-16: "die Zahlen wie im normalen Tastatur-Layout").
 * Mit Umschalt kommen dieselben Zeichen wie auf der jeweiligen echten
 * Tastatur -- deutsch !"§$%&/()=, englisch !@#$%^&*().
 */
export const ZAHLEN_REIHE = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
const ZAHLEN_UMSCHALT_DE = ['!', '"', '§', '$', '%', '&', '/', '(', ')', '='];
const ZAHLEN_UMSCHALT_EN = ['!', '@', '#', '$', '%', '^', '&', '*', '(', ')'];

export function zahlenUmschalt(sprache: Sprache): string[] {
	return sprache === 'en' ? ZAHLEN_UMSCHALT_EN : ZAHLEN_UMSCHALT_DE;
}

/**
 * Alle übrigen Zeichen einer echten Tastatur auf einer eigenen Ebene ("#+="),
 * damit auch E-Mail-Adressen, Drucker-Adressen und Passwörter am Kiosk
 * eingebbar sind. Was es schon auf der Buchstabenebene gibt (, . -), fehlt
 * hier nicht, damit man für ein Komma nicht zurückwechseln muss.
 */
export const SONDERZEICHEN_REIHEN: string[][] = [
	['@', '€', '#', '&', '*', '+', '=', '%', "'", '"'],
	['_', '/', '\\', ':', ';', '!', '?', '(', ')', '§'],
	['<', '>', '[', ']', '{', '}', '|', '~', '^', '$']
];

export const ZIFFERN_REIHEN: string[][] = [
	['1', '2', '3'],
	['4', '5', '6'],
	['7', '8', '9']
];

/**
 * Hat das Feld eine Auswahl-API? Für `number` und `email` wirft der Zugriff
 * auf `selectionStart` bzw. `setRangeText` -- die Browser führen dort keine
 * Cursorposition. Dann wird am Ende angefügt.
 */
function hatAuswahl(el: Textfeld): boolean {
	try {
		return el.selectionStart !== null;
	} catch {
		return false;
	}
}

/**
 * Meldet die Änderung so, als hätte jemand getippt. Ohne das `input`-Ereignis
 * steht der Text zwar im Feld, Sveltes `bind:value` erfährt aber nichts davon
 * -- der Anmeldeknopf bliebe gesperrt, obwohl die PIN sichtbar dasteht.
 */
function melden(el: Textfeld): void {
	el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Fügt Text an der Cursorposition ein und respektiert `maxlength`. */
export function einfuegen(el: Textfeld, text: string): void {
	const grenze = el.maxLength > 0 ? el.maxLength : Infinity;
	if (hatAuswahl(el)) {
		const start = el.selectionStart ?? el.value.length;
		const ende = el.selectionEnd ?? start;
		const platz = grenze - (el.value.length - (ende - start));
		if (platz <= 0) return;
		el.setRangeText(text.slice(0, platz), start, ende, 'end');
	} else {
		const platz = grenze - el.value.length;
		if (platz <= 0) return;
		el.value = el.value + text.slice(0, platz);
	}
	melden(el);
}

/** Löscht das Zeichen vor dem Cursor, bzw. eine markierte Stelle. */
export function loeschen(el: Textfeld): void {
	if (hatAuswahl(el)) {
		const start = el.selectionStart ?? el.value.length;
		const ende = el.selectionEnd ?? start;
		if (start !== ende) el.setRangeText('', start, ende, 'end');
		else if (start > 0) el.setRangeText('', start - 1, start, 'end');
		else return;
	} else {
		if (el.value.length === 0) return;
		el.value = el.value.slice(0, -1);
	}
	melden(el);
}

/**
 * Kam dieser Tastendruck von einer echten Tastatur? Dann klappt die
 * eingeblendete zu -- sie verdeckt sonst nur den Bildschirm (beim Einrichten
 * real so: an einem Server steckte ein Funkempfänger mit Tastatur).
 *
 * `isTrusted` trennt echte Tastendrücke von denen, die diese Tastatur selbst
 * auslöst (etwa das Enter hinter "Fertig"). Umschalt-, Strg- und ähnliche
 * Tasten allein zählen nicht: Die fallen auch beim bloßen Anfassen an.
 */
export function istEchterTastendruck(e: Pick<KeyboardEvent, 'isTrusted' | 'key'>): boolean {
	return e.isTrusted && (e.key.length === 1 || e.key === 'Backspace');
}
