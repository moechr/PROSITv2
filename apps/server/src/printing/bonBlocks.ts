import type { Align, EscPosOp, Groesse, Schriftart, Unterstrichen } from './escpos.js';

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
	| 'leerzeile'
	| 'qr'
	| 'barcode';

export interface BonBlock {
	typ: BonBlockTyp;
	/**
	 * Nur für 'text': der Inhalt. Bei allen anderen kommt der Inhalt aus der
	 * Bestellung -- außer bei 'qr'/'barcode', wo ein hier eingetragener Text
	 * die Bon-Kennung ersetzt (etwa eine feste Adresse für die Speisekarte).
	 */
	text?: string;
	groesse: Groesse;
	fett: boolean;
	ausrichtung: Align;
	/**
	 * Die übrigen gängigen ESC/POS-Auszeichnungen (hands-on gewünscht,
	 * 2026-08-14: "es sollen sämtliche gängige escpos formatierungen möglich
	 * sein"). Alle optional, damit gespeicherte Listen von vorher unverändert
	 * weiterlaufen -- fehlt das Feld, ist die Auszeichnung aus.
	 */
	unterstrichen?: Unterstrichen;
	invers?: boolean;
	doppelt?: boolean;
	/** Schriftart nur für diesen Baustein; ohne Angabe gilt die des Bons. */
	schrift?: Schriftart;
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
	leerzeile: 'Leerzeile',
	qr: 'QR-Code',
	barcode: 'Strichcode'
};

/** Bausteine, die keinen eigenen Text und keine Schriftauszeichnung haben. */
export const OHNE_SCHRIFT = new Set<BonBlockTyp>(['linie', 'leerzeile', 'qr', 'barcode']);

export function blockAnlegen(typ: BonBlockTyp): BonBlock {
	// Vorgaben, die für den jeweiligen Baustein üblich sind -- wer einen
	// "Tisch" hinzufügt, will ihn fast immer groß und zentriert.
	if (typ === 'tisch') return { typ, groesse: 2, fett: true, ausrichtung: 'center' };
	if (typ === 'artikel') return { typ, groesse: 1, fett: true, ausrichtung: 'left' };
	if (typ === 'text') return { typ, text: '', groesse: 1, fett: false, ausrichtung: 'center' };
	// Codes stehen mittig: sie sind so breit wie sie sind, links geklebt sähe
	// das nach Versehen aus.
	if (typ === 'qr' || typ === 'barcode') return { typ, text: '', groesse: 1, fett: false, ausrichtung: 'center' };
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
	/** Reine Bon-Kennung ohne Beiwerk -- das, was ein QR- oder Strichcode verschlüsselt. */
	code: string;
}

/**
 * Übersetzt die Bausteinliste in ESC/POS-Anweisungen. Kennt keine Reihenfolge
 * und keine Regeln -- die stehen in der Liste. Genau deshalb sieht die
 * Vorschau im Editor aus wie das Papier: es ist derselbe Weg.
 */
export function bloeckeZuOps(
	bloecke: BonBlock[],
	daten: BlockDaten,
	linienbreite: number,
	/** Schriftart des Bons -- Bausteine ohne eigene Angabe fallen hierauf zurück. */
	grundschrift: Schriftart = 'a'
): EscPosOp[] {
	const ops: EscPosOp[] = [];
	let ausrichtung: Align = 'left';
	let schrift: Schriftart = grundschrift;

	/** Ausrichtung wechseln -- der Drucker behält sie bis zum nächsten Befehl. */
	function richteAus(ziel: Align) {
		if (ziel === ausrichtung) return;
		ops.push({ type: 'align', value: ziel });
		ausrichtung = ziel;
	}

	for (const block of bloecke) {
		if (block.typ === 'leerzeile') {
			ops.push({ type: 'feed', lines: 1 });
			continue;
		}
		if (block.typ === 'linie') {
			ops.push({ type: 'rule', breite: linienbreite });
			continue;
		}
		if (block.typ === 'qr' || block.typ === 'barcode') {
			// Ohne eigenen Text verschlüsselt der Code die Bon-Kennung -- das ist
			// der Fall, für den ein Code auf einem Bon überhaupt Sinn ergibt
			// (Abholschein einscannen statt Nummer abtippen).
			const inhalt = block.text || daten.code;
			if (!inhalt) continue;
			richteAus(block.ausrichtung);
			ops.push(
				block.typ === 'qr'
					? // Modulgröße an die eingestellte Größe gekoppelt: der Baustein
						// hat dieselbe Bedienung wie alle anderen, nur wirkt sie hier
						// auf die Kantenlänge.
						{ type: 'qr', data: inhalt, modul: block.groesse * 4 }
					: { type: 'barcode', data: inhalt, hoehe: block.groesse * 40 }
			);
			continue;
		}

		const inhalt = block.typ === 'text' ? (block.text ?? '') : daten[block.typ];
		// Leere Datenfelder fallen weg statt als Leerzeile zu erscheinen: ohne
		// Anmerkung soll da nichts stehen, auch keine Lücke.
		if (!inhalt) continue;

		richteAus(block.ausrichtung);

		const zielschrift = block.schrift ?? grundschrift;
		if (zielschrift !== schrift) {
			ops.push({ type: 'font', value: zielschrift });
			schrift = zielschrift;
		}

		// Jede Auszeichnung wird nach der Zeile wieder abgeschaltet: ein
		// Baustein darf nie auf den nächsten abfärben. Ein vergessenes
		// Zurücksetzen fällt sonst erst am Papier auf -- und dann invers.
		if (block.groesse !== 1) ops.push({ type: 'size', value: block.groesse });
		if (block.fett) ops.push({ type: 'bold', on: true });
		if (block.unterstrichen) ops.push({ type: 'underline', value: block.unterstrichen });
		if (block.invers) ops.push({ type: 'invert', on: true });
		if (block.doppelt) ops.push({ type: 'doubleStrike', on: true });

		ops.push({ type: 'text', value: inhalt });

		if (block.doppelt) ops.push({ type: 'doubleStrike', on: false });
		if (block.invers) ops.push({ type: 'invert', on: false });
		if (block.unterstrichen) ops.push({ type: 'underline', value: 0 });
		if (block.fett) ops.push({ type: 'bold', on: false });
		if (block.groesse !== 1) ops.push({ type: 'size', value: 1 });
	}

	richteAus('left');
	if (schrift !== grundschrift) ops.push({ type: 'font', value: grundschrift });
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
			ausrichtung: b.ausrichtung === 'center' ? 'center' : b.ausrichtung === 'right' ? 'right' : 'left',
			// Fehlt das Feld, ist die Auszeichnung aus -- gespeicherte Listen von
			// vor dieser Erweiterung drucken damit unverändert weiter.
			unterstrichen: b.unterstrichen === 2 ? 2 : b.unterstrichen === 1 ? 1 : 0,
			invers: b.invers === true,
			doppelt: b.doppelt === true,
			schrift: b.schrift === 'b' ? 'b' : b.schrift === 'a' ? 'a' : undefined
		}));
}
