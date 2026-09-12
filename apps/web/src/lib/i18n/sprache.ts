/**
 * Die Sprachen der Oberfläche (hands-on gewünscht, 2026-09-12: "lass uns die
 * anwendung nun zweisprachig machen - auch englisch soll möglich sein").
 *
 * Eigene Datei, damit `session.svelte.ts` den Typ benutzen kann, ohne das
 * Wörterbuch zu importieren -- das Wörterbuch liest seinerseits die Session
 * (persönliche Wahl), und ein Kreis aus beiden wäre ein Ladereihenfolge-Fehler,
 * der erst zur Laufzeit auffällt.
 */
export type Sprache = 'de' | 'en';

export const SPRACHEN: readonly Sprache[] = ['de', 'en'];

/**
 * Jede Sprache in ihrer eigenen Schreibweise -- in der Auswahl steht "English",
 * nicht "Englisch". Wer kein Deutsch liest, muss seine Sprache trotzdem finden.
 */
export const SPRACHNAMEN: Record<Sprache, string> = { de: 'Deutsch', en: 'English' };

export function istSprache(wert: unknown): wert is Sprache {
	return wert === 'de' || wert === 'en';
}
