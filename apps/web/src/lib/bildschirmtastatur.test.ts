import { describe, expect, it, vi } from 'vitest';
import {
	SONDERZEICHEN_REIHEN,
	ZAHLEN_REIHE,
	anordnungFuer,
	einfuegen,
	istEchterTastendruck,
	istTextfeld,
	loeschen,
	zahlenUmschalt
} from './bildschirmtastatur';

function feld(attribute: Record<string, string> = {}, wert = ''): HTMLInputElement {
	const el = document.createElement('input');
	for (const [k, v] of Object.entries(attribute)) el.setAttribute(k, v);
	el.value = wert;
	document.body.append(el);
	return el;
}

describe('istTextfeld', () => {
	it('nimmt Felder, in die man tippt', () => {
		expect(istTextfeld(feld())).toBe(true);
		expect(istTextfeld(feld({ type: 'password' }))).toBe(true);
		expect(istTextfeld(document.createElement('textarea'))).toBe(true);
	});

	it('lässt alles andere in Ruhe', () => {
		expect(istTextfeld(feld({ type: 'checkbox' }))).toBe(false);
		expect(istTextfeld(document.createElement('button'))).toBe(false);
		expect(istTextfeld(feld({ readonly: '' }))).toBe(false);
		expect(istTextfeld(feld({ disabled: '' }))).toBe(false);
	});

	it('hält sich raus, wo ein Feld seine eigene Eingabe mitbringt', () => {
		// inputmode="none" ist die übliche Ansage dafür -- sonst stünden zwei
		// Eingabewege übereinander.
		expect(istTextfeld(feld({ inputmode: 'none' }))).toBe(false);
		expect(istTextfeld(feld({ 'data-keine-bildschirmtastatur': '' }))).toBe(false);
	});
});

describe('anordnungFuer', () => {
	it('zeigt für die PIN den Ziffernblock', () => {
		// Die PIN-Felder der Anmeldung tragen inputmode="numeric" -- eine PIN
		// auf einer QWERTZ-Tastatur zu suchen, kostet am Ausschank nur Zeit.
		expect(anordnungFuer(feld({ type: 'password', inputmode: 'numeric' }))).toBe('ziffern');
		expect(anordnungFuer(feld({ type: 'number' }))).toBe('ziffern');
	});

	it('zeigt sonst Buchstaben', () => {
		expect(anordnungFuer(feld({ type: 'text' }))).toBe('buchstaben');
	});
});

describe('einfuegen', () => {
	it('fügt an der Cursorposition ein, nicht einfach am Ende', () => {
		const el = feld({}, 'Bier');
		el.setSelectionRange(1, 1);
		einfuegen(el, 'x');
		expect(el.value).toBe('Bxier');
		expect(el.selectionStart).toBe(2);
	});

	it('meldet die Änderung, damit bind:value sie mitbekommt', () => {
		// Ohne input-Ereignis stünde die PIN sichtbar im Feld, und der
		// Anmeldeknopf bliebe trotzdem gesperrt.
		const el = feld();
		const gemeldet = vi.fn();
		el.addEventListener('input', gemeldet);
		einfuegen(el, '1');
		expect(gemeldet).toHaveBeenCalledOnce();
	});

	it('hält maxlength ein', () => {
		const el = feld({ maxlength: '4' }, '123');
		einfuegen(el, '45');
		expect(el.value).toBe('1234');
		einfuegen(el, '6');
		expect(el.value).toBe('1234');
	});

	it('kommt mit Feldern ohne Cursorposition zurecht', () => {
		// type=number hat keine Auswahl-API; der Zugriff darauf wirft.
		const el = feld({ type: 'number' }, '1');
		einfuegen(el, '2');
		expect(el.value).toBe('12');
	});
});

describe('loeschen', () => {
	it('löscht das Zeichen vor dem Cursor', () => {
		const el = feld({}, 'Bier');
		el.setSelectionRange(2, 2);
		loeschen(el);
		expect(el.value).toBe('Ber');
	});

	it('löscht eine markierte Stelle als Ganzes', () => {
		const el = feld({}, 'Weizen');
		el.setSelectionRange(0, 3);
		loeschen(el);
		expect(el.value).toBe('zen');
	});

	it('tut am Anfang nichts und meldet dann auch nichts', () => {
		const el = feld({}, 'a');
		el.setSelectionRange(0, 0);
		const gemeldet = vi.fn();
		el.addEventListener('input', gemeldet);
		loeschen(el);
		expect(el.value).toBe('a');
		expect(gemeldet).not.toHaveBeenCalled();
	});
});

describe('istEchterTastendruck', () => {
	it('erkennt Tippen auf einer echten Tastatur', () => {
		expect(istEchterTastendruck({ isTrusted: true, key: 'x' })).toBe(true);
		expect(istEchterTastendruck({ isTrusted: true, key: 'Backspace' })).toBe(true);
	});

	it('ignoriert die eigenen Tastendrücke der Bildschirmtastatur', () => {
		// Das Enter hinter "Fertig" ist nie isTrusted -- sonst klappte die
		// Tastatur schon beim eigenen Tippen zu.
		expect(istEchterTastendruck({ isTrusted: false, key: 'x' })).toBe(false);
		expect(istEchterTastendruck({ isTrusted: false, key: 'Enter' })).toBe(false);
	});

	it('ignoriert bloße Umschalt- und Steuertasten', () => {
		expect(istEchterTastendruck({ isTrusted: true, key: 'Shift' })).toBe(false);
		expect(istEchterTastendruck({ isTrusted: true, key: 'Control' })).toBe(false);
	});
});

describe('Zahlenreihe und Sonderzeichen', () => {
	it('Zahlenreihe 1 bis 0 wie auf einer echten Tastatur', () => {
		expect(ZAHLEN_REIHE.join('')).toBe('1234567890');
	});

	it('mit Umschalt die Zeichen der jeweiligen echten Tastatur', () => {
		expect(zahlenUmschalt('de').join('')).toBe('!"§$%&/()=');
		expect(zahlenUmschalt('en').join('')).toBe('!@#$%^&*()');
	});

	it('die Sonderzeichen-Ebene hat die üblichen Zeichen, keines doppelt', () => {
		const alle = SONDERZEICHEN_REIHEN.flat();
		for (const z of ['@', '€', '#', '&', '_', '/', '\\', ':', '?', '+', '=', '<', '>']) expect(alle).toContain(z);
		expect(new Set(alle).size).toBe(alle.length);
	});
});
