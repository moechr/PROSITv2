import { beforeEach, describe, expect, it } from 'vitest';
import { de } from '$lib/i18n/de';
import { en } from '$lib/i18n/en';
import { rundgang } from './rundgang.svelte';
import {
	LEERER_SEITENZUSTAND,
	naechsterIndex,
	passenderIndex,
	SCHRITTE,
	seiteVonPfad,
	vorherigerIndex,
	type RundgangZustand
} from './schritte';

/**
 * Deckt den geführten Rundgang ab (Migration 0051, hands-on gewünscht
 * 2026-10-02).
 *
 * Geprüft wird hier die FOLGE, nicht die Darstellung: dass der Rundgang eine
 * echte Bestellung von vorn bis hinten begleitet, dass er Schritte
 * überspringt, die gerade keinen Sinn haben, und -- der wichtigste Punkt --
 * dass er niemanden festhält. Der Scheinwerfer selbst (Messen, Positionieren)
 * steckt im Overlay und wird im Browser geprüft (e2e/rundgang.spec.ts).
 */

const LEER: RundgangZustand = { pfad: '/tables', ...LEERER_SEITENZUSTAND };

describe('seiteVonPfad', () => {
	it('unterscheidet Tischliste, einzelnen Tisch und Meine Bestellungen', () => {
		expect(seiteVonPfad('/tables')).toBe('tische');
		expect(seiteVonPfad('/tables/abc-123')).toBe('tisch');
		expect(seiteVonPfad('/my-orders')).toBe('meine');
		expect(seiteVonPfad('/my-orders?tisch=abc')).toBe('meine');
	});

	it('kennt keine Seite außerhalb der Bedienung', () => {
		// Dort liegt kein Schritt -- der Rundgang pausiert dann sichtbar,
		// statt sich auf einen beliebigen Schritt zu verstellen.
		expect(seiteVonPfad('/verwaltung/event')).toBe(null);
		expect(seiteVonPfad('/station/1')).toBe(null);
		expect(seiteVonPfad('/')).toBe(null);
	});
});

describe('Schrittfolge', () => {
	it('hat zu jeder Aufgabe auch eine Bedingung, die sie als erledigt erkennt', () => {
		for (const schritt of SCHRITTE) {
			// Andersherum ist erlaubt (eine Bedingung ohne Aufgabentext wäre nur
			// stumm), eine Aufgabe ohne Bedingung dagegen wäre eine Anweisung,
			// auf deren Erfüllung niemand wartet.
			if (schritt.aufgabe) expect(schritt.erledigt, schritt.id).toBeTypeOf('function');
		}
	});

	it('hat alle Texte in beiden Sprachen', () => {
		// TypeScript prüft, dass die Schlüssel existieren; hier geht es darum,
		// dass auch wirklich etwas dahintersteht -- ein leerer Schritt wäre im
		// Betrieb eine leere Sprechblase.
		for (const schritt of SCHRITTE) {
			for (const schluessel of [schritt.titel, schritt.text, schritt.aufgabe].filter((s) => s !== undefined)) {
				expect(de[schluessel], schluessel).toBeTruthy();
				expect(en[schluessel], schluessel).toBeTruthy();
			}
		}
	});

	it('führt in der Reihenfolge einer echten Bestellung über die drei Seiten', () => {
		const seiten = SCHRITTE.map((s) => s.seite);
		expect(seiten[0]).toBe('tische');
		expect(seiten.at(-1)).toBe('meine');
		// Kein Hin und Her: einmal Tischliste, einmal Tisch, einmal Meine
		// Bestellungen. Ein Rundgang, der zwischen Seiten springt, lässt sich
		// nicht mitlaufen.
		const wechsel = seiten.filter((seite, i) => i === 0 || seite !== seiten[i - 1]);
		expect(wechsel).toEqual(['tische', 'tisch', 'meine']);
	});
});

describe('naechsterIndex', () => {
	const index = (id: string) => SCHRITTE.findIndex((s) => s.id === id);

	it('überspringt den Bezahlen-Schritt, wenn am Tisch nichts offen ist', () => {
		// Den Knopf gibt es dann nicht -- ein Scheinwerfer darauf zeigte ins Leere.
		const ohneOffenes = { ...LEER, pfad: '/tables/a' };
		expect(naechsterIndex(index('status'), ohneOffenes)).toBe(index('wechsel'));
		expect(naechsterIndex(index('status'), { ...ohneOffenes, offenerBetrag: 7.5 })).toBe(index('bezahlen'));
	});

	it('überspringt den Warenkorb-Inhalt, wenn die Schublade zu ist', () => {
		const zu = { ...LEER, pfad: '/tables/a', warenkorbAnzahl: 1 };
		expect(naechsterIndex(index('warenkorb'), zu)).toBe(index('senden'));
		expect(naechsterIndex(index('warenkorb'), { ...zu, warenkorbOffen: true })).toBe(index('zeile'));
	});

	it('meldet hinter dem letzten Schritt "fertig"', () => {
		expect(naechsterIndex(SCHRITTE.length - 1, LEER)).toBe(SCHRITTE.length);
	});

	it('bleibt vor dem ersten Schritt stehen', () => {
		expect(vorherigerIndex(0, LEER)).toBe(0);
	});
});

describe('passenderIndex', () => {
	const index = (id: string) => SCHRITTE.findIndex((s) => s.id === id);

	it('geht zurück zur Tischwahl, wenn die Bedienung den Tisch wieder verlässt', () => {
		// Echter Fall: mitten in der Bestellung auf "zurück" -- der Rundgang
		// zeigte sonst auf einen Warenkorb-Knopf, den es auf der Tischliste
		// nicht gibt.
		expect(passenderIndex(index('senden'), { ...LEER, pfad: '/tables' })).toBe(index('tischwahl'));
	});

	it('lässt den Schritt stehen, solange die Seite passt', () => {
		expect(passenderIndex(index('senden'), { ...LEER, pfad: '/tables/a' })).toBe(index('senden'));
	});

	it('rührt nichts an, wenn die Seite gar nicht zur Bedienung gehört', () => {
		expect(passenderIndex(index('senden'), { ...LEER, pfad: '/verwaltung' })).toBe(index('senden'));
	});
});

describe('Ein ganzer Durchlauf', () => {
	beforeEach(() => {
		sessionStorage.clear();
		rundgang.beenden();
		rundgang.setzePfad('/tables');
		rundgang.beobachtungEnde();
	});

	/**
	 * Der eigentliche Prüfgegenstand: Eine Bedienung, die nichts anderes tut
	 * als das, was in den Aufgaben steht, kommt ohne einen einzigen
	 * "Weiter"-Tipp bis ans Ende der Bestellung -- genau das ist der Sinn
	 * eines Rundgangs, bei dem man selbst bestellt.
	 */
	it('schaltet von allein weiter, während die Bedienung die Aufgaben erledigt', () => {
		const schrittId = () => rundgang.schritt?.id;
		const aufTisch = (teil: Partial<Omit<RundgangZustand, 'pfad'>> = {}) => {
			rundgang.setzePfad('/tables/a');
			rundgang.beobachte({ ...LEERER_SEITENZUSTAND, ...teil });
			rundgang.pruefe();
		};

		rundgang.starten();
		expect(schrittId()).toBe('willkommen');

		// Erklärschritt -- hier wartet niemand auf eine Handlung.
		rundgang.weiter();
		expect(schrittId()).toBe('tischwahl');

		aufTisch();
		expect(schrittId()).toBe('artikel');

		aufTisch({ warenkorbAnzahl: 1 });
		expect(schrittId()).toBe('warenkorb');

		aufTisch({ warenkorbAnzahl: 1, warenkorbOffen: true });
		expect(schrittId()).toBe('zeile');

		rundgang.weiter();
		expect(schrittId()).toBe('senden');

		// Senden leert den Warenkorb und schließt die Schublade -- genau das
		// macht die Tischseite nach dem Absenden auch.
		aufTisch({ sendungen: 1 });
		expect(schrittId()).toBe('unterwegs');

		rundgang.weiter();
		expect(schrittId()).toBe('status');

		aufTisch({ sendungen: 1, statusOffen: true, offenerBetrag: 4 });
		expect(schrittId()).toBe('bezahlen');

		rundgang.weiter();
		expect(schrittId()).toBe('wechsel');

		rundgang.setzePfad('/my-orders');
		rundgang.beobachtungEnde();
		rundgang.pruefe();
		expect(schrittId()).toBe('aufraeumen');

		rundgang.weiter();
		expect(schrittId()).toBe('fertig');

		rundgang.weiter();
		expect(rundgang.aktiv).toBe(false);
	});

	/**
	 * Ohne diese Regel wäre "Zurück" auf einem erledigten Schritt wirkungslos:
	 * Die Bedingung ist ja weiterhin erfüllt (der Warenkorb bleibt voll) und
	 * würde einen im selben Augenblick wieder nach vorn werfen.
	 */
	it('springt nach "Zurück" nicht sofort wieder vorwärts', () => {
		rundgang.starten();
		rundgang.weiter();
		rundgang.setzePfad('/tables/a');
		rundgang.beobachte({ ...LEERER_SEITENZUSTAND, warenkorbAnzahl: 2 });
		rundgang.pruefe();
		expect(rundgang.schritt?.id).toBe('warenkorb');

		rundgang.zurueck();
		expect(rundgang.schritt?.id).toBe('artikel');
		rundgang.pruefe();
		expect(rundgang.schritt?.id).toBe('artikel');
		// ... und bietet dort einen Knopf an, statt auf eine längst erledigte
		// Aufgabe zu warten.
		expect(rundgang.manuell).toBe(true);

		rundgang.weiter();
		expect(rundgang.schritt?.id).toBe('warenkorb');
	});

	it('nimmt einen laufenden Rundgang nach dem Neuladen wieder auf -- ohne die Aufgabe erneut zu verlangen', () => {
		rundgang.starten();
		rundgang.weiter();
		const stand = rundgang.index;

		// Neuladen: aus `rundgang.aktiv = false` wird über den Sitzungsspeicher
		// wieder der alte Stand.
		rundgang.aktiv = false;
		rundgang.index = 0;
		rundgang.init();

		expect(rundgang.aktiv).toBe(true);
		expect(rundgang.index).toBe(stand);
		expect(rundgang.manuell).toBe(true);
	});

	it('vergisst den Rundgang, sobald er beendet wird', () => {
		rundgang.starten();
		rundgang.beenden();
		rundgang.init();
		expect(rundgang.aktiv).toBe(false);
	});
});
