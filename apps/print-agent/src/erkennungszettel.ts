/**
 * Der kurze Zettel für "Erkennen" (Verwaltung → Geräte): Er sagt, welche
 * Warteschlange zu dem Drucker gehört, aus dem er gerade herauskommt. Gebaut
 * im Agenten selbst, nicht am Server: Die Warteschlange ist ja noch keinem
 * Server-Drucker zugeordnet, es gibt also kein Bon-Layout, auf das man sich
 * stützen könnte.
 *
 * Bewusst nur ASCII und nur die ESC/POS-Befehle, die jeder Bondrucker kann:
 * Ein Zettel, der am unbekannten Gerät als Zeichensalat herauskommt, hilft
 * beim Erkennen nicht.
 */

const ESC = 0x1b;
const GS = 0x1d;

const UMLAUTE: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' };

/** Umlaute ausschreiben, alles andere außerhalb von ASCII durch "?" ersetzen. */
export function nurAscii(text: string): string {
	return text.replace(/[äöüÄÖÜß]/g, (z) => UMLAUTE[z]).replace(/[^\x20-\x7e]/g, '?');
}

/** Bricht lange Namen hart um -- Warteschlangennamen haben keine Leerzeichen, an denen man trennen könnte. */
export function umbrechen(text: string, breite: number): string[] {
	const zeilen: string[] = [];
	for (let i = 0; i < text.length; i += breite) zeilen.push(text.slice(i, i + breite));
	return zeilen.length > 0 ? zeilen : [''];
}

export interface Erkennungsangaben {
	queue: string;
	hostname: string;
	serial?: string | null;
	usbPort?: string | null;
	zeitpunkt: Date;
}

export function erkennungszettel(angaben: Erkennungsangaben): Buffer {
	const teile: Buffer[] = [];
	const befehl = (...bytes: number[]) => teile.push(Buffer.from(bytes));
	const zeile = (text: string) => teile.push(Buffer.from(`${nurAscii(text)}\n`, 'latin1'));

	befehl(ESC, 0x40); // zurücksetzen
	befehl(ESC, 0x61, 1); // mittig
	befehl(ESC, 0x45, 1); // fett
	zeile('PROSIT - Drucker erkennen');
	befehl(ESC, 0x45, 0);
	zeile('');
	zeile('Warteschlange:');
	// Doppelt hoch und breit -- das ist die Angabe, die man vergleichen will.
	// Bei doppelter Breite passen auf 80 mm noch 24 Zeichen.
	befehl(GS, 0x21, 0x11);
	for (const teil of umbrechen(nurAscii(angaben.queue), 24)) zeile(teil);
	befehl(GS, 0x21, 0x00);
	zeile('');
	befehl(ESC, 0x61, 0); // links
	if (angaben.serial) zeile(`Seriennummer: ${angaben.serial}`);
	if (angaben.usbPort) zeile(`USB-Anschluss: ${angaben.usbPort}`);
	zeile(`Rechner: ${angaben.hostname}`);
	zeile(`Zeit: ${angaben.zeitpunkt.toLocaleString('de-DE')}`);
	zeile('');
	zeile('Diesen Namen in der Verwaltung unter');
	zeile('Geraete als Ziel "os:<Name>" eintragen.');
	befehl(ESC, 0x64, 4); // vorschieben
	befehl(GS, 0x56, 66, 0); // schneiden (mit Vorschub)
	return Buffer.concat(teile);
}
