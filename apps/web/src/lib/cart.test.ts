import { describe, expect, it } from 'vitest';
import { addUnit, applyLineChanges, cartCount, cartTotal, removeLine, type CartLine } from './cart';

const bier = { id: 'p-bier', name: 'Bier', price: 3.8 };
const radler = { id: 'p-radler', name: 'Radler', price: 3.5 };

function cartWith(qty: number): CartLine[] {
	let cart: CartLine[] = [];
	for (let i = 0; i < qty; i++) cart = addUnit(cart, bier);
	return cart;
}

describe('Warenkorb', () => {
	it('fasst gleiche Produkte in einer Zeile zusammen', () => {
		const cart = cartWith(3);
		expect(cart).toHaveLength(1);
		expect(cart[0].qty).toBe(3);
		expect(cartCount(cart)).toBe(3);
	});

	it('hält verschiedene Produkte getrennt', () => {
		const cart = addUnit(addUnit([], bier), radler);
		expect(cart).toHaveLength(2);
		expect(cartTotal(cart)).toBeCloseTo(7.3);
	});

	it('entfernt eine Zeile', () => {
		const cart = cartWith(2);
		expect(removeLine(cart, cart[0].lineId)).toHaveLength(0);
	});

	describe('Änderung auf alle', () => {
		it('wendet Sonderwunsch auf alle Einheiten an', () => {
			const cart = cartWith(3);
			const changed = applyLineChanges(
				cart,
				cart[0].lineId,
				{ qty: 3, note: 'ohne Eis', priceOverride: null },
				'all'
			);
			expect(changed).toHaveLength(1);
			expect(changed[0].qty).toBe(3);
			expect(changed[0].note).toBe('ohne Eis');
		});

		it('löscht die Zeile bei Menge 0', () => {
			const cart = cartWith(2);
			const changed = applyLineChanges(
				cart,
				cart[0].lineId,
				{ qty: 0, note: '', priceOverride: null },
				'all'
			);
			expect(changed).toHaveLength(0);
		});

		it('übernimmt einen Preis-Override für die Summe', () => {
			const cart = cartWith(2);
			const changed = applyLineChanges(
				cart,
				cart[0].lineId,
				{ qty: 2, note: '', priceOverride: 2.5 },
				'all'
			);
			expect(cartTotal(changed)).toBeCloseTo(5.0);
			expect(changed[0].basePrice).toBe(3.8);
		});
	});

	describe('Änderung nur auf eine Einheit', () => {
		it('spaltet eine Einheit mit Sonderwunsch ab und lässt den Rest unberührt', () => {
			const cart = cartWith(3);
			// qty = gewünschte Gesamtmenge (hier unverändert 3), nicht "wie viele abspalten".
			const changed = applyLineChanges(
				cart,
				cart[0].lineId,
				{ qty: 3, note: 'ohne Eis', priceOverride: null },
				'one'
			);

			expect(changed).toHaveLength(2);
			expect(cartCount(changed)).toBe(3);

			const plain = changed.find((l) => !l.note);
			const special = changed.find((l) => l.note === 'ohne Eis');
			expect(plain?.qty).toBe(2);
			expect(special?.qty).toBe(1);
		});

		it('spaltet mit Preis-Override ab, Gesamtsumme stimmt', () => {
			const cart = cartWith(2);
			const changed = applyLineChanges(
				cart,
				cart[0].lineId,
				{ qty: 2, note: '', priceOverride: 0 },
				'one'
			);
			// 1× regulär 3.80 + 1× auf 0 gesetzt
			expect(cartTotal(changed)).toBeCloseTo(3.8);
			expect(cartCount(changed)).toBe(2);
		});

		it('führt zusammen, wenn die Änderung dieselbe Variante erzeugt', () => {
			const cart = cartWith(3);
			const changed = applyLineChanges(
				cart,
				cart[0].lineId,
				{ qty: 3, note: '', priceOverride: null },
				'one'
			);
			// nichts geändert -> wieder eine einzige Zeile mit 3
			expect(changed).toHaveLength(1);
			expect(changed[0].qty).toBe(3);
		});

		it('verbraucht die ganze Zeile, wenn die Gesamtmenge bei 1 bleibt', () => {
			const cart = cartWith(1);
			const changed = applyLineChanges(
				cart,
				cart[0].lineId,
				{ qty: 1, note: 'scharf', priceOverride: null },
				'one'
			);
			expect(changed).toHaveLength(1);
			expect(changed[0].qty).toBe(1);
			expect(changed[0].note).toBe('scharf');
		});

		it('erhöht die Gesamtmenge und gibt nur der neuen Einheit den Sonderwunsch (Nutzerfall: mit + von 1 auf 2 erhöhen und dabei abspalten)', () => {
			const cart = cartWith(1);
			const changed = applyLineChanges(
				cart,
				cart[0].lineId,
				{ qty: 2, note: 'ohne Eis', priceOverride: null },
				'one'
			);

			expect(changed).toHaveLength(2);
			expect(cartCount(changed)).toBe(2);

			const plain = changed.find((l) => !l.note);
			const special = changed.find((l) => l.note === 'ohne Eis');
			expect(plain?.qty).toBe(1);
			expect(special?.qty).toBe(1);
		});
	});

	it('neue Einheiten desselben Produkts landen nicht in einer Zeile mit Sonderwunsch', () => {
		const cart = cartWith(2);
		const withNote = applyLineChanges(
			cart,
			cart[0].lineId,
			{ qty: 2, note: 'ohne Eis', priceOverride: null },
			'one'
		);
		const afterAdd = addUnit(withNote, bier);

		const plain = afterAdd.find((l) => !l.note);
		const special = afterAdd.find((l) => l.note === 'ohne Eis');
		expect(plain?.qty).toBe(2);
		expect(special?.qty).toBe(1);
	});
});
