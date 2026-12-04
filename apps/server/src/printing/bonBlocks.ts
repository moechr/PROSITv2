import type { Align, EscPosOp, Groesse, Schriftart, Unterstrichen } from './escpos.js';
import type { Sprache } from '../i18n/meldungen.js';
import { bonText } from './bonTexte.js';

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
	| 'barcode'
	// Ab Migration 0048 (eigene Layouts für den Direktverkauf): Bausteine, die
	// erst auf einem Zettel mit MEHREREN Positionen oder mit einer bekannten
	// Abholstelle Sinn ergeben -- Sammelzettel und Abholschein. Auf einem
	// Tischbon bietet der Editor sie gar nicht erst an.
	| 'station'
	| 'positionen_preis'
	| 'summe'
	| 'anzahl'
	// Kennung, Bedienung und Uhrzeit in EINER Zeile ("#A3F2 · Anna · 19:42"),
	// das Datum nur, wenn der Bon nicht vom selben Tag ist -- der Fuß der
	// Kompakt-Vorlage (hands-on 2026-12-04: "die arbeitsbons papiersparend").
	| 'kurzinfo';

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
	/**
	 * Nur die Höhe wächst mit `groesse`, die Breite bleibt (hands-on
	 * 2026-12-04: "wichtiges groß"). Ein Artikel in doppelter Höhe ist auf
	 * Armlänge lesbar, bricht auf 58 mm aber erst nach 32 statt 16 Zeichen um.
	 */
	hoch?: boolean;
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
	barcode: 'Strichcode',
	station: 'Abholstelle (Abholung: Küche)',
	positionen_preis: 'Positionen mit Preis',
	summe: 'Summe',
	anzahl: 'Anzahl Teile',
	kurzinfo: 'Kurzinfo (#A3F2 · Bedienung · Uhrzeit)'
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
	if (typ === 'station') return { typ, groesse: 1, fett: true, ausrichtung: 'center' };
	if (typ === 'summe') return { typ, groesse: 1, fett: true, ausrichtung: 'left' };
	if (typ === 'kurzinfo') return { typ, groesse: 1, fett: false, ausrichtung: 'left', schrift: 'b' };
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

/**
 * Welche Vorlage ein Fest bekommt, solange niemand das Layout bearbeitet hat
 * (Migration 0053, `events.bon_vorgabe`). Bestehende Feste bleiben
 * 'klassisch' -- ein Update darf ihr Papier nicht verändern --, neu angelegte
 * bekommen 'kompakt'.
 */
export type BonVorgabe = 'klassisch' | 'kompakt';

/**
 * Der Arbeitsbon "Küche kompakt" (hands-on 2026-12-04: "die arbeitsbons
 * papiersparend und wichtiges groß"). Gegenüber dem klassischen Bon fällt
 * weg, was in der Küche niemand liest: Preis, Fußtext ("Danke für den
 * Besuch!" sieht kein Gast), zweiter Zeitstempel, Trennlinien. Dafür groß,
 * was über den Teller entscheidet: der Tisch, der Artikel und vor allem die
 * Anmerkung -- invers, weil "ohne Zwiebeln" sonst als kleine Zeile untergeht.
 *
 * Die Kopfzeile des Festes bleibt, wenn eine eingetragen ist -- wer sie
 * gesetzt hat, wollte sie auf dem Papier.
 */
export function kompaktBloecke(kopfText = ''): BonBlock[] {
	const bloecke: BonBlock[] = [];
	if (kopfText) bloecke.push({ typ: 'text', text: kopfText, groesse: 1, fett: true, ausrichtung: 'center' });
	bloecke.push(
		{ typ: 'tisch', groesse: 3, fett: true, ausrichtung: 'center' },
		{ typ: 'artikel', groesse: 2, hoch: true, fett: true, ausrichtung: 'left' },
		{ typ: 'anmerkung', groesse: 2, hoch: true, fett: true, invers: true, ausrichtung: 'left' },
		{ typ: 'kurzinfo', groesse: 1, fett: false, ausrichtung: 'left', schrift: 'b' }
	);
	return bloecke;
}

/**
 * Arbeitsbon des Direktverkaufs (Migration 0048). Entworfen für BEIDE
 * Aufteilungen: "Artikel" und "Anmerkung" passen sich an (siehe
 * `blockDaten()` in renderTicket.ts) -- auf einem Zettel je Teil steht der
 * Artikel wie beim Tischbon mit der Anmerkung darunter, auf einem
 * Sammelzettel eine Liste "2x Bratwurst" mit den Anmerkungen eingerückt, und
 * die eigene Anmerkungszeile entfällt. Wer die Aufteilung umschaltet, muss
 * sein Layout also nicht neu bauen.
 *
 * Die Kennung "DV-9013" sehr groß: danach ruft die Station den Gast auf, und
 * genau diese Nummer steht auch auf seinem Abholschein. Kein Preis, kein
 * "Danke für den Besuch" -- der Zettel ist für die Küche, bezahlt ist ein
 * Direktverkauf ohnehin immer.
 */
export function standardDvBloecke(sprache: Sprache = 'de', vorgabe: BonVorgabe = 'klassisch'): BonBlock[] {
	if (vorgabe === 'kompakt') return kompaktDvBloecke(sprache);
	return [
		{ typ: 'text', text: bonText(sprache, 'direktverkauf'), groesse: 1, fett: true, ausrichtung: 'center', invers: true },
		{ typ: 'text', text: bonText(sprache, 'gastWartet'), groesse: 1, fett: false, ausrichtung: 'center' },
		{ typ: 'tisch', groesse: 3, fett: true, ausrichtung: 'center' },
		{ typ: 'station', groesse: 1, fett: true, ausrichtung: 'center' },
		{ typ: 'linie', groesse: 1, fett: false, ausrichtung: 'left' },
		{ typ: 'artikel', groesse: 1, fett: true, ausrichtung: 'left' },
		{ typ: 'anmerkung', groesse: 1, fett: false, ausrichtung: 'left' },
		{ typ: 'anzahl', groesse: 1, fett: false, ausrichtung: 'left' },
		{ typ: 'linie', groesse: 1, fett: false, ausrichtung: 'left' },
		{ typ: 'kennung', groesse: 1, fett: false, ausrichtung: 'left' },
		{ typ: 'bestellzeit', groesse: 1, fett: false, ausrichtung: 'left' }
	];
}

/**
 * DV-Arbeitsbon in der Kompakt-Vorlage: dieselben Grundsätze wie
 * `kompaktBloecke()`, aber mit dem, was einen Direktverkauf ausmacht -- die
 * Kennzeichnung (er hängt neben Tischbons) und die große Abholnummer, nach
 * der die Station aufruft. "Gast wartet vor Ort" sagt "DIREKTVERKAUF" schon.
 */
export function kompaktDvBloecke(sprache: Sprache = 'de'): BonBlock[] {
	return [
		{ typ: 'text', text: bonText(sprache, 'direktverkauf'), groesse: 1, fett: true, ausrichtung: 'center', invers: true },
		{ typ: 'tisch', groesse: 3, fett: true, ausrichtung: 'center' },
		{ typ: 'artikel', groesse: 2, hoch: true, fett: true, ausrichtung: 'left' },
		{ typ: 'anmerkung', groesse: 2, hoch: true, fett: true, invers: true, ausrichtung: 'left' },
		{ typ: 'anzahl', groesse: 1, fett: false, ausrichtung: 'left' },
		{ typ: 'kurzinfo', groesse: 1, fett: false, ausrichtung: 'left', schrift: 'b' }
	];
}

/**
 * Abholschein für den Gast (Migration 0048) -- bis dahin fest verdrahtet in
 * renderReceipt.ts. Übernimmt, was die alten Schalter dort schon regelten
 * (Kopf-/Fußtext, Preise, Bedienung), damit ein Fest, das nie etwas
 * umgestellt hat, inhaltlich denselben Zettel bekommt -- nur mit der
 * Abholnummer so groß, dass der Gast sie auf Zuruf wiederfindet.
 */
export function standardAbholscheinBloecke(alt: {
	kopfText: string;
	fussText: string;
	preise: boolean;
	bedienung: boolean;
	sprache?: Sprache;
}): BonBlock[] {
	const sprache = alt.sprache ?? 'de';
	const bloecke: BonBlock[] = [];
	if (alt.kopfText) bloecke.push({ typ: 'text', text: alt.kopfText, groesse: 1, fett: true, ausrichtung: 'center' });
	bloecke.push(
		{ typ: 'text', text: bonText(sprache, 'abholnummer'), groesse: 1, fett: false, ausrichtung: 'center' },
		{ typ: 'tisch', groesse: 3, fett: true, ausrichtung: 'center' },
		{ typ: 'station', groesse: 1, fett: true, ausrichtung: 'center' },
		{ typ: 'linie', groesse: 1, fett: false, ausrichtung: 'left' },
		alt.preise
			? { typ: 'positionen_preis', groesse: 1, fett: false, ausrichtung: 'left' }
			: { typ: 'artikel', groesse: 1, fett: false, ausrichtung: 'left' },
		{ typ: 'linie', groesse: 1, fett: false, ausrichtung: 'left' }
	);
	if (alt.preise) bloecke.push({ typ: 'summe', groesse: 1, fett: true, ausrichtung: 'left' });
	bloecke.push({ typ: 'text', text: bonText(sprache, 'bezahlt'), groesse: 1, fett: false, ausrichtung: 'left' });
	if (alt.bedienung) bloecke.push({ typ: 'bedienung', groesse: 1, fett: false, ausrichtung: 'left' });
	bloecke.push({ typ: 'bestellzeit', groesse: 1, fett: false, ausrichtung: 'left' });
	if (alt.fussText) {
		bloecke.push(
			{ typ: 'linie', groesse: 1, fett: false, ausrichtung: 'left' },
			{ typ: 'text', text: alt.fussText, groesse: 1, fett: false, ausrichtung: 'center' }
		);
	}
	return bloecke;
}

/** Eine Zeile auf einem Zettel mit mehreren Positionen -- gleiche Varianten schon zusammengefasst. */
export interface BonPosten {
	name: string;
	/** Zutaten eines zusammengestellten Getränks (Migration 0037), bereits als "  + 2x Rum" formatiert. */
	zutaten: string[];
	anmerkung: string | null;
	menge: number;
	/** Gesamtbetrag dieses Postens (Menge × Einzelpreis). */
	betrag: number;
}

/** Inhalt eines Bausteins -- `null` heißt "diese Zeile entfällt" (z. B. keine Anmerkung vorhanden). */
export interface BlockDaten {
	tisch: string;
	artikel: string;
	anmerkung: string | null;
	preis: string | null;
	kennung: string;
	bedienung: string | null;
	bestellzeit: string;
	druckzeit: string;
	/** Reine Bon-Kennung ohne Beiwerk -- das, was ein QR- oder Strichcode verschlüsselt. */
	code: string;
	station: string | null;
	summe: string | null;
	anzahl: string | null;
	/** "#A3F2 · Anna · 19:42" -- siehe Baustein 'kurzinfo'. */
	kurzinfo: string;
	/** Für "Positionen mit Preis" -- dessen Zeilen hängen von der Papierbreite ab, deshalb erst in `bloeckeZuOps` gesetzt. */
	posten: BonPosten[];
}

/**
 * Posten mit rechtsbündigem Betrag -- "2x Bratwurst        7.00 EUR". Passt
 * beides nicht in eine Zeile, rutscht der Betrag in die nächste, statt den
 * Namen abzuschneiden: am Abholschein ist der Name das, woran der Gast sein
 * Essen erkennt.
 */
export function postenMitPreis(posten: BonPosten[], breite: number): string {
	const zeilen: string[] = [];
	for (const p of posten) {
		const links = `${p.menge}x ${p.name}`;
		const rechts = `${p.betrag.toFixed(2)} EUR`;
		if (links.length + 1 + rechts.length <= breite) {
			zeilen.push(links + ' '.repeat(breite - links.length - rechts.length) + rechts);
		} else {
			zeilen.push(links, ' '.repeat(Math.max(0, breite - rechts.length)) + rechts);
		}
		zeilen.push(...p.zutaten);
		if (p.anmerkung) zeilen.push(`  Anmerkung: ${p.anmerkung}`);
	}
	return zeilen.join('\n');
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

		const inhalt =
			block.typ === 'text'
				? (block.text ?? '')
				: block.typ === 'positionen_preis'
					? // Größere Schrift heißt weniger Zeichen je Zeile -- sonst stünde der
						// Betrag bei "Groß" jenseits des Papierrands.
						postenMitPreis(daten.posten, Math.floor(linienbreite / block.groesse))
					: daten[block.typ];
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
		if (block.groesse !== 1) ops.push(block.hoch ? { type: 'size', value: block.groesse, nurHoehe: true } : { type: 'size', value: block.groesse });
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
			schrift: b.schrift === 'b' ? 'b' : b.schrift === 'a' ? 'a' : undefined,
			hoch: b.hoch === true
		}));
}
