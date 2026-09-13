import { afterEach, describe, expect, it } from 'vitest';
import { session } from '../session.svelte';
import { de } from './de';
import { en } from './en';
import { betrag, browserSprache, eingabeBetrag, gebietsschema, i18n, t, tischName, uhrzeit, wirksameSprache } from './index.svelte';
import { formatWaitTime, statusLabel } from '../orderstate/orderStatus';

afterEach(() => {
	session.language = null;
	i18n.geraetWahl = null;
});

describe('browserSprache', () => {
	it('nimmt die erste bevorzugte Sprache, die wir anbieten', () => {
		expect(browserSprache(['en-US'])).toBe('en');
		expect(browserSprache(['de-AT', 'en-US'])).toBe('de');
		// Französisch zuerst, Englisch als zweite Wahl: Englisch ist dann
		// verständlicher als Deutsch.
		expect(browserSprache(['fr-FR', 'en-US'])).toBe('en');
	});

	it('fällt auf Deutsch zurück, wenn nichts passt', () => {
		expect(browserSprache([])).toBe('de');
		expect(browserSprache(['fr-FR', 'it-IT'])).toBe('de');
	});
});

describe('wirksameSprache', () => {
	it('gibt der persönlichen Wahl Vorrang vor Gerät und Browser', () => {
		expect(wirksameSprache('en', 'de', 'de')).toBe('en');
		expect(wirksameSprache('de', 'en', 'en')).toBe('de');
	});

	it('nimmt ohne Person die Wahl am Gerät, sonst den Browser', () => {
		expect(wirksameSprache(null, 'en', 'de')).toBe('en');
		expect(wirksameSprache(null, null, 'en')).toBe('en');
	});
});

describe('Wörterbuch', () => {
	it('hat für jeden deutschen Text einen englischen -- und keinen zu viel', () => {
		// TypeScript prüft das schon beim Bauen (en.ts ist an den Typ von de.ts
		// gebunden). Dieser Test ist die zweite Absicherung, falls jemand die
		// Bindung einmal mit einem `as` umgeht.
		expect(Object.keys(en).sort()).toEqual(Object.keys(de).sort());
	});

	it('hat keine leeren Texte und dieselbe Form je Schlüssel', () => {
		for (const schluessel of Object.keys(de) as (keyof typeof de)[]) {
			expect(typeof en[schluessel], schluessel).toBe(typeof de[schluessel]);
			if (typeof en[schluessel] === 'string') expect((en[schluessel] as string).trim(), schluessel).not.toBe('');
		}
	});
});

describe('t', () => {
	it('liefert auf einem deutschen Gerät Deutsch', () => {
		expect(t('tastatur.fertig')).toBe('Fertig');
	});

	it('folgt der persönlichen Wahl, sobald sie gesetzt ist', () => {
		session.language = 'en';
		expect(t('tastatur.fertig')).toBe('Done');
		session.language = null;
		expect(t('tastatur.fertig')).toBe('Fertig');
	});

	it('folgt der Wahl am Gerät, solange niemand angemeldet ist', () => {
		i18n.geraetWahl = 'en';
		expect(t('allgemein.sprache')).toBe('Language');
	});
});

describe('Formate', () => {
	it('zeigt Beträge auf Deutsch unverändert, auf Englisch mit vorangestelltem Zeichen', () => {
		expect(betrag(4, 'de')).toBe('4.00\u00a0€');
		expect(betrag(4, 'en')).toBe('€4.00');
		expect(betrag(-1.5, 'en')).toBe('-€1.50');
		expect(eingabeBetrag(12.5, 'de')).toBe('12,50 €');
		expect(eingabeBetrag('3.00', 'de')).toBe('3,00 €');
		expect(eingabeBetrag(12.5, 'en')).toBe('€12.50');
	});

	it('benutzt auf Englisch die 24-Stunden-Uhr', () => {
		// en-GB statt en-US: "20:05" statt "08:05 PM" -- eine zweite
		// Zeitschreibweise wäre auf einem deutschen Fest eine Fehlerquelle.
		session.language = 'en';
		expect(gebietsschema()).toBe('en-GB');
		expect(uhrzeit(new Date(2026, 8, 12, 20, 5))).toBe('20:05');
	});
});

describe('Texte aus Modulkonstanten', () => {
	it('Statusnamen folgen einem Sprachwechsel, ohne neu gebaut zu werden', () => {
		expect(statusLabel.offen).toBe('wartet auf Bearbeitung');
		i18n.geraetWahl = 'en';
		expect(statusLabel.offen).toBe('waiting to be prepared');
		expect(formatWaitTime(42)).toBe('42 min');
	});
});

describe('tischName', () => {
	it('übersetzt nur den festen Teil, der Alias bleibt, wie er eingetragen wurde', () => {
		expect(tischName('Tisch 5', 'de')).toBe('Tisch 5');
		expect(tischName('Tisch 5', 'en')).toBe('Table 5');
		expect(tischName('Tisch 12 · Stammtisch', 'en')).toBe('Table 12 · Stammtisch');
		expect(tischName('Festzelt - Tisch 3', 'en')).toBe('Festzelt - Table 3');
		expect(tischName('DV-9001', 'en')).toBe('DV-9001');
	});
});
