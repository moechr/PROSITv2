import { describe, expect, it } from 'vitest';
import { buildEscPosBytes, zeichenProZeile, type EscPosOp } from './escpos.js';
import { renderPreviewText } from './escposPreview.js';
import { KLASSISCHE_BON_SETTINGS, renderTicket, type TicketData } from './renderTicket.js';
import { alsTestdruck } from './testdruck.js';

/**
 * Der Testdruck muss als solcher erkennbar sein (hands-on gefordert,
 * 2026-09-12). Vorher war er ein ganz normaler Laufzettel -- "Currywurst mit
 * Pommes, extra scharf, Tisch 7" --, und wer ihn an der Ausgabe aus dem
 * Drucker zieht, hatte keinen Grund, ihn für etwas anderes zu halten als
 * einen Auftrag.
 */

const beispiel: TicketData = {
	productName: 'Currywurst mit Pommes',
	note: 'extra scharf',
	unitPrice: 6.5,
	tableLabel: 'Tisch 7',
	waiterName: 'Christoph',
	shortLineId: 'A3F2',
	orderedAt: new Date('2026-09-12T19:54:00'),
	printedAt: new Date('2026-09-12T20:00:00')
};

const angaben = {
	druckerName: 'PRT-Theke',
	adresse: '10.10.10.168:9100',
	zeitpunkt: new Date('2026-09-12T20:00:00'),
	breite: zeichenProZeile(KLASSISCHE_BON_SETTINGS.paperWidthMm, KLASSISCHE_BON_SETTINGS.font)
};

const bon = () => renderTicket(beispiel, KLASSISCHE_BON_SETTINGS);

/** Die Abrisslinie der Vorschau ("✂ - - -") ist kein Druckinhalt. */
const istAbriss = (zeile: string) => zeile.includes('✂');

/** Vorschauzeilen, wie sie auf dem Papier stehen -- mit Einrückung. */
const roh = (ops: EscPosOp[]) =>
	renderPreviewText(ops)
		.split('\n')
		.filter((z) => z.trim() !== '' && !istAbriss(z));

/**
 * Nur der Inhalt: ohne Leerraum und ohne die Formatierungszeichen der Vorschau
 * ([...] = weiß auf schwarz, **...** = fett).
 */
const inhalt = (ops: EscPosOp[]) => roh(ops).map((z) => z.replace(/[[\]*]/g, '').trim());

describe('alsTestdruck', () => {
	it('steht als Allererstes auf dem Zettel, noch vor dem Tisch', () => {
		const z = inhalt(alsTestdruck(bon(), angaben));
		expect(z[0]).toBe('TESTDRUCK');
		expect(z.findIndex((zeile) => zeile === 'TISCH 7')).toBeGreaterThan(0);
	});

	it('steht oben weiß auf schwarz -- ein Balken, den man nicht überliest', () => {
		expect(roh(alsTestdruck(bon(), angaben))[0].trim()).toBe('[** TESTDRUCK **]');
	});

	it('sagt ausdrücklich, dass nichts zubereitet und ausgegeben wird', () => {
		const text = renderPreviewText(alsTestdruck(bon(), angaben));
		expect(text).toContain('NICHT zubereiten');
		expect(text).toContain('NICHT ausgeben');
	});

	it('nennt den Drucker, von dem der Zettel kommt', () => {
		// Beim Aufbau stehen oft mehrere nebeneinander -- welcher es war, ist
		// genau die Frage, die ein Testdruck beantworten soll.
		const text = renderPreviewText(alsTestdruck(bon(), angaben));
		expect(text).toContain('Drucker: PRT-Theke');
		expect(text).toContain('10.10.10.168:9100');
	});

	it('steht noch einmal ganz unten -- wer von unten zieht, sieht das zuerst', () => {
		const z = inhalt(alsTestdruck(bon(), angaben));
		expect(z.at(-1)).toBe('TESTDRUCK');
		expect(z.length - 1).toBeGreaterThan(z.findIndex((zeile) => zeile.includes('Currywurst')));
	});

	it('lässt das echte Layout dazwischen unverändert -- samt Einrückung', () => {
		// Bewusst die ROHEN Zeilen: Im ersten Entwurf stand der Tisch im
		// Testdruck links statt mittig, weil die Kennzeichnung die Ausrichtung
		// des ersten Bausteins verschluckt hatte. Ein Testdruck, der anders
		// aussieht als der echte Bon, taugt als Layout-Probe nichts.
		const echt = roh(bon());
		const probe = roh(alsTestdruck(bon(), angaben));
		const start = probe.indexOf(echt[0]);
		expect(start, 'erste Bonzeile samt Einrückung nicht gefunden').toBeGreaterThan(0);
		expect(probe.slice(start, start + echt.length)).toEqual(echt);
	});

	it('endet mit dem Abriss, und die Kennzeichnung liegt davor', () => {
		const ops = alsTestdruck(bon(), angaben);
		expect(ops[0]).toEqual({ type: 'init' });
		expect(ops.at(-1)).toEqual({ type: 'cut' });
	});

	it('hängt einen Abriss an, falls der Bon keinen hat', () => {
		// Ein Testzettel, der am nächsten echten Bon hängt, wäre genau die
		// Verwechslung, die hier verhindert werden soll.
		const ohneAbriss = bon().filter((op) => op.type !== 'cut');
		expect(alsTestdruck(ohneAbriss, angaben).at(-1)).toEqual({ type: 'cut' });
	});

	it('lässt sich in Druckerbytes übersetzen', () => {
		const bytes = buildEscPosBytes(alsTestdruck(bon(), angaben));
		// GS B 1 -- Umkehrdruck an: der schwarze Balken hinter "TESTDRUCK".
		expect(bytes.includes(Buffer.from([0x1d, 0x42, 0x01]))).toBe(true);
		expect(bytes.toString('latin1')).toContain('TESTDRUCK');
	});
});
