/**
 * Deutsche Texte der Oberfläche -- die QUELLE aller Übersetzungen.
 *
 * Wer einen Text hinzufügt, fügt ihn hier hinzu; `en.ts` ist mit dem Typ
 * `Texte` an diese Datei gebunden, und TypeScript meldet beim Bauen jeden
 * Schlüssel, der dort fehlt oder zu viel ist. Ein vergessener englischer Text
 * fällt damit beim Bauen auf, nicht erst, wenn eine Aushilfe davorsteht.
 *
 * Aufbau: flache Schlüssel, nach Bereich gegliedert ("anmeldung.…",
 * "station.…"). Ein Text mit Platzhaltern ist eine Funktion; ihre Parameter
 * sind damit ebenfalls typgeprüft, auch in der Übersetzung.
 */
export const de = {
	// ---------------------------------------------------------- Allgemein
	'allgemein.sprache': 'Sprache',

	// ------------------------------------------------ Persönliche Einstellungen
	'einstellungen.sprache.hinweis': 'Gilt für dich auf jedem Gerät, auf dem du dich anmeldest.',

	// ---------------------------------------------------- Bildschirmtastatur
	'tastatur.bezeichnung': 'Bildschirmtastatur',
	'tastatur.grossbuchstabe': 'Großbuchstabe',
	'tastatur.loeschen': 'Zeichen löschen',
	'tastatur.leerzeichen': 'Leerzeichen',
	'tastatur.fertig': 'Fertig',
	'tastatur.ausblenden': 'Tastatur ausblenden'
};

/**
 * Die Form, die jede Übersetzung erfüllen muss: dieselben Schlüssel, bei
 * Texten mit Platzhaltern dieselben Parameter.
 */
export type Texte = typeof de;
export type TextSchluessel = keyof Texte;
