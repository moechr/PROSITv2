import { describe, expect, it } from 'vitest';
import { formatPrepMinutes, isLowStock, LOW_STOCK_THRESHOLD, type Product } from './catalog.svelte';

function product(overrides: Partial<Product> = {}): Pick<Product, 'stock' | 'available'> {
	return { stock: null, available: true, ...overrides };
}

describe('isLowStock', () => {
	it('ist nie knapp ohne Bestandsführung (stock null)', () => {
		expect(isLowStock(product({ stock: null }))).toBe(false);
	});

	it('ist nie knapp, wenn schon ausverkauft (available false)', () => {
		expect(isLowStock(product({ stock: 0, available: false }))).toBe(false);
	});

	it('ist knapp, wenn der Bestand auf oder unter dem Schwellwert liegt', () => {
		expect(isLowStock(product({ stock: LOW_STOCK_THRESHOLD }))).toBe(true);
		expect(isLowStock(product({ stock: 1 }))).toBe(true);
	});

	it('ist nicht knapp, wenn deutlich über dem Schwellwert', () => {
		expect(isLowStock(product({ stock: LOW_STOCK_THRESHOLD + 1 }))).toBe(false);
	});
});

describe('formatPrepMinutes', () => {
	it('liefert nichts ohne gepflegten Wert -- lieber nichts als eine erfundene Zahl', () => {
		expect(formatPrepMinutes(null)).toBeNull();
	});

	it('rundet auf ganze Minuten', () => {
		expect(formatPrepMinutes(150)).toBe('dauert normalerweise ~3 Min'); // 2,5 Min -> aufgerundet
		expect(formatPrepMinutes(300)).toBe('dauert normalerweise ~5 Min');
	});

	it('zeigt mindestens 1 Minute, nie 0', () => {
		expect(formatPrepMinutes(10)).toBe('dauert normalerweise ~1 Min');
	});
});
