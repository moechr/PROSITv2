import type { Sprache } from '../i18n/meldungen.js';

/**
 * Die festen Bestandteile eines Bons in beiden Bon-Sprachen (Migration 0050,
 * `bon_settings.language`). Produktnamen, Anmerkungen und alles, was jemand
 * selbst im Bon-Layout eingetragen hat, bleiben, wie sie eingetragen wurden.
 *
 * Die deutschen Texte sind exakt die bisherigen -- ein Fest, das nichts
 * umstellt, bekommt denselben Zettel wie vorher.
 */
const de = {
	anmerkung: (p: { text: string }) => `Anmerkung: ${p.text}`,
	bestellt: (p: { zeit: string }) => `bestellt ${p.zeit}`,
	gedruckt: (p: { zeit: string }) => `gedruckt ${p.zeit}`,
	abholung: (p: { station: string }) => `Abholung: ${p.station}`,
	summe: (p: { betrag: string }) => `Summe: ${p.betrag} EUR`,
	teile: (p: { anzahl: number }) => `${p.anzahl} Teile`,
	storno: '*** STORNO ***',
	nichtZubereiten: 'Diese Position NICHT zubereiten',
	storniert: '*** STORNIERT ***',
	alleAbholschein: 'Abholschein -- alle Positionen',
	direktverkauf: 'DIREKTVERKAUF',
	gastWartet: 'Gast wartet vor Ort',
	abholnummer: 'Abholnummer',
	bezahlt: 'bezahlt',
	testdruck: ' TESTDRUCK ',
	testdruckKeinAuftrag: 'Kein Auftrag - NICHT zubereiten,',
	testdruckNichtAusgeben: 'NICHT ausgeben.',
	testdruckDrucker: (p: { name: string }) => `Drucker: ${p.name}`,
	testdruckFuss: '** TESTDRUCK **'
};

type BonTexte = typeof de;

const en: BonTexte = {
	anmerkung: (p) => `Note: ${p.text}`,
	bestellt: (p) => `ordered ${p.zeit}`,
	gedruckt: (p) => `printed ${p.zeit}`,
	abholung: (p) => `Pickup: ${p.station}`,
	summe: (p) => `Total: ${p.betrag} EUR`,
	teile: (p) => `${p.anzahl} items`,
	storno: '*** VOID ***',
	nichtZubereiten: 'Do NOT prepare this item',
	storniert: '*** VOIDED ***',
	alleAbholschein: 'Pickup slip -- all items',
	direktverkauf: 'COUNTER SALE',
	gastWartet: 'Guest waiting on site',
	abholnummer: 'Pickup number',
	bezahlt: 'paid',
	testdruck: ' TEST PRINT ',
	testdruckKeinAuftrag: 'Not an order - do NOT prepare,',
	testdruckNichtAusgeben: 'do NOT hand out.',
	testdruckDrucker: (p) => `Printer: ${p.name}`,
	testdruckFuss: '** TEST PRINT **'
};

const TEXTE: Record<Sprache, BonTexte> = { de, en };

type Parameter<K extends keyof BonTexte> = BonTexte[K] extends (p: infer P) => string ? [P] : [];

export function bonText<K extends keyof BonTexte>(sprache: Sprache, schluessel: K, ...parameter: Parameter<K>): string {
	const eintrag = TEXTE[sprache][schluessel] as string | ((p: unknown) => string);
	return typeof eintrag === 'function' ? eintrag(parameter[0]) : eintrag;
}

/**
 * Zeitzone für alles, was auf dem Bon steht. Fest eingetragen statt der
 * Zeitzone des Prozesses: der Server läuft im Container (node:20-alpine, ohne
 * TZ) in UTC, die Bons zeigten dadurch im Winter eine Stunde, im Sommer zwei
 * Stunden zu wenig (gemeldet 2026-12-11). Die App im Browser rechnet in der
 * Zeit des Geräts -- das ist am Fest dieselbe.
 */
export const BON_ZEITZONE = 'Europe/Berlin';

/**
 * Datum + Uhrzeit auf dem Bon. Englisch als en-GB: 24-Stunden-Uhr und Tag vor
 * Monat, wie in der App (web: i18n gebietsschema()).
 */
export function bonDatum(sprache: Sprache, ts: Date | null): string {
	if (!ts) return '';
	return ts.toLocaleString(sprache === 'en' ? 'en-GB' : 'de-DE', {
		timeZone: BON_ZEITZONE,
		day: '2-digit',
		month: '2-digit',
		hour: '2-digit',
		minute: '2-digit'
	});
}

/** Kalendertag in der Bon-Zeitzone, z. B. "2026-12-11". */
function bonTag(ts: Date): string {
	return ts.toLocaleDateString('en-CA', { timeZone: BON_ZEITZONE });
}

/**
 * Tischnamen kommen fertig aus der Datenbank ("Tisch 5 · Stammtisch", erzeugte
 * Spalte `tables.display_name`). Übersetzt wird nur der feste Teil -- dieselbe
 * Regel wie in der App (web: i18n tischName()).
 */
export function bonTisch(sprache: Sprache, label: string): string {
	return sprache === 'en' ? label.replace(/\bTisch (\d+)/g, 'Table $1') : label;
}

/**
 * Nur die Uhrzeit, solange der Bon vom selben Tag ist wie `bezug` -- ein
 * Datum auf einem Arbeitsbon, der in derselben Minute gedruckt wird, ist
 * Papier ohne Nutzen. Liegt ein Tag dazwischen (Nachdruck am Folgetag eines
 * mehrtägigen Festes), kommt das Datum dazu, sonst wäre die Zeit mehrdeutig.
 */
export function bonUhrzeit(sprache: Sprache, ts: Date, bezug: Date): string {
	const gebiet = sprache === 'en' ? 'en-GB' : 'de-DE';
	const selberTag = bonTag(ts) === bonTag(bezug);
	return selberTag
		? ts.toLocaleTimeString(gebiet, { timeZone: BON_ZEITZONE, hour: '2-digit', minute: '2-digit' })
		: bonDatum(sprache, ts);
}
