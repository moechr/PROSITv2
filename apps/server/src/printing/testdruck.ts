import type { EscPosOp } from './escpos.js';
import type { Sprache } from '../i18n/meldungen.js';
import { bonDatum, bonText } from './bonTexte.js';

/**
 * Kennzeichnet einen Testdruck als solchen (hands-on gefordert, 2026-09-12:
 * "der testdruck muss als solcher gekennzeichnet werden").
 *
 * Der Testdruck benutzt bewusst das echte Bon-Layout mit Beispieldaten --
 * genau daran sieht man bei der Einrichtung, ob Papierbreite, Schrift und
 * Bausteine stimmen. Nur war das Ergebnis dadurch von einem echten Laufzettel
 * nicht zu unterscheiden: "Currywurst mit Pommes, extra scharf, Tisch 7".
 * Wer den Zettel an der Ausgabe aus dem Drucker zieht, hat keinen Grund, ihn
 * für etwas anderes zu halten als einen Auftrag.
 *
 * Deshalb, nach dem Muster des Storno-Hinweises in `renderBon`: ganz oben
 * unübersehbar (weiß auf schwarz, doppelt groß) und noch einmal ganz unten --
 * wer den Zettel von unten aus dem Drucker zieht, sieht zuerst diese Zeile.
 * Dazu, von welchem Drucker er kommt: Beim Aufbau stehen oft mehrere
 * nebeneinander, und genau das ist die Frage, die ein Testdruck beantworten
 * soll.
 *
 * Bewusst ein eigener Schritt im Testdruck-Pfad statt eines weiteren
 * Schalters in `renderBon`: Der Weg, auf dem echte Bons aufs Papier kommen,
 * bleibt davon unberührt.
 */

export interface TestdruckAngaben {
	druckerName: string;
	/** Wie der Drucker erreicht wurde, z. B. "10.10.10.168:9100". */
	adresse: string;
	zeitpunkt: Date;
	/** Zeichen je Zeile -- dieselbe Breite wie die Trennlinien des Bons. */
	breite: number;
	/** Bon-Sprache (Migration 0050) -- die Kennzeichnung spricht dieselbe Sprache wie der Bon darunter. */
	sprache?: Sprache;
}

/**
 * Die Kennzeichnung kommt hinter Rücksetzen und Schriftwahl -- aber VOR jede
 * Ausrichtung. Die gehört schon zum Bon: Der erste Baustein richtet sich
 * selbst aus (der Tisch steht mittig). Wurde sie mit übersprungen, landete die
 * Kennzeichnung dahinter, und ihr abschließendes "links" schob den Tisch aus
 * der Mitte -- beim ersten Blick auf die Vorschau aufgefallen. Ein Testdruck,
 * der anders aussieht als der echte Bon, taugt als Layout-Probe nichts.
 */
const EINRICHTUNG = new Set<EscPosOp['type']>(['init', 'font']);

export function alsTestdruck(ops: EscPosOp[], angaben: TestdruckAngaben): EscPosOp[] {
	let anfang = 0;
	while (anfang < ops.length && EINRICHTUNG.has(ops[anfang].type)) anfang++;

	// Vor Vorschub und Abriss, damit die untere Kennzeichnung auf dem Zettel
	// landet und nicht hinter der Schnittkante.
	let ende = ops.length;
	if (ende > anfang && ops[ende - 1].type === 'cut') ende--;
	if (ende > anfang && ops[ende - 1].type === 'feed') ende--;

	const linie: EscPosOp = { type: 'rule', breite: angaben.breite };
	const sprache = angaben.sprache ?? 'de';

	const kopf: EscPosOp[] = [
		{ type: 'align', value: 'center' },
		{ type: 'invert', on: true },
		{ type: 'doubleSize', on: true },
		{ type: 'bold', on: true },
		{ type: 'text', value: bonText(sprache, 'testdruck') },
		{ type: 'bold', on: false },
		{ type: 'doubleSize', on: false },
		{ type: 'invert', on: false },
		{ type: 'bold', on: true },
		{ type: 'text', value: bonText(sprache, 'testdruckKeinAuftrag') },
		{ type: 'text', value: bonText(sprache, 'testdruckNichtAusgeben') },
		{ type: 'bold', on: false },
		{ type: 'text', value: bonText(sprache, 'testdruckDrucker', { name: angaben.druckerName }) },
		{ type: 'text', value: `${angaben.adresse}  ${bonDatum(sprache, angaben.zeitpunkt)}` },
		{ type: 'align', value: 'left' },
		linie
	];

	const fuss: EscPosOp[] = [
		linie,
		{ type: 'align', value: 'center' },
		{ type: 'doubleSize', on: true },
		{ type: 'bold', on: true },
		{ type: 'text', value: bonText(sprache, 'testdruckFuss') },
		{ type: 'bold', on: false },
		{ type: 'doubleSize', on: false },
		{ type: 'align', value: 'left' }
	];

	const rest = ops.slice(ende);
	// Ein Bon ohne Abriss am Ende (sollte nicht vorkommen) bekommt trotzdem
	// einen -- ein Testzettel, der am nächsten echten Bon hängt, wäre genau
	// die Verwechslung, die hier verhindert werden soll.
	if (!rest.some((op) => op.type === 'cut')) rest.push({ type: 'feed', lines: 3 }, { type: 'cut' });

	return [...ops.slice(0, anfang), ...kopf, ...ops.slice(anfang, ende), ...fuss, ...rest];
}
