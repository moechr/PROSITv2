import { describe, expect, it } from 'vitest';
import { computeAvailability } from './availability.js';

describe('computeAvailability', () => {
	it('ein Blatt ohne Bestandsführung (stock null) ist immer verfügbar', () => {
		const result = computeAvailability([{ id: 'bier', stock: null }], []);
		expect(result.get('bier')).toBe(true);
	});

	it('ein Blatt mit Bestand 0 ist nicht verfügbar', () => {
		const result = computeAvailability([{ id: 'pommes', stock: 0 }], []);
		expect(result.get('pommes')).toBe(false);
	});

	it('ein Kombiprodukt ist verfügbar, solange jede Zutat verfügbar ist', () => {
		const products = [
			{ id: 'currywurst', stock: 5 },
			{ id: 'pommes', stock: 3 },
			{ id: 'currywurst-mit-pommes', stock: null }
		];
		const edges = [
			{ productId: 'currywurst-mit-pommes', ingredientId: 'currywurst' },
			{ productId: 'currywurst-mit-pommes', ingredientId: 'pommes' }
		];
		expect(computeAvailability(products, edges).get('currywurst-mit-pommes')).toBe(true);
	});

	it('teilt sich eine Zutat aus: geht die Basis auf 0, betrifft es beide Gerichte gleichzeitig', () => {
		const products = [
			{ id: 'currywurst', stock: 0 },
			{ id: 'pommes', stock: 3 },
			{ id: 'semmel', stock: 10 },
			{ id: 'currywurst-mit-pommes', stock: null },
			{ id: 'currywurst-mit-semmel', stock: null }
		];
		const edges = [
			{ productId: 'currywurst-mit-pommes', ingredientId: 'currywurst' },
			{ productId: 'currywurst-mit-pommes', ingredientId: 'pommes' },
			{ productId: 'currywurst-mit-semmel', ingredientId: 'currywurst' },
			{ productId: 'currywurst-mit-semmel', ingredientId: 'semmel' }
		];
		const result = computeAvailability(products, edges);
		expect(result.get('currywurst-mit-pommes')).toBe(false);
		expect(result.get('currywurst-mit-semmel')).toBe(false);
		// Die Zutaten selbst bleiben von der Frage unberührt, nur weil sie in einem
		// nicht verfügbaren Gericht stecken.
		expect(result.get('pommes')).toBe(true);
	});

	it('geht rekursiv durch mehrstufige Kombiprodukte (Kombi aus Kombi)', () => {
		const products = [
			{ id: 'basis', stock: 0 },
			{ id: 'zwischenprodukt', stock: null },
			{ id: 'menue', stock: null }
		];
		const edges = [
			{ productId: 'zwischenprodukt', ingredientId: 'basis' },
			{ productId: 'menue', ingredientId: 'zwischenprodukt' }
		];
		expect(computeAvailability(products, edges).get('menue')).toBe(false);
	});

	it('bricht bei einer zirkulären Referenz sicher ab statt in eine Endlosschleife zu laufen', () => {
		const products = [
			{ id: 'a', stock: null },
			{ id: 'b', stock: null }
		];
		const edges = [
			{ productId: 'a', ingredientId: 'b' },
			{ productId: 'b', ingredientId: 'a' }
		];
		expect(computeAvailability(products, edges).get('a')).toBe(false);
	});
});
