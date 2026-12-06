import { describe, expect, it } from 'vitest';
import { sortiereGruppen } from './stationSortierung';

const g = (name: string, qty: number, oldestOrderedAt: number, key = name) => ({ key, name, qty, oldestOrderedAt });

describe('sortiereGruppen', () => {
	it('Wartezeit: Gleichstand entscheidet der Name -- unabhängig von der Eingangsreihenfolge', () => {
		// Radler und Weizen aus derselben Bestellung: dieselbe Wartezeit.
		const a = [g('Weizen', 1, 100), g('Radler', 1, 100), g('Bier', 2, 200)];
		const b = [g('Radler', 1, 100), g('Bier', 2, 200), g('Weizen', 1, 100)];
		expect(sortiereGruppen(a, 'wait').map((x) => x.name)).toEqual(['Radler', 'Weizen', 'Bier']);
		expect(sortiereGruppen(b, 'wait').map((x) => x.name)).toEqual(['Radler', 'Weizen', 'Bier']);
	});

	it('Anzahl: Gleichstand entscheidet der Name', () => {
		expect(sortiereGruppen([g('Spezi', 1, 1), g('Bier', 3, 2), g('Cola', 1, 3)], 'qty').map((x) => x.name)).toEqual([
			'Bier',
			'Cola',
			'Spezi'
		]);
	});

	it('gleicher Name mit verschiedenen Zutaten bleibt in fester Reihenfolge', () => {
		const x = [g('Cocktail', 1, 5, 'k2'), g('Cocktail', 1, 5, 'k1')];
		expect(sortiereGruppen(x, 'wait').map((y) => y.key)).toEqual(['k1', 'k2']);
		expect(sortiereGruppen([...x].reverse(), 'wait').map((y) => y.key)).toEqual(['k1', 'k2']);
	});

	it('verändert die übergebene Liste nicht', () => {
		const x = [g('B', 1, 2), g('A', 1, 1)];
		sortiereGruppen(x, 'name');
		expect(x.map((y) => y.name)).toEqual(['B', 'A']);
	});
});
