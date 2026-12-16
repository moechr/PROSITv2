/**
 * Reine Wort-/Buchstabenlogik der Produktauswahl-Schnellsuche (Migration
 * 0045, hands-on gewünscht 2026-09-02 -- Herleitung siehe
 * ProduktSchnellsuche.svelte, die DOM-Bindung um diese Funktionen herum).
 * Bewusst als eigenes, testbares Modul statt inline in der Komponente --
 * gleiches Muster wie gridFit.ts/graceHold.ts/swipeTabs.ts: die DOM-Schicht
 * bleibt eine dünne Bindung um reine, einzeln testbare Funktionen.
 */

/*
 * Keine Umlaut-Tasten (2026-12-16): Mit Ü, Ö, Ä hatte die QWERTZ-Reihe bis
 * zu elf Tasten und brach um, die Umlaute landeten einzeln in einer eigenen
 * Zeile. Stattdessen zählen Ä, Ö, Ü beim Suchen als A, O, U und ß als SS --
 * "WU" findet "Würstchen" --, und ausgeschriebene Umlaute ("Wuerstchen")
 * werden genauso gefunden. Siehe woerter().
 */
export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
export const QWERTZ_ROWS = ['QWERTZUIOP'.split(''), 'ASDFGHJKL'.split(''), 'YXCVBNM'.split('')];

/** Auf diesen Tasten steht klein der Umlaut mit, den sie beim Suchen mit abdecken. */
export const UMLAUT_AUF: Record<string, string> = { A: 'Ä', O: 'Ö', U: 'Ü' };

/** Ä/Ö/Ü → A/O/U in einem schon großgeschriebenen Wort (ß ist dort bereits SS). */
function ohneUmlaute(wort: string): string {
	return wort.replace(/Ä/g, 'A').replace(/Ö/g, 'O').replace(/Ü/g, 'U');
}

/**
 * Die Formen, unter denen ein Wort gefunden wird: ohne Umlaute, und falls es
 * einen ausgeschriebenen Umlaut haben könnte (AE/OE/UE), zusätzlich mit A/O/U
 * an dessen Stelle. "WUERSTCHEN" wird so auch über "WUR" gefunden, "BAUER"
 * bleibt über "BAUE" findbar, weil die erste Form unverändert mitkommt.
 */
function formen(wort: string): string[] {
	const ohne = ohneUmlaute(wort);
	const zusammengezogen = ohne.replace(/([AOU])E/g, '$1');
	return zusammengezogen === ohne ? [ohne] : [ohne, zusammengezogen];
}

/**
 * Zerlegt einen Artikelnamen in seine "Wörter" -- ein Artikel "passt" zu
 * einer Eingabe, wenn EIN WORT im Namen damit beginnt, nicht nur der
 * Gesamtname. "sem" trifft so "Semmel" genauso wie "Currywurst mit Semmel",
 * ganz gleich, an welcher Stelle das Wort im Namen steht.
 *
 * Buchstaben, die direkt an eine Zahl angehängt sind (Mengenangaben wie
 * "0,5l"), zählen NICHT als eigenes Wort -- sonst würde z. B. "L" scheinbar
 * zu jedem 0,5-Liter-Getränk passen (im Mockup real aufgefallen: "L" fand
 * die Literangabe statt eines Artikels mit L). Ein Buchstabe zählt nur als
 * Wortanfang, wenn ihm keine Ziffer unmittelbar vorausgeht.
 */
export function woerter(name: string): string[] {
	const upper = name.toLocaleUpperCase('de');
	const treffer: string[] = [];
	const regex = /[A-ZÄÖÜ]+/g;
	let match: RegExpExecArray | null;
	while ((match = regex.exec(upper))) {
		const vorherigesZeichen = upper[match.index - 1];
		if (vorherigesZeichen && /[0-9]/.test(vorherigesZeichen)) continue;
		treffer.push(...formen(match[0]));
	}
	return treffer;
}

/** Passt mindestens eines der Wörter dieses Namens zum Präfix? Leerer Präfix passt immer. */
export function passtZuPraefix(woerterEinesNamens: string[], praefix: string): boolean {
	if (praefix === '') return true;
	return woerterEinesNamens.some((wort) => wort.startsWith(praefix));
}

/**
 * Buchstaben, die in KEINEM Wort irgendeines Artikels je vorkommen --
 * einmalig aus der Produktliste berechnet (nicht pro Tastendruck), damit sie
 * auf der Tastatur komplett fehlen können, ohne dass die Tastatur beim
 * Tippen ständig Tasten ein-/ausblendet (hands-on nachgeschärft: "sonst
 * springt das zu viel").
 */
export function vorkommendeBuchstaben(woerterListen: string[][]): Set<string> {
	return new Set(woerterListen.flat().flatMap((wort) => wort.split('')));
}

/**
 * Für jeden Buchstaben des Alphabets: gibt es mindestens einen Artikel, bei
 * dem (Präfix + dieser Buchstabe) noch der Anfang eines Wortes ist? Das
 * Ergebnis bestimmt, welche vorhandenen Tasten gerade antippbar sind (Rest
 * bleibt sichtbar, aber ausgegraut).
 */
export function aktivePraefixe(woerterListen: string[][], basis: string, alphabet: string[] = ALPHABET): Set<string> {
	const set = new Set<string>();
	for (const buchstabe of alphabet) {
		const kandidat = basis + buchstabe;
		if (woerterListen.some((woerterEinesNamens) => woerterEinesNamens.some((wort) => wort.startsWith(kandidat)))) {
			set.add(buchstabe);
		}
	}
	return set;
}

/**
 * Zerlegt den Namen in Wort-/Trenner-Segmente für die Hervorhebung des
 * Treffer-Worts -- kein `\b`-Regex, das kennt Umlaute in JS ohne
 * Zusatzaufwand nicht zuverlässig als Wortzeichen.
 */
export function segmente(name: string, praefix: string): { text: string; treffer: boolean }[] {
	if (!praefix) return [{ text: name, treffer: false }];
	return name
		.split(/([^A-Za-zÄÖÜäöüß]+)/)
		.filter((teil) => teil.length > 0)
		.map((teil) => ({ text: teil, treffer: woerter(teil).some((wort) => wort.startsWith(praefix)) }));
}
