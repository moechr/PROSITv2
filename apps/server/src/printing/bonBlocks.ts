import type { Align, EscPosOp, Groesse } from './escpos.js';

/**
 * Der Bon als **Bausteinliste** statt als feste Reihenfolge mit Schaltern
 * (hands-on gewünscht, 2026-08-13: "beim bon editor denke ich eher an ein
 * fenster bei dem ich die einzelnen bausteine zusammenklicken kann und dann
 * eine vorschau gezeigt wird, wie der fertige bon aussieht").
 *
 * Vorher gab es eine fest verdrahtete Abfolge und ein paar An/Aus-Schalter
 * dazu. Damit ließ sich nur wegnehmen, was jemand vorgesehen hatte -- nicht
 * umstellen, nicht doppelt verwenden, nicht neu zusammensetzen.
 *
 * Ein Baustein ist entweder ein **Datenfeld** (Tisch, Artikel, Preis …) oder
 * **freier Text** oder ein **Trenner**. Jeder trägt seine eigene Darstellung:
 * Größe, Fettschrift, Ausrichtung -- genau das, was ESC/POS pro Zeile kann.
 *
 * Bewusst NICHT als Baustein: die Storno-Kennzeichnung. Sie steht immer ganz
 * oben und ganz unten auf einem Widerruf, und zwar unabhängig davon, was
 * jemand hier zusammengeklickt hat -- ein versehentlich entfernter
 * Storno-Hinweis wäre ein Zettel, der wie ein Arbeitsauftrag aussieht (siehe
 * renderTicket.ts).
 */

export type BonBlockTyp =
	| 'text'
	| 'tisch'
	| 'artikel'
	| 'anmerkung'
	| 'preis'
	| 'kennung'
	| 'bedienung'
	| 'bestellzeit'
	| 'druckzeit'
	| 'linie'
	| 'leerzeile';

export interface BonBlock {
	typ: BonBlockTyp;
	/** Nur für 'text': der Inhalt. Bei allen anderen kommt der Inhalt aus der Bestellung. */
	text?: string;
	groesse: Groesse;
	fett: boolean;
	ausrichtung: Align;
}

/** Anzeigename und Kurzerklärung -- der Editor zeigt beides, der Server kennt die Wahrheit. */
export const BLOCK_LABELS: Record<BonBlockTyp, string> = {
	text: 'Freier Text',
	tisch: 'Tisch / Bon-Nummer',
	artikel: 'Artikel',
	anmerkung: 'Anmerkung',
	preis: 'Preis',
	kennung: 'Kennung (#A3F2 · Bedienung)',
	bedienung: 'Bedienung allein',
	bestellzeit: 'Bestellzeit',
	druckzeit: 'Druckzeit',
	linie: 'Trennlinie',
	leerzeile: 'Leerzeile'
};

export function blockAnlegen(typ: BonBlockTyp): BonBlock {
	// Vorgaben, die für den jeweiligen Baustein üblich sind -- wer einen
	// "Tisch" hinzufügt, will ihn fast immer groß und zentriert.
	if (typ === 'tisch') return { typ, groesse: 2, fett: true, ausrichtung: 'center' };
	if (typ === 'artikel') return { typ, groesse: 1, fett: true, ausrichtung: 'left' };
	if (typ === 'text') return { typ, text: '', groesse: 1, fett: false, ausrichtung: 'center' };
	return { typ, groesse: 1, fett: false, ausrichtung: 'left' };
}

/**
 * Der Bon, wie er vor dem Baukasten fest verdrahtet war -- als Bausteinliste
 * ausgeschrieben. Das ist zugleich die Vorgabe für Feste, die nie etwas
 * umstellen: ein Update darf das Papier nicht verändern.
 */
export function standardBloecke(kopfText: string, fussText: string): BonBlock[] {
	const bloecke: BonBlock[] = [];
	if (kopfText) bloecke.push({ typ: 'text', text: kopfText, groesse: 1, fett: true, ausrichtung: 'center' });
	bloecke.push(
		{ typ: 'tisch', groesse: 2, fett: true, ausrichtung: 'center' },
		{ typ: 'linie', groesse: 1, fett: false, ausrichtung: 'left' },
		{ typ: 'artikel', groesse: 1, fett: true, ausrichtung: 'left' },
		{ typ: 'anmerkung', groesse: 1, fett: false, ausrichtung: 'left' },
		{ typ: 'preis', groesse: 1, fett: false, ausrichtung: 'left' },
		{ typ: 'kennung', groesse: 1, fett: false, ausrichtung: 'left' },
		{ typ: 'bestellzeit', groesse: 1, fett: false, ausrichtung: 'left' },
		{ typ: 'druckzeit', groesse: 1, fett: false, ausrichtung: 'left' }
	);
	if (fussText) {
		bloecke.push(
			{ typ: 'linie', groesse: 1, fett: false, ausrichtung: 'left' },
			{ typ: 'text', text: fussText, groesse: 1, fett: false, ausrichtung: 'center' }
		);
	}
	return bloecke;
}

/** Inhalt eines Bausteins -- `null` heißt "diese Zeile entfällt" (z. B. keine Anmerkung vorhanden). */
export interface BlockDaten {
	tisch: string;
	artikel: string;
	anmerkung: string | null;
	preis: string;
	kennung: string;
	bedienung: string | null;
	bestellzeit: string;
	druckzeit: string;
}

/**
 * Übersetzt die Bausteinliste in ESC/POS-Anweisungen. Kennt keine Reihenfolge
 * und keine Regeln -- die stehen in der Liste. Genau deshalb sieht die
 * Vorschau im Editor aus wie das Papier: es ist derselbe Weg.
 */
export function bloeckeZuOps(bloecke: BonBlock[], daten: BlockDaten, linienbreite: number): EscPosOp[] {
	const ops: EscPosOp[] = [];
	let ausrichtung: Align = 'left';

	for (const block of bloecke) {
		if (block.typ === 'leerzeile') {
			ops.push({ type: 'feed', lines: 1 });
			continue;
		}
		if (block.typ === 'linie') {
			ops.push({ type: 'rule', breite: linienbreite });
			continue;
		}

		const inhalt = block.typ === 'text' ? (block.text ?? '') : daten[block.typ];
		// Leere Datenfelder fallen weg statt als Leerzeile zu erscheinen: ohne
		// Anmerkung soll da nichts stehen, auch keine Lücke.
		if (!inhalt) continue;

		if (block.ausrichtung !== ausrichtung) {
			ops.push({ type: 'align', value: block.ausrichtung });
			ausrichtung = block.ausrichtung;
		}
		if (block.groesse !== 1) ops.push({ type: 'size', value: block.groesse });
		if (block.fett) ops.push({ type: 'bold', on: true });
		ops.push({ type: 'text', value: inhalt });
		if (block.fett) ops.push({ type: 'bold', on: false });
		if (block.groesse !== 1) ops.push({ type: 'size', value: 1 });
	}

	if (ausrichtung !== 'left') ops.push({ type: 'align', value: 'left' });
	return ops;
}

/** Prüft eine aus JSON gelesene Liste -- alles Unbekannte fliegt raus, statt den Druck zu sprengen. */
export function bloeckeLesen(wert: unknown): BonBlock[] {
	if (!Array.isArray(wert)) return [];
	const erlaubt = new Set(Object.keys(BLOCK_LABELS));
	return wert
		.filter((b): b is Record<string, unknown> => typeof b === 'object' && b !== null)
		.filter((b) => typeof b.typ === 'string' && erlaubt.has(b.typ))
		.map((b) => ({
			typ: b.typ as BonBlockTyp,
			text: typeof b.text === 'string' ? b.text : undefined,
			groesse: b.groesse === 3 ? 3 : b.groesse === 2 ? 2 : 1,
			fett: b.fett === true,
			ausrichtung: b.ausrichtung === 'center' ? 'center' : b.ausrichtung === 'right' ? 'right' : 'left'
		}));
}
