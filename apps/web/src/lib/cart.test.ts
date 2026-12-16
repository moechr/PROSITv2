import { describe, expect, it } from 'vitest';
import { addMixedUnit, addUnit, applyLineChanges, cartCount, cartTotal, removeLine, removeUnit, setMix, type CartLine } from './cart';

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

/**
 * Zusammengestellte Getränke (Migration 0037, hands-on gewünscht 2026-08-27).
 *
 * Der Schwerpunkt liegt auf dem Verschmelzen: Die Zusammenstellung gehört zur
 * Identität einer Zeile, und genau dort wäre ein Fehler am teuersten -- zwei
 * Cocktails würden zu einem, und eine Zusammenstellung wäre lautlos weg.
 */
describe('zusammengestellte Getränke', () => {
	const cocktail = { id: 'p-cocktail', name: 'Cocktail', price: 6.5 };
	const wodka = { ingredientId: 'z-wodka', name: 'Wodka', qty: 1 };
	const maracuja = { ingredientId: 'z-maracuja', name: 'Maracuja', qty: 1 };

	it('legt eine Zeile mit den gewählten Zutaten an', () => {
		const cart = addMixedUnit([], cocktail, [wodka, maracuja]);
		expect(cart).toHaveLength(1);
		expect(cart[0].components).toEqual([wodka, maracuja]);
		expect(cart[0].qty).toBe(1);
	});

	it('fasst zwei GLEICHE Zusammenstellungen zu einer Zeile zusammen', () => {
		let cart = addMixedUnit([], cocktail, [wodka, maracuja]);
		cart = addMixedUnit(cart, cocktail, [wodka, maracuja]);
		expect(cart).toHaveLength(1);
		expect(cart[0].qty).toBe(2);
	});

	it('erkennt dieselbe Auswahl auch in anderer Reihenfolge als gleich', () => {
		let cart = addMixedUnit([], cocktail, [wodka, maracuja]);
		cart = addMixedUnit(cart, cocktail, [maracuja, wodka]);
		expect(cart, 'Reihenfolge der Zutaten darf keine zweite Zeile erzeugen').toHaveLength(1);
		expect(cart[0].qty).toBe(2);
	});

	it('hält zwei VERSCHIEDENE Zusammenstellungen als eigene Zeilen auseinander', () => {
		let cart = addMixedUnit([], cocktail, [wodka, maracuja]);
		cart = addMixedUnit(cart, cocktail, [wodka]);
		expect(cart, 'unterschiedliche Cocktails wurden verschmolzen').toHaveLength(2);
	});

	it('unterscheidet nach Menge je Zutat -- doppelter Wodka ist ein anderes Getränk', () => {
		let cart = addMixedUnit([], cocktail, [wodka]);
		cart = addMixedUnit(cart, cocktail, [{ ...wodka, qty: 2 }]);
		expect(cart).toHaveLength(2);
	});

	it('behält die Zutaten, wenn eine Einheit mit eigenem Sonderwunsch abgespalten wird', () => {
		let cart = addMixedUnit([], cocktail, [wodka, maracuja]);
		cart = addMixedUnit(cart, cocktail, [wodka, maracuja]);
		const lineId = cart[0].lineId;

		cart = applyLineChanges(cart, lineId, { qty: 2, note: 'wenig Eis', priceOverride: null }, 'one');

		expect(cart).toHaveLength(2);
		for (const line of cart) {
			expect(line.components, 'abgespaltene Einheit verlor ihre Zutaten').toEqual([wodka, maracuja]);
		}
	});

	it('verschmilzt eine zurückgenommene Änderung wieder zu einer Zeile', () => {
		let cart = addMixedUnit([], cocktail, [wodka]);
		cart = addMixedUnit(cart, cocktail, [wodka]);
		const lineId = cart[0].lineId;
		// Aufspalten ...
		cart = applyLineChanges(cart, lineId, { qty: 2, note: 'ohne Eis', priceOverride: null }, 'one');
		expect(cart).toHaveLength(2);
		// ... und den Sonderwunsch wieder zurücknehmen.
		const gesplittet = cart.find((l) => l.note === 'ohne Eis')!;
		cart = applyLineChanges(cart, gesplittet.lineId, { qty: 1, note: '', priceOverride: null }, 'all');
		expect(cart, 'identische Zeilen blieben getrennt').toHaveLength(1);
		expect(cart[0].qty).toBe(2);
	});
});

describe('Einheit abziehen (Minus an der Kachel)', () => {
	const bier = { id: 'bier', name: 'Bier', price: 4 };

	it('zieht eine Einheit ab und entfernt die Zeile bei der letzten', () => {
		let cart = addUnit(addUnit([], bier), bier);
		cart = removeUnit(cart, 'bier');
		expect(cartCount(cart)).toBe(1);
		cart = removeUnit(cart, 'bier');
		expect(cart).toEqual([]);
	});

	it('lässt einen Sonderwunsch stehen, solange es eine schlichte Einheit gibt', () => {
		let cart = addUnit(addUnit([], bier), bier);
		cart = applyLineChanges(cart, cart[0].lineId, { qty: 2, note: 'ohne Schaum', priceOverride: null }, 'one');
		cart = removeUnit(cart, 'bier');
		expect(cart).toHaveLength(1);
		expect(cart[0].note).toBe('ohne Schaum');
	});

	it('trifft die Sonderwunsch-Zeile erst, wenn nur sie übrig ist', () => {
		let cart = addUnit([], bier);
		cart = applyLineChanges(cart, cart[0].lineId, { qty: 1, note: 'ohne Schaum', priceOverride: null }, 'all');
		cart = removeUnit(cart, 'bier');
		expect(cart).toEqual([]);
	});

	it('ändert nichts bei einem Produkt, das gar nicht im Warenkorb liegt', () => {
		const cart = addUnit([], bier);
		expect(removeUnit(cart, 'wein')).toBe(cart);
	});
});

describe('setMix: Zusammenstellung im Warenkorb ändern', () => {
	const cocktail = { id: 'p-cocktail', name: 'Cocktail', price: 6.5 };
	const wodka = { ingredientId: 'z-wodka', name: 'Wodka', qty: 1 };
	const rum = { ingredientId: 'z-rum', name: 'Rum', qty: 1 };
	const maracuja = { ingredientId: 'z-maracuja', name: 'Maracuja', qty: 1 };

	it('ersetzt Zutaten und Zusatz der Zeile, Menge bleibt', () => {
		let cart = addMixedUnit([], cocktail, [wodka, maracuja]);
		cart = addMixedUnit(cart, cocktail, [wodka, maracuja]);
		cart = setMix(cart, cart[0].lineId, [rum, maracuja], 'wenig Eis');
		expect(cart).toHaveLength(1);
		expect(cart[0].components).toEqual([rum, maracuja]);
		expect(cart[0].note).toBe('wenig Eis');
		expect(cart[0].qty).toBe(2);
	});

	it('führt mit einer schon vorhandenen gleichen Zusammenstellung zusammen', () => {
		let cart = addMixedUnit([], cocktail, [wodka, maracuja]);
		cart = addMixedUnit(cart, cocktail, [rum, maracuja]);
		cart = setMix(cart, cart[1].lineId, [maracuja, wodka], '');
		expect(cart).toHaveLength(1);
		expect(cart[0].qty).toBe(2);
	});

	it('scope one spaltet bei mehreren Einheiten nur eine ab', () => {
		let cart = addMixedUnit([], cocktail, [wodka]);
		cart = addMixedUnit(cart, cocktail, [wodka]);
		cart = setMix(cart, cart[0].lineId, [rum], '', 'one');
		expect(cart).toHaveLength(2);
		expect(cart[0]).toMatchObject({ qty: 1, components: [wodka] });
		expect(cart[1]).toMatchObject({ qty: 1, components: [rum] });
	});

	it('removeUnit trifft bei verschiedenen Zusammenstellungen die zuletzt angelegte', () => {
		let cart = addMixedUnit([], cocktail, [wodka, maracuja]);
		cart = addMixedUnit(cart, cocktail, [rum, maracuja]);
		cart = removeUnit(cart, cocktail.id);
		expect(cart).toHaveLength(1);
		expect(cart[0].components).toEqual([wodka, maracuja]);
	});
});
