import { beforeEach, describe, expect, it } from 'vitest';
import { session } from './session.svelte';

/**
 * Persönliche Einstellungen (Ebene 11, hands-on gewünscht 2026-09-01) --
 * `session` ist ein Singleton (wie `broadcast`/`theme`), deshalb hier direkt
 * über die öffentlichen Felder zurückgesetzt statt neu konstruiert (gleiches
 * Muster wie broadcast.test.ts). Was NICHT geprüft wird: das Laden beim
 * allerersten Modul-Import (`lade(...)` in den `$state`-Initialisierern) --
 * der Singleton ist zum Testzeitpunkt schon konstruiert, `localStorage` war
 * zu diesem Zeitpunkt ohnehin leer. Geprüft wird das, was tatsächlich neuen
 * Code enthält: die Setter (localStorage-Spiegelung, DOM-Anwendung der
 * Schriftgröße) und `abmelden()`.
 */
describe('Session: persönliche Einstellungen', () => {
	beforeEach(() => {
		localStorage.clear();
		session.fontScale = 'normal';
		session.confirmBeforePayment = null;
		session.tableEntryMode = null;
		session.productPickerMode = null;
		session.keyboardLayout = 'qwertz';
	});

	it('spiegelt die Schriftgröße in localStorage und setzt [data-font-scale] am <html>', () => {
		session.fontScale = 'gross';
		expect(localStorage.getItem('prosit-session-font-scale')).toBe('gross');
		expect(document.documentElement.dataset.fontScale).toBe('gross');
	});

	it('"normal" räumt localStorage UND das Attribut wieder weg, statt "normal" als Wert zu schreiben', () => {
		session.fontScale = 'gross';
		session.fontScale = 'normal';
		expect(localStorage.getItem('prosit-session-font-scale')).toBeNull();
		expect(document.documentElement.dataset.fontScale).toBeUndefined();
	});

	it('spiegelt eine Übersteuerung von "Bestätigung vor dem Kassieren" -- inklusive des Falls false, nicht nur true', () => {
		session.confirmBeforePayment = true;
		expect(localStorage.getItem('prosit-session-confirm-before-payment')).toBe('1');

		session.confirmBeforePayment = false;
		// Der eigentliche Stolperstein bei einer nullable-boolean-Kodierung:
		// `false` ist genauso ein GESETZTER Wert wie `true`, kein "nichts".
		expect(localStorage.getItem('prosit-session-confirm-before-payment')).toBe('0');

		session.confirmBeforePayment = null;
		expect(localStorage.getItem('prosit-session-confirm-before-payment')).toBeNull();
	});

	it('spiegelt die Tischauswahl-Übersteuerung', () => {
		session.tableEntryMode = 'nummer';
		expect(localStorage.getItem('prosit-session-table-entry-mode')).toBe('nummer');

		session.tableEntryMode = null;
		expect(localStorage.getItem('prosit-session-table-entry-mode')).toBeNull();
	});

	it('spiegelt die Produktauswahl-Übersteuerung', () => {
		session.productPickerMode = 'suche';
		expect(localStorage.getItem('prosit-session-product-picker-mode')).toBe('suche');

		session.productPickerMode = null;
		expect(localStorage.getItem('prosit-session-product-picker-mode')).toBeNull();
	});

	it('spiegelt die Tastatur-Anordnung -- "qwertz" räumt localStorage weg wie "normal" bei der Schriftgröße (Standard seit Migration 0047)', () => {
		session.keyboardLayout = 'alphabet';
		expect(localStorage.getItem('prosit-session-keyboard-layout')).toBe('alphabet');

		session.keyboardLayout = 'qwertz';
		expect(localStorage.getItem('prosit-session-keyboard-layout')).toBeNull();
	});

	it('abmelden() setzt alle fünf persönlichen Einstellungen zurück, damit nicht kurzzeitig der Stand der VORIGEN Person stehen bleibt', () => {
		session.fontScale = 'sehr-gross';
		session.confirmBeforePayment = true;
		session.tableEntryMode = 'nummer';
		session.productPickerMode = 'suche';
		session.keyboardLayout = 'qwertz';

		session.abmelden();

		expect(session.fontScale).toBe('normal');
		expect(session.confirmBeforePayment).toBeNull();
		expect(session.tableEntryMode).toBeNull();
		expect(session.productPickerMode).toBeNull();
		expect(session.keyboardLayout).toBe('qwertz');
		expect(document.documentElement.dataset.fontScale).toBeUndefined();
	});
});
