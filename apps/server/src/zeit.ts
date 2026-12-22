/**
 * Uhrzeiten, die Menschen lesen, in der Zeitzone der Feste.
 *
 * Der Server läuft im Container ohne TZ, also in UTC. `toISOString()` und
 * Co. liefern dann im Winter eine, im Sommer zwei Stunden zu wenig. Die Bons
 * rechnen schon seit 6a0ece1 in Europe/Berlin (bonTexte.ts). Gemeldet
 * 2026-12-16 für die Login-Maske, bei der Suche danach fielen auch
 * Sicherungs-Dateinamen, CSV-Export und Aktionsprotokoll auf.
 *
 * Maschinenlesbare Felder (Export-JSON, API-Antworten) bleiben bewusst ISO
 * mit "Z": Die rechnet jeder Leser selbst um.
 */
export const FEST_ZEITZONE = 'Europe/Berlin';

const format = new Intl.DateTimeFormat('de-DE', {
	timeZone: FEST_ZEITZONE,
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit',
	second: '2-digit',
	hourCycle: 'h23'
});

function teile(d: Date): Record<string, string> {
	return Object.fromEntries(format.formatToParts(d).map((t) => [t.type, t.value]));
}

/** "2026-12-16" */
export function ortsDatum(d: Date = new Date()): string {
	const t = teile(d);
	return `${t.year}-${t.month}-${t.day}`;
}

/** "2026-12-16 16:52:03" -- Excel erkennt das als Datum und Uhrzeit. */
export function ortsZeit(d: Date = new Date()): string {
	const t = teile(d);
	return `${t.year}-${t.month}-${t.day} ${t.hour}:${t.minute}:${t.second}`;
}

/** "2026-12-16_16-52-03" -- für Dateinamen (Doppelpunkt ist unter Windows verboten). */
export function ortsZeitDateiname(d: Date = new Date()): string {
	const t = teile(d);
	return `${t.year}-${t.month}-${t.day}_${t.hour}-${t.minute}-${t.second}`;
}
