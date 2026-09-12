import type { Texte } from './de';

/**
 * Englische Texte. Die Form ist an `de.ts` gebunden: Fehlt hier ein
 * Schlüssel oder steht einer zu viel, schlägt der Build fehl.
 *
 * Englisch für ein deutsches Fest -- also britische Schreibweise und
 * Begriffe, die eine Aushilfe ohne Deutschkenntnisse versteht, keine
 * wörtlichen Übertragungen.
 */
export const en: Texte = {
	// ---------------------------------------------------------- Allgemein
	'allgemein.sprache': 'Language',

	// ------------------------------------------------ Persönliche Einstellungen
	'einstellungen.sprache.hinweis': 'Applies to you on every device you sign in on.',

	// ---------------------------------------------------- Bildschirmtastatur
	'tastatur.bezeichnung': 'On-screen keyboard',
	'tastatur.grossbuchstabe': 'Shift',
	'tastatur.loeschen': 'Delete character',
	'tastatur.leerzeichen': 'Space',
	'tastatur.fertig': 'Done',
	'tastatur.ausblenden': 'Hide keyboard'
};
