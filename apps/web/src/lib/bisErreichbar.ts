/**
 * Fragt so lange erneut, bis der Server antwortet -- aber NUR bei "nicht
 * erreichbar". Eine klare Antwort ("dieses Gerät hat keine Zuordnung") ist
 * ein Ergebnis und wird nicht wiederholt, sonst fragte jedes Handy ohne
 * Zuordnung ewig nach.
 *
 * **Warum** (Funktionstest 2026-12-15): Ein Kiosk, der startet, bevor der
 * Server antwortet, bekam für Gerätezuordnung und Auto-Anmeldung nur EINEN
 * Versuch. Kam der Server Sekunden später, blieb das Gerät auf der
 * Anmeldeseite stehen -- ohne Tastatur kommt dort niemand weiter. Dasselbe
 * Muster nutzt das Nachladen der Personalliste (+page.svelte).
 *
 * Der Abstand wächst bis `groessterAbstandMs`, damit ein dauerhaft fehlender
 * Server die Geräte nicht mit Anfragen zuschüttet, und nach `maxDauerMs`
 * wird aufgegeben (dann bleibt die Auswahl von Hand).
 */
export interface Versuchsergebnis<T> {
	/** false = Netz oder Server nicht erreichbar (Wiederholen lohnt), true = Antwort erhalten. */
	erreichbar: boolean;
	wert: T;
}

export interface WiederholOptionen {
	ersterAbstandMs?: number;
	groessterAbstandMs?: number;
	maxDauerMs?: number;
	/** Wird vor jedem weiteren Versuch gefragt, z. B. "Seite ist weg" oder "inzwischen angemeldet". */
	abbrechen?: () => boolean;
	/** Nur für Tests. */
	warte?: (ms: number) => Promise<void>;
}

export async function bisErreichbar<T>(
	versuch: () => Promise<Versuchsergebnis<T>>,
	{
		ersterAbstandMs = 2000,
		groessterAbstandMs = 15000,
		maxDauerMs = 10 * 60_000,
		abbrechen = () => false,
		warte = (ms) => new Promise((r) => setTimeout(r, ms))
	}: WiederholOptionen = {}
): Promise<T | null> {
	let abstand = ersterAbstandMs;
	let vergangen = 0;
	for (;;) {
		const ergebnis = await versuch();
		if (ergebnis.erreichbar) return ergebnis.wert;
		if (vergangen >= maxDauerMs || abbrechen()) return null;
		await warte(abstand);
		vergangen += abstand;
		if (abbrechen()) return null;
		abstand = Math.min(abstand * 2, groessterAbstandMs);
	}
}
