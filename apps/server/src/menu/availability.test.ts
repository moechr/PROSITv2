import { describe, expect, it } from 'vitest';
import { computeAvailability, computeRemainingStock } from './availability.js';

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

describe('computeRemainingStock', () => {
	it('liefert null (unbegrenzt) für ein Blatt ohne Bestandsführung', () => {
		expect(computeRemainingStock([{ id: 'bier', stock: null }], []).get('bier')).toBeNull();
	});

	it('liefert die rohe Stückzahl für ein Blatt', () => {
		expect(computeRemainingStock([{ id: 'pommes', stock: 7 }], []).get('pommes')).toBe(7);
	});

	it('ist bei einem Kombiprodukt das Minimum über die Zutaten', () => {
		const products = [
			{ id: 'currywurst', stock: 5 },
			{ id: 'pommes', stock: 3 },
			{ id: 'currywurst-mit-pommes', stock: null }
		];
		const edges = [
			{ productId: 'currywurst-mit-pommes', ingredientId: 'currywurst' },
			{ productId: 'currywurst-mit-pommes', ingredientId: 'pommes' }
		];
		expect(computeRemainingStock(products, edges).get('currywurst-mit-pommes')).toBe(3);
	});

	it('ignoriert unbegrenzte Zutaten beim Minimum, solange mindestens eine begrenzt ist', () => {
		const products = [
			{ id: 'zapfbier', stock: null },
			{ id: 'glas', stock: 4 },
			{ id: 'bier-serviert', stock: null }
		];
		const edges = [
			{ productId: 'bier-serviert', ingredientId: 'zapfbier' },
			{ productId: 'bier-serviert', ingredientId: 'glas' }
		];
		expect(computeRemainingStock(products, edges).get('bier-serviert')).toBe(4);
	});

	it('bleibt unbegrenzt, wenn wirklich alle Zutaten unbegrenzt sind', () => {
		const products = [
			{ id: 'a', stock: null },
			{ id: 'b', stock: null },
			{ id: 'kombi', stock: null }
		];
		const edges = [
			{ productId: 'kombi', ingredientId: 'a' },
			{ productId: 'kombi', ingredientId: 'b' }
		];
		expect(computeRemainingStock(products, edges).get('kombi')).toBeNull();
	});
});
