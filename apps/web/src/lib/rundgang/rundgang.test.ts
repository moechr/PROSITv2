import { beforeEach, describe, expect, it } from 'vitest';
import { de } from '$lib/i18n/de';
import { en } from '$lib/i18n/en';
import { rundgang } from './rundgang.svelte';
import {
	folgeIndex,
	lageVonZustand,
	LEERER_SEITENZUSTAND,
	naechsterIndex,
	SCHRITTE,
	seiteVonPfad,
	vorherigerIndex,
	wartetAufBedienung,
	type RundgangZustand
} from './schritte';

/**
 * Deckt den geführten Rundgang ab (Migration 0051, hands-on gewünscht
 * 2026-10-02).
 *
 * Geprüft wird die FOLGE, nicht die Darstellung -- und seit dem Umbau auf
 * Lagen (hands-on gemeldet 2026-10-03: "wenn man sich vertippt ist der
 * rundgang auch asynchron") vor allem das: dass der Rundgang der Bedienung
 * FOLGT, statt sie zu führen. Der Scheinwerfer selbst (Messen, Einklappen)
 * steckt im Overlay und wird im Browser geprüft (e2e/rundgang.spec.ts).
 */

const LEER: RundgangZustand = { pfad: '/tables', ...LEERER_SEITENZUSTAND };
const TISCH = '/tables/abc-123';
const index = (id: string) => SCHRITTE.findIndex((s) => s.id === id);

describe('lageVonZustand', () => {
	it('liest die Lage aus Pfad und Seitenzustand', () => {
		expect(lageVonZustand(LEER)).toBe('tischliste');
		expect(lageVonZustand({ ...LEER, pfad: TISCH })).toBe('tisch-frei');
		expect(lageVonZustand({ ...LEER, pfad: TISCH, warenkorbAnzahl: 2 })).toBe('korb-voll');
		expect(lageVonZustand({ ...LEER, pfad: TISCH, warenkorbAnzahl: 2, warenkorbOffen: true })).toBe('korb-auf');
		expect(lageVonZustand({ ...LEER, pfad: TISCH, sendungen: 1 })).toBe('gesendet');
		expect(lageVonZustand({ ...LEER, pfad: TISCH, sendungen: 1, statusOffen: true })).toBe('status');
		expect(lageVonZustand({ ...LEER, pfad: '/my-orders' })).toBe('meine');
	});

	it('kennt keine Lage außerhalb der Bedienung', () => {
		// Dort liegt kein Schritt -- der Rundgang pausiert dann sichtbar,
		// statt sich auf einen beliebigen Schritt zu verstellen.
		expect(lageVonZustand({ ...LEER, pfad: '/verwaltung/event' })).toBe(null);
		expect(lageVonZustand({ ...LEER, pfad: '/station/1' })).toBe(null);
		expect(lageVonZustand({ ...LEER, pfad: '/' })).toBe(null);
	});

	it('zeigt die oberste Schicht: Schublade vor Status vor Korb', () => {
		// So, wie es auf dem Bildschirm übereinanderliegt -- sonst zeigte der
		// Rundgang auf etwas, das gerade verdeckt ist.
		const alles = { ...LEER, pfad: TISCH, warenkorbAnzahl: 1, warenkorbOffen: true, statusOffen: true, sendungen: 1 };
		expect(lageVonZustand(alles)).toBe('korb-auf');
		expect(lageVonZustand({ ...alles, warenkorbOffen: false })).toBe('status');
	});
});

describe('Schrittfolge', () => {
	it('hat zu jeder Aufgabe auch einen Lagewechsel, den der Rundgang bemerken kann', () => {
		for (let i = 0; i < SCHRITTE.length; i++) {
			if (!SCHRITTE[i].aufgabe) continue;
			const naechster = SCHRITTE[i + 1];
			// Eine Aufgabe, nach der dieselbe Lage weitergilt, könnte niemand
			// erfüllen -- der Rundgang bemerkte sie nie und bliebe stehen.
			expect(naechster?.lage, SCHRITTE[i].id).not.toBe(SCHRITTE[i].lage);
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

	it('führt in der Reihenfolge einer echten Bestellung durch die Lagen', () => {
		const lagen = SCHRITTE.map((s) => s.lage);
		const wechsel = lagen.filter((lage, i) => i === 0 || lage !== lagen[i - 1]);
		// Kein Hin und Her: jede Lage genau einmal, in der Reihenfolge, in der
		// eine Bestellung tatsächlich entsteht.
		expect(wechsel).toEqual(['tischliste', 'tisch-frei', 'korb-voll', 'korb-auf', 'gesendet', 'status', 'meine']);
	});
});

describe('wartetAufBedienung', () => {
	it('wartet, wenn als Nächstes eine andere Lage kommt', () => {
		expect(wartetAufBedienung(index('tischwahl'), LEER)).toBe(true);
		expect(wartetAufBedienung(index('senden'), { ...LEER, pfad: TISCH, warenkorbOffen: true })).toBe(true);
	});

	it('blättert von Hand, wenn der nächste Schritt dieselbe Lage erklärt', () => {
		expect(wartetAufBedienung(index('willkommen'), LEER)).toBe(false);
		expect(wartetAufBedienung(index('zeile'), { ...LEER, pfad: TISCH, warenkorbOffen: true })).toBe(false);
	});

	it('wartet am letzten Schritt auf nichts mehr', () => {
		expect(wartetAufBedienung(SCHRITTE.length - 1, { ...LEER, pfad: '/my-orders' })).toBe(false);
	});
});

describe('naechsterIndex', () => {
	it('überspringt den Bezahlen-Schritt, wenn am Tisch nichts offen ist', () => {
		// Den Knopf gibt es dann nicht -- ein Scheinwerfer darauf zeigte ins Leere.
		const amTisch = { ...LEER, pfad: TISCH, sendungen: 1, statusOffen: true };
		expect(naechsterIndex(index('status'), amTisch)).toBe(index('wechsel'));
		expect(naechsterIndex(index('status'), { ...amTisch, offenerBetrag: 7.5 })).toBe(index('bezahlen'));
	});

	it('meldet hinter dem letzten Schritt "fertig"', () => {
		expect(naechsterIndex(SCHRITTE.length - 1, LEER)).toBe(SCHRITTE.length);
	});

	it('bleibt vor dem ersten Schritt stehen', () => {
		expect(vorherigerIndex(0, LEER)).toBe(0);
	});
});

describe('folgeIndex', () => {
	it('bleibt stehen, solange die Lage zum Schritt passt', () => {
		// Der Normalfall: lesen, ohne dass etwas springt.
		expect(folgeIndex(index('tischwahl'), LEER)).toBe(index('tischwahl'));
		expect(folgeIndex(index('zeile'), { ...LEER, pfad: TISCH, warenkorbOffen: true })).toBe(index('zeile'));
	});

	it('geht einen vor, sobald die Bedienung die nächste Lage herstellt', () => {
		expect(folgeIndex(index('tischwahl'), { ...LEER, pfad: TISCH })).toBe(index('artikel'));
		expect(folgeIndex(index('artikel'), { ...LEER, pfad: TISCH, warenkorbAnzahl: 1 })).toBe(index('warenkorb'));
	});

	it('überspringt dabei keine Schritte, die noch niemand gesehen hat', () => {
		// Status mitten in der Artikelauswahl aufgeklappt: Die Lage "status"
		// gehört zu einem Schritt WEIT vorn. Vorzuspringen hieße, die halbe
		// Bestellung zu überspringen -- also bleibt der Rundgang stehen und
		// wartet, bis sie wieder zuklappt.
		const verirrt = { ...LEER, pfad: TISCH, statusOffen: true };
		expect(folgeIndex(index('artikel'), verirrt)).toBe(index('artikel'));
		expect(folgeIndex(index('artikel'), { ...LEER, pfad: TISCH })).toBe(index('artikel'));
	});

	it('geht zurück, wenn die Bedienung eine frühere Lage wiederherstellt', () => {
		// Genau der gemeldete Fall (2026-10-03): vertippt, Warenkorb wieder zu
		// -- der Rundgang zeigte vorher weiter auf die Schublade, die gar
		// nicht mehr offen war.
		expect(folgeIndex(index('senden'), { ...LEER, pfad: TISCH, warenkorbAnzahl: 1 })).toBe(index('warenkorb'));
		// Mitten in der Bestellung zurück zur Tischliste.
		expect(folgeIndex(index('senden'), LEER)).toBe(index('tischwahl'));
		// Und aus "Meine Bestellungen" zurück an den Tisch -- auf den am
		// weitesten fortgeschrittenen Schritt dieser Lage, nicht zurück auf
		// deren Erklärung.
		expect(folgeIndex(index('aufraeumen'), { ...LEER, pfad: TISCH, sendungen: 1 })).toBe(index('status'));
	});

	it('springt über Schritte, die der Stand ohnehin schon beweist', () => {
		// Echter Fall: Ein Tisch mit einem liegengebliebenen Warenkorb-Entwurf
		// (die Tischseite hebt ihn in localStorage auf). "Artikel aufnehmen"
		// ist dann erledigt, bevor der Rundgang es gesehen hat -- er soll
		// nicht auf "Tipp einen Tisch an" stehen bleiben, während die
		// Bedienung längst am Tisch steht.
		expect(folgeIndex(index('tischwahl'), { ...LEER, pfad: TISCH, warenkorbAnzahl: 2 })).toBe(index('warenkorb'));
	});

	it('rührt nichts an, solange die Bedienung außerhalb der Bedienung unterwegs ist', () => {
		expect(folgeIndex(index('senden'), { ...LEER, pfad: '/verwaltung' })).toBe(index('senden'));
	});

	it('geht nicht auf einen Schritt zurück, den es gerade nicht gibt', () => {
		// Zurück in die Status-Lage, aber ohne offenen Betrag: "Kassieren"
		// zeigt auf einen Knopf, den es dann nicht gibt -- also "Deine ganze
		// Schicht" statt dessen.
		const status = { ...LEER, pfad: TISCH, sendungen: 1, statusOffen: true };
		expect(folgeIndex(index('aufraeumen'), status)).toBe(index('wechsel'));
		expect(folgeIndex(index('aufraeumen'), { ...status, offenerBetrag: 4 })).toBe(index('wechsel'));
	});
});

describe('Ein ganzer Durchlauf', () => {
	beforeEach(() => {
		sessionStorage.clear();
		rundgang.beenden();
		rundgang.setzePfad('/tables');
		rundgang.beobachtungEnde();
	});

	const schrittId = () => rundgang.schritt?.id;
	const amTisch = (teil: Partial<Omit<RundgangZustand, 'pfad'>> = {}) => {
		rundgang.setzePfad(TISCH);
		rundgang.beobachte({ ...LEERER_SEITENZUSTAND, ...teil });
		rundgang.pruefe();
	};

	/**
	 * Der eigentliche Prüfgegenstand: Eine Bedienung, die nichts anderes tut
	 * als das, was in den Aufgaben steht, kommt ohne einen einzigen
	 * "Weiter"-Tipp durch die Bestellung -- genau das ist der Sinn eines
	 * Rundgangs, bei dem man selbst bestellt.
	 */
	it('schaltet von allein weiter, während die Bedienung die Aufgaben erledigt', () => {
		rundgang.starten();
		expect(schrittId()).toBe('willkommen');

		// Erklärschritt -- hier wartet niemand auf eine Handlung.
		expect(rundgang.wartet).toBe(false);
		rundgang.weiter();
		expect(schrittId()).toBe('tischwahl');
		expect(rundgang.wartet).toBe(true);

		amTisch();
		expect(schrittId()).toBe('artikel');

		amTisch({ warenkorbAnzahl: 1 });
		expect(schrittId()).toBe('warenkorb');

		amTisch({ warenkorbAnzahl: 1, warenkorbOffen: true });
		expect(schrittId()).toBe('zeile');

		rundgang.weiter();
		expect(schrittId()).toBe('senden');

		// Senden leert den Warenkorb und schließt die Schublade -- genau das
		// macht die Tischseite nach dem Absenden auch.
		amTisch({ sendungen: 1 });
		expect(schrittId()).toBe('unterwegs');

		rundgang.weiter();
		expect(schrittId()).toBe('status');

		amTisch({ sendungen: 1, statusOffen: true, offenerBetrag: 4 });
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
	 * Der Fall, der den Umbau ausgelöst hat (hands-on, 2026-10-03): Wer sich
	 * vertippt, soll den Rundgang dort wiederfinden, wo er selbst gerade ist.
	 */
	it('folgt einem Fehltipp, statt stehen zu bleiben', () => {
		rundgang.starten();
		rundgang.weiter();
		amTisch({ warenkorbAnzahl: 1, warenkorbOffen: true });
		// Zwei Lagen auf einmal (Artikel antippen UND Schublade auf, bevor der
		// nächste Herzschlag kommt) -- beides ist durch den Stand belegt.
		expect(schrittId()).toBe('zeile');

		// Schublade versehentlich wieder zu.
		amTisch({ warenkorbAnzahl: 1 });
		expect(schrittId()).toBe('warenkorb');

		// Und wieder auf: der Rundgang zieht erneut nach.
		amTisch({ warenkorbAnzahl: 1, warenkorbOffen: true });
		expect(schrittId()).toBe('zeile');

		// Ganz zurück zur Tischliste.
		rundgang.setzePfad('/tables');
		rundgang.beobachtungEnde();
		rundgang.pruefe();
		expect(schrittId()).toBe('tischwahl');
	});

	it('pausiert außerhalb der Bedienung und steht beim Zurückkommen noch da', () => {
		rundgang.starten();
		rundgang.weiter();
		amTisch({ warenkorbAnzahl: 1 });
		expect(schrittId()).toBe('warenkorb');

		rundgang.setzePfad('/verwaltung/event');
		rundgang.beobachtungEnde();
		rundgang.pruefe();
		expect(schrittId()).toBe('warenkorb');
	});

	it('bietet "Zurück" nur innerhalb derselben Lage an', () => {
		rundgang.starten();
		// Erster Schritt: nichts dahinter.
		expect(rundgang.kannZurueck).toBe(false);
		rundgang.weiter();
		// "Zuerst der Tisch" erklärt dieselbe Tischliste wie der Willkommensschritt.
		expect(rundgang.kannZurueck).toBe(true);

		amTisch();
		expect(schrittId()).toBe('artikel');
		// Zurück hieße "Tisch wählen" -- auf einer Seite, auf der die Liste
		// gar nicht steht. Gibt es deshalb nicht.
		expect(rundgang.kannZurueck).toBe(false);
	});

	it('nimmt einen laufenden Rundgang nach dem Neuladen wieder auf', () => {
		rundgang.starten();
		rundgang.weiter();
		const stand = rundgang.index;

		rundgang.aktiv = false;
		rundgang.index = 0;
		rundgang.init();

		expect(rundgang.aktiv).toBe(true);
		expect(rundgang.index).toBe(stand);
	});

	it('vergisst den Rundgang, sobald er beendet wird', () => {
		rundgang.starten();
		rundgang.beenden();
		rundgang.init();
		expect(rundgang.aktiv).toBe(false);
	});
});

describe('seiteVonPfad', () => {
	it('unterscheidet Tischliste, einzelnen Tisch und Meine Bestellungen', () => {
		expect(seiteVonPfad('/tables')).toBe('tische');
		expect(seiteVonPfad('/tables/abc-123')).toBe('tisch');
		expect(seiteVonPfad('/my-orders?tisch=abc')).toBe('meine');
		expect(seiteVonPfad('/verwaltung')).toBe(null);
	});
});
