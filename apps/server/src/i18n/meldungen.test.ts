import { describe, expect, it } from 'vitest';
import { LineNotFoundError } from '../orders/cancelLine.js';
import { InvalidSelectionError } from '../orders/payTable.js';
import { fehlertext, m, meldung, spracheDer } from './meldungen.js';

const anfrage = (sprache?: string) => ({ headers: sprache === undefined ? {} : { 'accept-language': sprache } });

describe('spracheDer', () => {
	it('bleibt ohne Header Deutsch -- Einrichtungsskript und ältere App-Stände sehen nichts Neues', () => {
		expect(spracheDer(anfrage())).toBe('de');
	});

	it('nimmt Englisch nur, wenn die App es ausdrücklich schickt', () => {
		expect(spracheDer(anfrage('en'))).toBe('en');
		expect(spracheDer(anfrage('en-GB,en;q=0.9'))).toBe('en');
		expect(spracheDer(anfrage('de'))).toBe('de');
		expect(spracheDer(anfrage('fr-FR'))).toBe('de');
	});
});

describe('meldung', () => {
	it('liefert den Text in der Sprache der Anfrage, mit Platzhaltern', () => {
		expect(meldung(anfrage(), 'auth.pinFalsch')).toBe('PIN stimmt nicht.');
		expect(meldung(anfrage('en'), 'auth.pinFalsch')).toBe('Wrong PIN.');
		expect(meldung(anfrage('en'), 'raum.hatHistorie', { tische: 'Tisch 1, Tisch 2' })).toContain('(Tisch 1, Tisch 2)');
	});
});

describe('fehlertext', () => {
	it('übersetzt Fehler aus der Fachlogik, behält aber die deutsche message für Logs', () => {
		const fehler = new LineNotFoundError('abc');
		expect(fehler.message).toBe('Position abc existiert nicht.');
		expect(fehlertext(anfrage('en'), fehler)).toBe('Item abc does not exist.');
		expect(fehlertext(anfrage(), fehler)).toBe('Position abc existiert nicht.');
	});

	it('trägt Platzhalter auch bei Fehlern mit frei gewählter Meldung', () => {
		const fehler = new InvalidSelectionError(m('auswahl.ungueltigeMenge', { position: 'x1', offen: 2 }));
		expect(fehlertext(anfrage('en'), fehler)).toBe('Invalid quantity for item x1 (still open: 2).');
	});

	it('reicht fremde Fehler unverändert durch', () => {
		expect(fehlertext(anfrage('en'), new Error('ECONNREFUSED'))).toBe('ECONNREFUSED');
	});
});
