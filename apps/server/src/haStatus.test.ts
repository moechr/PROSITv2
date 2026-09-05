import { describe, expect, it } from 'vitest';
import { lageAus } from './haStatus.js';

describe('lageAus', () => {
	it('warnt NIE, wo gar keine Redundanz erwartet wird', () => {
		// Der mit Abstand häufigste Fall: Demo, Werkbank, einzelner
		// Festserver. Ein Dauerhinweis "Reserve fehlt" wäre dort schlicht
		// falsch -- und würde nebenbei den Hinweis dort entwerten, wo er zählt.
		expect(lageAus(false, false, 0)).toBe('einzelbetrieb');
		expect(lageAus(false, true, 0)).toBe('einzelbetrieb');
	});

	it('meldet Normalbetrieb nur mit tatsächlich verbundenem Standby', () => {
		expect(lageAus(true, false, 1)).toBe('ok');
	});

	it('meldet Notbetrieb, wenn der Primary keinen Standby mehr hat', () => {
		// Der Zustand nach jedem Failover -- und der, der am 2026-09-05
		// unbemerkt blieb, weil bestellen und kassieren normal weiterliefen.
		expect(lageAus(true, false, 0)).toBe('ohne_reserve');
	});

	it('meldet einen schreibgeschützten Knoten als solchen', () => {
		// Hier scheitert Kassieren/Drucken mit 500 -- real passiert, als ein
		// Knoten die VIP hielt, dessen Datenbank noch Standby war.
		expect(lageAus(true, true, 0)).toBe('schreibgeschuetzt');
	});

	it('behandelt Schreibschutz als schwerer als eine fehlende Reserve', () => {
		expect(lageAus(true, true, 1)).toBe('schreibgeschuetzt');
	});

	it('erkennt den Split-Brain-Fall auf BEIDEN Knoten als Notbetrieb', () => {
		// Beim echten Split-Brain (2026-09-05) war jeder der beiden Knoten
		// ein Primary ohne Standby -- beide hätten damit gewarnt, obwohl
		// keiner von der Existenz des anderen wusste. Genau deshalb hängt
		// die Warnung an "habe ICH eine Reserve" statt an einer Aussage über
		// den Partner, die ein abgeschnittener Knoten gar nicht treffen kann.
		expect(lageAus(true, false, 0)).toBe('ohne_reserve');
	});
});
