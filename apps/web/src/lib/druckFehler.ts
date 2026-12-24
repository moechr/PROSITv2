/**
 * Verständliche Erklärung zu einer rohen Druckfehlermeldung (Merkliste
 * "Bessere Fehlererklärungen bei Druckfehlern", 2026-12-16). Beispiel aus der
 * Verwaltung: "getaddrinfo ENOTFOUND prosit-print-C3F5BE.lan" sagt am Fest
 * niemandem etwas.
 *
 * Die rohe Meldung bleibt stehen (wer sie nachschlagen will, braucht sie
 * genau so), die Erklärung kommt dazu. Erkannt werden die Fehler, die der
 * Spooler (Netzwerk, Port 9100) und der Druck-Agent (USB über Windows/lp)
 * tatsächlich liefern. Unbekannte Meldungen bekommen keine Erklärung statt
 * einer geratenen.
 *
 * "Kein Papier" taucht hier bewusst nicht auf: Ein Bondrucker im Netz nimmt
 * die Daten auch ohne Papier an und meldet nichts zurück. Das fällt nur am
 * fehlenden Bon auf, nicht an einer Fehlermeldung.
 */
export type DruckFehlerArt =
	| 'nameUnbekannt'
	| 'abgelehnt'
	| 'zeitueberschreitung'
	| 'nichtErreichbar'
	| 'abgebrochen'
	| 'usbNichtGefunden'
	| 'usbFehler'
	| 'angehalten'
	| 'keinRecht'
	| 'stau';

const MUSTER: [RegExp, DruckFehlerArt][] = [
	[/ENOTFOUND|EAI_AGAIN|EAI_NONAME|getaddrinfo/i, 'nameUnbekannt'],
	[/ECONNREFUSED/i, 'abgelehnt'],
	[/ETIMEDOUT|Zeitüberschreitung|timed? ?out/i, 'zeitueberschreitung'],
	[/EHOSTUNREACH|ENETUNREACH|EHOSTDOWN|ENETDOWN/i, 'nichtErreichbar'],
	[/ECONNRESET|EPIPE|ECONNABORTED|socket hang up/i, 'abgebrochen'],
	[/Drucker nicht gefunden|does not exist|Unknown destination|unbekanntes Ziel/i, 'usbNichtGefunden'],
	// Vor "usbFehler": lp meldet eine angehaltene CUPS-Warteschlange ebenfalls mit "lp: ".
	[/not accepting jobs|nimmt keine Aufträge an|is disabled|ist deaktiviert/i, 'angehalten'],
	// Warteschlange am Gerät leeren: Aufträge, die nicht vom Agenten stammen, darf er nicht entfernen.
	[/Forbidden|not[- ]authori[sz]ed|permission denied|access is denied|Zugriff verweigert|EACCES|EPERM/i, 'keinRecht'],
	[/StartDocPrinter|StartPagePrinter|WritePrinter|lp: /i, 'usbFehler'],
	// Meldung aus queueWatch.ts des Druck-Agenten.
	[/stauen sich in der Warteschlange/i, 'stau']
];

export function druckFehlerArt(roh: string | null | undefined): DruckFehlerArt | null {
	if (!roh) return null;
	for (const [muster, art] of MUSTER) if (muster.test(roh)) return art;
	return null;
}
