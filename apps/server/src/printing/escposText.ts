/**
 * Macht beliebigen Text druckbar (hands-on gefragt, 2026-08-10: "wäre es
 * denkbar, dass du umlaute und andere kritische zeichen direkt umwandelst?
 * damit es auch am drucker kein problem ist?").
 *
 * Zwei getrennte Probleme, die hier beide gelöst werden:
 *
 * 1. **Nicht darstellbare Zeichen.** Bon-Texte sind frei eingebbar (Kopf-/
 *    Fußzeile, Produktnamen, Sonderwünsche). Ein Emoji, ein typografischer
 *    Gedankenstrich oder ein „✂" hat in KEINER ESC/POS-Zeichentabelle eine
 *    Entsprechung -- als latin1 kodiert werden daraus willkürliche Bytes,
 *    die der Drucker als Steuerzeichen oder Zufallsglyphen interpretiert.
 *    Das wird immer ersetzt, unabhängig von jeder Einstellung.
 *
 * 2. **Umlaute.** Die sind in WPC1252 zwar darstellbar (siehe `ESC t` in
 *    escpos.ts), aber nur, wenn das Gerät die Tabelle auch übernimmt. Ältere
 *    Modelle und solche mit fest eingestellten DIP-Schaltern tun das nicht.
 *    `asciiOnly` schreibt sie deshalb um (ä -> ae), was auf JEDEM Drucker
 *    funktioniert -- der sichere Weg, wenn auch der weniger hübsche.
 */

/** Umschrift für den `asciiOnly`-Weg -- bewusst die im Deutschen übliche. */
const TRANSLITERATION: Record<string, string> = {
	ä: 'ae',
	ö: 'oe',
	ü: 'ue',
	Ä: 'Ae',
	Ö: 'Oe',
	Ü: 'Ue',
	ß: 'ss',
	// Häufig in Speisekarten (Crème, Café, Jalapeño, Rosé …)
	é: 'e',
	è: 'e',
	ê: 'e',
	ë: 'e',
	á: 'a',
	à: 'a',
	â: 'a',
	å: 'a',
	í: 'i',
	ì: 'i',
	î: 'i',
	ó: 'o',
	ò: 'o',
	ô: 'o',
	ú: 'u',
	ù: 'u',
	û: 'u',
	ñ: 'n',
	ç: 'c',
	É: 'E',
	È: 'E',
	Á: 'A',
	À: 'A',
	Ó: 'O',
	Ñ: 'N',
	Ç: 'C',
	æ: 'ae',
	Æ: 'Ae',
	ø: 'oe',
	Ø: 'Oe'
};

/**
 * Zeichen, die es in WPC1252 nicht gibt, aber regelmäßig in kopierten Texten
 * auftauchen -- typografische Anführungszeichen, Gedankenstriche, Aufzählungs-
 * punkte. Werden immer ersetzt, sonst stünde dort Müll.
 */
const ALWAYS_REPLACE: Record<string, string> = {
	'–': '-', // Gedankenstrich
	'—': '-', // Geviertstrich
	'‘': "'",
	'’': "'",
	'‚': ',',
	'“': '"',
	'”': '"',
	'„': '"',
	'…': '...',
	' ': ' ', // geschütztes Leerzeichen
	'•': '*',
	// Trennzeichen aus renderTicket.ts ("#A3F2 · Christoph"). Ohne eigene Regel
	// würde daraus im ASCII-Weg ein "?" -- also ausgerechnet auf unserem
	// eigenen Bon ein Fehlerzeichen.
	'·': '-',
	'✅': '',
	'✂': '',
	'€': 'EUR' // steht in WPC1252 zwar auf 0x80, aber nicht jedes Gerät zeigt es
};

/** Alles, was WPC1252 abbilden kann (Latin-1-Bereich plus die üblichen Zusätze). */
function representableInCp1252(char: string): boolean {
	const code = char.codePointAt(0) ?? 0;
	// 0x20-0x7E = ASCII druckbar, 0xA0-0xFF = Latin-1-Ergänzung.
	return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff);
}

export interface SanitizeOptions {
	/**
	 * true = auch Umlaute/Akzente umschreiben (ä -> ae). Sicher auf jedem
	 * Gerät, unabhängig von der Zeichentabelle.
	 */
	asciiOnly: boolean;
}

/**
 * Ersetzt alles, was auf dem Drucker Ärger machen würde. Zeichen ohne
 * bekannte Entsprechung werden zu "?" -- sichtbar falsch ist besser als
 * unsichtbar weg, denn so fällt beim Korrekturlesen auf, dass da etwas
 * nicht gedruckt werden konnte.
 */
export function sanitizeForPrinter(text: string, options: SanitizeOptions): string {
	let result = '';
	// Über Codepunkte iterieren, nicht über UTF-16-Einheiten -- sonst würde
	// ein Emoji in zwei halbe Zeichen zerfallen und zweimal ersetzt.
	for (const char of text) {
		if (char === '\n' || char === '\t') {
			result += char;
			continue;
		}
		if (Object.hasOwn(ALWAYS_REPLACE, char)) {
			result += ALWAYS_REPLACE[char];
			continue;
		}
		if (options.asciiOnly && Object.hasOwn(TRANSLITERATION, char)) {
			result += TRANSLITERATION[char];
			continue;
		}
		if (options.asciiOnly) {
			// Im ASCII-Weg fliegt alles über 0x7E raus, auch wenn WPC1252 es
			// könnte -- genau das ist der Sinn der Einstellung.
			const code = char.codePointAt(0) ?? 0;
			result += code >= 0x20 && code <= 0x7e ? char : '?';
			continue;
		}
		result += representableInCp1252(char) ? char : (TRANSLITERATION[char] ?? '?');
	}
	return result;
}
