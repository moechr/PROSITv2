import { browser } from '$app/environment';
import { session } from '$lib/session.svelte';
import { de, type TextSchluessel, type Texte } from './de';
import { en } from './en';
import { istSprache, type Sprache } from './sprache';

export { SPRACHEN, SPRACHNAMEN, type Sprache } from './sprache';

/**
 * Zweisprachigkeit der Oberfläche (hands-on gewünscht, 2026-09-12).
 *
 * **Welche Sprache gilt** -- in dieser Reihenfolge:
 * 1. die persönliche Wahl der angemeldeten Person (Migration 0049, gespeichert
 *    am Personal-Konto, gilt also auf jedem Gerät, auf dem sie sich anmeldet);
 * 2. die Wahl, die an DIESEM Gerät getroffen wurde (Umschalter auf der
 *    Anmeldeseite -- vor der Anmeldung gibt es noch keine Person);
 * 3. die Browsersprache des Geräts;
 * 4. Deutsch.
 *
 * So sieht eine englischsprachige Aushilfe Englisch, während die Küche
 * daneben bei Deutsch bleibt, und niemand muss dafür etwas einrichten außer
 * der Person selbst.
 *
 * **Warum ein eigenes Wörterbuch statt eines Pakets:** Das Projekt kommt mit
 * sehr wenig Fremdcode aus, die App muss offline laufen, und die eine
 * Eigenschaft, auf die es ankommt -- dass kein Text in einer Sprache fehlt --
 * prüft TypeScript über den Typ `Texte` ohnehin beim Bauen (siehe de.ts).
 */

const WOERTERBUECHER: Record<Sprache, Texte> = { de, en };
const GERAET_SCHLUESSEL = 'prosit-sprache-geraet';

/**
 * Die Browsersprache als Rückfall: die erste bevorzugte Sprache des Geräts,
 * die wir anbieten. Eine Liste wie ["fr-FR", "en-US"] ergibt also Englisch --
 * besser als Deutsch für jemanden, der Französisch als erste Wahl hat.
 * Passt nichts, gilt Deutsch.
 */
export function browserSprache(bevorzugt: readonly string[]): Sprache {
	for (const eintrag of bevorzugt) {
		const kurz = eintrag.toLowerCase().slice(0, 2);
		if (istSprache(kurz)) return kurz;
	}
	return 'de';
}

/** Die Rangfolge von oben, als reine Funktion prüfbar. */
export function wirksameSprache(person: Sprache | null, geraet: Sprache | null, browserWahl: Sprache): Sprache {
	return person ?? geraet ?? browserWahl;
}

function geraetesprachen(): readonly string[] {
	if (!browser) return [];
	return navigator.languages?.length ? navigator.languages : [navigator.language];
}

function ladeGeraetWahl(): Sprache | null {
	if (!browser) return null;
	try {
		const wert = localStorage.getItem(GERAET_SCHLUESSEL);
		return istSprache(wert) ? wert : null;
	} catch {
		return null;
	}
}

class I18n {
	/** Am Gerät getroffene Wahl (Anmeldeseite) -- unabhängig von jeder Person. */
	geraetWahl = $state<Sprache | null>(ladeGeraetWahl());

	sprache = $derived<Sprache>(wirksameSprache(session.language, this.geraetWahl, browserSprache(geraetesprachen())));

	setzeGeraetWahl(wert: Sprache) {
		this.geraetWahl = wert;
		try {
			localStorage.setItem(GERAET_SCHLUESSEL, wert);
		} catch {
			// Gesperrter Speicher -- dann gilt die Wahl eben nur bis zum Neuladen.
		}
	}
}

export const i18n = new I18n();

type Parameter<K extends TextSchluessel> = Texte[K] extends (p: infer P) => string ? [parameter: P] : [];

/**
 * Der Text zu einem Schlüssel in der gerade gültigen Sprache.
 *
 * Liest `i18n.sprache`, deshalb aktualisiert sich jede Stelle, die `t()` im
 * Markup aufruft, von selbst, sobald jemand die Sprache umstellt -- ohne
 * Neuladen und ohne dass die Komponente davon wissen muss.
 */
export function t<K extends TextSchluessel>(schluessel: K, ...parameter: Parameter<K>): string {
	const eintrag = WOERTERBUECHER[i18n.sprache][schluessel] as string | ((p: unknown) => string);
	return typeof eintrag === 'function' ? eintrag(parameter[0]) : eintrag;
}

/**
 * Sprachkennung für `Intl`/`toLocale…String`. Englisch als en-GB: 24-Stunden-
 * Uhr und Tag vor Monat, wie hierzulande -- en-US (12:30 PM, Monat zuerst)
 * wäre auf einem deutschen Fest eine zusätzliche Fehlerquelle.
 */
export function gebietsschema(sprache: Sprache = i18n.sprache): string {
	return sprache === 'en' ? 'en-GB' : 'de-DE';
}

export function uhrzeit(zeitpunkt: number | Date, mitSekunden = false): string {
	return new Date(zeitpunkt).toLocaleTimeString(gebietsschema(), {
		hour: '2-digit',
		minute: '2-digit',
		...(mitSekunden ? { second: '2-digit' } : {})
	});
}

export function datumUhrzeit(zeitpunkt: number | Date): string {
	return new Date(zeitpunkt).toLocaleString(gebietsschema(), {
		day: '2-digit',
		month: '2-digit',
		hour: '2-digit',
		minute: '2-digit'
	});
}

/**
 * Ein Betrag in Euro. Auf Deutsch bewusst genau so, wie die App ihn bisher
 * überall zeigt ("4.00 €") -- die Zweisprachigkeit soll an der deutschen
 * Oberfläche nichts verändern. Auf Englisch "€4.00", Minus vor dem Zeichen.
 */
export function betrag(euro: number, sprache: Sprache = i18n.sprache): string {
	if (sprache === 'en') return `${euro < 0 ? '-' : ''}€${Math.abs(euro).toFixed(2)}`;
	// Geschütztes Leerzeichen zwischen Betrag und Zeichen: nie auf zwei Zeilen
	// umbrechen (bisher stand dafür an vielen Stellen &nbsp; im Markup).
	return `${euro.toFixed(2)} €`;
}

/**
 * Ein Betrag rund ums Bargeld-Eintippen (Erhalten, Zu zahlen, Rückgeld). Auf
 * Deutsch dort seit jeher mit Komma ("4,00 €") -- so, wie man den Betrag
 * ausspricht und in den Ziffernblock tippt. Auf Englisch wie `betrag()`.
 * Nimmt auch den schon formatierten Text ("4.00") aus dem Ziffernblock.
 */
export function eingabeBetrag(euro: number | string, sprache: Sprache = i18n.sprache): string {
	const text = typeof euro === 'number' ? euro.toFixed(2) : euro;
	if (sprache === 'en') return text.startsWith('-') ? `-€${text.slice(1)}` : `€${text}`;
	return `${text.replace('.', ',')} €`;
}

/**
 * Tischnamen kommen fertig aus der Datenbank ("Tisch 5", "Tisch 5 · Stammtisch",
 * erzeugte Spalte `tables.display_name`) und stecken auch in gespeicherten
 * Bestellungen ("Festzelt - Tisch 5"). Übersetzt wird deshalb erst beim
 * Anzeigen, und nur der feste Teil: ein selbst vergebener Alias bleibt, wie
 * er eingetragen wurde -- genau wie Produkt- und Raumnamen.
 */
export function tischName(text: string, sprache: Sprache = i18n.sprache): string {
	return sprache === 'en' ? text.replace(/\bTisch (\d+)/g, 'Table $1') : text;
}
