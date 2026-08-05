import { describe, expect, it } from 'vitest';
import { computeGraceDisplay, findNewlyVanishedKeys } from './graceHold';

interface Item {
	key: string;
	label: string;
}

describe('findNewlyVanishedKeys', () => {
	it('findet Keys, die aus der vorigen Reihenfolge verschwunden sind', () => {
		const real: Item[] = [{ key: 'b', label: 'B' }];
		expect(findNewlyVanishedKeys(real, ['a', 'b', 'c'])).toEqual(['a', 'c']);
	});

	it('liefert eine leere Liste, wenn nichts verschwunden ist', () => {
		const real: Item[] = [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }];
		expect(findNewlyVanishedKeys(real, ['a', 'b'])).toEqual([]);
	});
});

describe('computeGraceDisplay', () => {
	it('zeigt ohne haltende Platzhalter einfach die reale Liste', () => {
		const real: Item[] = [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }];
		expect(computeGraceDisplay(real, ['a', 'b'], new Map())).toEqual(real);
	});

	it('fügt einen Platzhalter für einen verschwundenen Key an seiner alten Position ein', () => {
		const real: Item[] = [{ key: 'a', label: 'A' }, { key: 'c', label: 'C' }];
		const holding = new Map<string, Item>([['b', { key: 'b', label: 'B (verschwunden)' }]]);
		const result = computeGraceDisplay(real, ['a', 'b', 'c'], holding);
		expect(result.map((i) => i.key)).toEqual(['a', 'b', 'c']);
	});

	it('haltender Platzhalter am Ende, wenn die alte Position unbekannt ist', () => {
		const real: Item[] = [{ key: 'a', label: 'A' }];
		const holding = new Map<string, Item>([['x', { key: 'x', label: 'X' }]]);
		const result = computeGraceDisplay(real, ['a'], holding);
		expect(result.map((i) => i.key)).toEqual(['a', 'x']);
	});

	it('kein Platzhalter mehr, sobald der Key wieder in der realen Liste auftaucht (z. B. Undo während der Halte-Frist)', () => {
		const real: Item[] = [{ key: 'a', label: 'A' }, { key: 'b', label: 'B (zurückgeholt)' }];
		const holding = new Map<string, Item>([['b', { key: 'b', label: 'B (verschwunden)' }]]);
		const result = computeGraceDisplay(real, ['a', 'b'], holding);
		expect(result).toEqual([{ key: 'a', label: 'A' }, { key: 'b', label: 'B (zurückgeholt)' }]);
	});

	it('mehrere gleichzeitig haltende Platzhalter landen an ihren jeweiligen alten Positionen', () => {
		const real: Item[] = [{ key: 'c', label: 'C' }];
		const holding = new Map<string, Item>([
			['a', { key: 'a', label: 'A' }],
			['b', { key: 'b', label: 'B' }]
		]);
		const result = computeGraceDisplay(real, ['a', 'b', 'c'], holding);
		expect(result.map((i) => i.key)).toEqual(['a', 'b', 'c']);
	});
});
