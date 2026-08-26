import { describe, expect, it } from 'vitest';
import { frischStorniert, offeneRueckerstattungen, offeneZubereitung, unbezahlteZeilen } from './waiterHistory.svelte';
import type { ServerLine, ServerOrder } from './orderstate/orderStatus';

function line(overrides: Partial<ServerLine> = {}): ServerLine {
	return {
		lineId: 'l1',
		productId: 'p1',
		name: 'Bier 0,5l',
		qty: 1,
		price: 4,
		stationId: 's1',
		status: 'offen',
		orderedAt: Date.now(),
		releasedAt: Date.now(),
		...overrides
	};
}

function order(lines: ServerLine[]): ServerOrder {
	return { id: 'o1', tableId: 't1', tableLabel: 'Tisch 1', waiterName: 'Manuel', createdAt: Date.now(), lines };
}

describe('offeneZubereitung', () => {
	it('zählt offen und in_arbeit, nicht fertig/serviert/storniert', () => {
		const orders = [
			order([
				line({ status: 'offen' }),
				line({ lineId: 'l2', status: 'in_arbeit' }),
				line({ lineId: 'l3', status: 'fertig' }),
				line({ lineId: 'l4', status: 'serviert' }),
				line({ lineId: 'l5', status: 'storniert' })
			])
		];
		expect(offeneZubereitung(orders)).toBe(2);
	});

	it('ist 0 ohne Bestellungen', () => {
		expect(offeneZubereitung([])).toBe(0);
	});
});

describe('unbezahlteZeilen', () => {
	it('zählt Zeilen, deren bezahlte Menge unter der bestellten liegt', () => {
		const orders = [
			order([
				line({ qty: 2, paidQty: 0 }),
				line({ lineId: 'l2', qty: 2, paidQty: 1 }),
				line({ lineId: 'l3', qty: 2, paidQty: 2 })
			])
		];
		expect(unbezahlteZeilen(orders)).toBe(2);
	});

	it('ignoriert stornierte Zeilen, auch wenn nie bezahlt', () => {
		const orders = [order([line({ status: 'storniert', qty: 1, paidQty: 0 })])];
		expect(unbezahlteZeilen(orders)).toBe(0);
	});

	it('behandelt fehlendes paidQty als 0 (unbezahlt)', () => {
		const orders = [order([line({ qty: 1, paidQty: undefined })])];
		expect(unbezahlteZeilen(orders)).toBe(1);
	});
});

describe('frischStorniert', () => {
	it('zählt eine gerade eben stornierte Zeile', () => {
		const orders = [order([line({ status: 'storniert', cancelledAt: Date.now() })])];
		expect(frischStorniert(orders)).toBe(1);
	});

	it('zählt eine vor über 20 Minuten stornierte Zeile nicht mehr', () => {
		const orders = [order([line({ status: 'storniert', cancelledAt: Date.now() - 21 * 60 * 1000 })])];
		expect(frischStorniert(orders)).toBe(0);
	});

	it('ignoriert nicht-stornierte Zeilen unabhängig von cancelledAt', () => {
		const orders = [order([line({ status: 'fertig', cancelledAt: Date.now() })])];
		expect(frischStorniert(orders)).toBe(0);
	});
});

describe('offeneRueckerstattungen', () => {
	it('zählt eine stornierte, bereits bezahlte, nicht abgehakte Position', () => {
		const orders = [order([line({ status: 'storniert', paidAmount: 4 })])];
		expect(offeneRueckerstattungen(orders, new Set())).toBe(1);
	});

	it('ignoriert eine bereits abgehakte Rückerstattung', () => {
		const orders = [order([line({ status: 'storniert', paidAmount: 4 })])];
		expect(offeneRueckerstattungen(orders, new Set(['l1']))).toBe(0);
	});

	it('ignoriert stornierte, aber nie bezahlte Positionen -- da ist nichts zurückzugeben', () => {
		const orders = [order([line({ status: 'storniert', paidAmount: 0 })])];
		expect(offeneRueckerstattungen(orders, new Set())).toBe(0);
	});

	it('kennt kein Zeitfenster -- bleibt bis zum Abhaken bestehen, egal wie alt', () => {
		const orders = [order([line({ status: 'storniert', paidAmount: 4, cancelledAt: Date.now() - 999 * 60 * 1000 })])];
		expect(offeneRueckerstattungen(orders, new Set())).toBe(1);
	});
});
