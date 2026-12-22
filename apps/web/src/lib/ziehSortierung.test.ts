import { describe, expect, it } from 'vitest';
import { verschiebe, zielIndex } from './ziehSortierung';

describe('verschiebe', () => {
	it('nach unten und nach oben, Original bleibt', () => {
		const liste = ['a', 'b', 'c', 'd'];
		expect(verschiebe(liste, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
		expect(verschiebe(liste, 3, 1)).toEqual(['a', 'd', 'b', 'c']);
		expect(liste).toEqual(['a', 'b', 'c', 'd']);
	});
	it('unbekannte Stelle ändert nichts', () => {
		expect(verschiebe(['a'], 5, 0)).toEqual(['a']);
	});
});

describe('zielIndex', () => {
	const mitten = [20, 60, 100, 180];
	it('kleine Bewegung bleibt an Ort und Stelle', () => {
		expect(zielIndex(mitten, 1, 30)).toBe(1);
		expect(zielIndex(mitten, 1, -30)).toBe(1);
	});
	it('über mehrere Zeilen, auch bei ungleichen Höhen', () => {
		expect(zielIndex(mitten, 0, 90)).toBe(2);
		expect(zielIndex(mitten, 3, -130)).toBe(1);
	});
	it('über den Rand hinaus ist der Rand', () => {
		expect(zielIndex(mitten, 1, 9999)).toBe(3);
		expect(zielIndex(mitten, 1, -9999)).toBe(0);
	});
});
