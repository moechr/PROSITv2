import { newId } from './id';

/**
 * Warenkorb-Modell. Zeilen sind mengenbasiert (`qty`), nicht eine Zeile pro Einheit.
 *
 * Identität einer Zeile ist die Kombination aus Produkt + Sonderwunsch + Preis-Override:
 * Zwei Einheiten desselben Produkts liegen nur dann in einer Zeile, wenn beide Angaben
 * übereinstimmen. Dadurch fällt "Änderung nur auf eine von mehreren anwenden" von selbst
 * heraus — die geänderte Einheit wandert in eine eigene Zeile, der Rest bleibt zusammen.
 */

export interface CartLine {
	lineId: string;
	productId: string;
	name: string;
	/** Listenpreis des Produkts; bleibt auch bei Override erhalten (für "statt X €"). */
	basePrice: number;
	qty: number;
	note?: string;
	priceOverride?: number;
	/**
	 * Zusammenstellung eines gemischten Getränks (Migration 0037). Gehört zur
	 * IDENTITÄT der Zeile: Zwei unterschiedlich gemischte Cocktails desselben
	 * Produkts dürfen nicht zu einer Zeile verschmelzen, sonst ginge beim
	 * Zusammenfassen die eine Zusammenstellung verloren -- siehe
	 * `sameLine()` unten.
	 */
	components?: { ingredientId: string; name: string; qty: number }[];
}

export interface LineChanges {
	qty: number;
	note: string;
	priceOverride: number | null;
}

export function unitPrice(line: CartLine): number {
	return line.priceOverride ?? line.basePrice;
}

export function lineTotal(line: CartLine): number {
	return unitPrice(line) * line.qty;
}

export function cartTotal(cart: CartLine[]): number {
	return cart.reduce((sum, line) => sum + lineTotal(line), 0);
}

export function cartCount(cart: CartLine[]): number {
	return cart.reduce((sum, line) => sum + line.qty, 0);
}

/**
 * Vergleichbare Kurzform der Zusammenstellung (Migration 0037) -- nach Zutat
 * sortiert, damit dieselbe Auswahl in anderer Reihenfolge als GLEICH gilt.
 * Ohne das Sortieren hinge es an der Tippreihenfolge, ob zwei identische
 * Cocktails zu einer Zeile verschmelzen.
 */
function mixSchluessel(components: CartLine['components']): string {
	if (!components || components.length === 0) return '';
	return [...components]
		.map((c) => `${c.ingredientId}:${c.qty}`)
		.sort()
		.join('|');
}

function sameVariant(
	line: CartLine,
	productId: string,
	note: string,
	priceOverride: number | null,
	mix = ''
) {
	return (
		line.productId === productId &&
		(line.note ?? '') === note &&
		(line.priceOverride ?? null) === priceOverride &&
		mixSchluessel(line.components) === mix
	);
}

function newLine(
	productId: string,
	name: string,
	basePrice: number,
	qty: number,
	note: string,
	priceOverride: number | null
): CartLine {
	const line: CartLine = { lineId: newId(), productId, name, basePrice, qty };
	if (note !== '') line.note = note;
	if (priceOverride != null) line.priceOverride = priceOverride;
	return line;
}

/** Fügt eine Einheit der Standard-Variante (ohne Sonderwunsch, Listenpreis) hinzu. */
export function addUnit(
	cart: CartLine[],
	product: { id: string; name: string; price: number }
): CartLine[] {
	const existing = cart.find((l) => sameVariant(l, product.id, '', null));
	if (existing) {
		return cart.map((l) => (l.lineId === existing.lineId ? { ...l, qty: l.qty + 1 } : l));
	}
	return [...cart, newLine(product.id, product.name, product.price, 1, '', null)];
}

/**
 * Fügt ein zusammengestelltes Getränk hinzu (Migration 0037). Eigene Funktion
 * statt eines weiteren Parameters an `addUnit`: Der Weg dorthin ist ein
 * anderer (Auswahl-Sheet statt einem Tipp auf die Kachel), und die
 * Zusammenstellung gehört zur Zeilen-Identität -- zwei verschieden gemischte
 * Cocktails sind zwei Zeilen, auch wenn es dasselbe Produkt ist.
 */
export function addMixedUnit(
	cart: CartLine[],
	product: { id: string; name: string; price: number },
	components: NonNullable<CartLine['components']>,
	note = ''
): CartLine[] {
	const mix = mixSchluessel(components);
	const existing = cart.find((l) => sameVariant(l, product.id, note, null, mix));
	if (existing) {
		return cart.map((l) => (l.lineId === existing.lineId ? { ...l, qty: l.qty + 1 } : l));
	}
	const line = newLine(product.id, product.name, product.price, 1, note, null);
	return [...cart, { ...line, components }];
}

/**
 * Nimmt eine Einheit eines Produkts wieder heraus -- das Gegenstück zum Tipp
 * auf die Kachel (Minus-Knopf an der Kachel, Daumenzone 2026-12-03).
 *
 * Bevorzugt die Standard-Variante (ohne Sonderwunsch, Listenpreis, nicht
 * gemischt), also genau das, was ein Tipp auf die Kachel hinzufügt. Erst
 * wenn es davon nichts gibt, trifft es die zuletzt angelegte Zeile des
 * Produkts -- ein Sonderwunsch soll nicht als Erstes verschwinden, nur weil
 * jemand eine schlichte Einheit zu viel getippt hat.
 */
export function removeUnit(cart: CartLine[], productId: string): CartLine[] {
	const ziel =
		cart.find((l) => sameVariant(l, productId, '', null)) ??
		[...cart].reverse().find((l) => l.productId === productId);
	if (!ziel) return cart;
	if (ziel.qty <= 1) return removeLine(cart, ziel.lineId);
	return cart.map((l) => (l.lineId === ziel.lineId ? { ...l, qty: l.qty - 1 } : l));
}

/**
 * Ändert die Zusammenstellung einer bestehenden Zeile (gemeldet 2026-12-16:
 * zusammengestellte Artikel ließen sich im Warenkorb nicht mehr ändern).
 * scope 'one' wie im Bearbeiten-Dialog: Bei mehreren Einheiten wird nur eine
 * abgespalten, der Rest bleibt wie er war. Gibt es danach schon eine gleiche
 * Zeile, werden beide zusammengeführt statt doppelt geführt.
 */
export function setMix(
	cart: CartLine[],
	lineId: string,
	components: NonNullable<CartLine['components']>,
	note: string,
	scope: 'one' | 'all' = 'all'
): CartLine[] {
	const ziel = cart.find((l) => l.lineId === lineId);
	if (!ziel) return cart;
	if (scope === 'one' && ziel.qty > 1) {
		const rest = cart.map((l) => (l.lineId === lineId ? { ...l, qty: l.qty - 1 } : l));
		const einzeln = { ...newLine(ziel.productId, ziel.name, ziel.basePrice, 1, '', ziel.priceOverride ?? null), components };
		return setMix([...rest, einzeln], einzeln.lineId, components, note);
	}
	const mix = mixSchluessel(components);
	const gleich = cart.find(
		(l) => l.lineId !== lineId && sameVariant(l, ziel.productId, note, ziel.priceOverride ?? null, mix)
	);
	if (gleich) {
		return cart
			.filter((l) => l.lineId !== lineId)
			.map((l) => (l.lineId === gleich.lineId ? { ...l, qty: l.qty + ziel.qty } : l));
	}
	return cart.map((l) => (l.lineId === lineId ? { ...l, components, note: note || undefined } : l));
}

export function removeLine(cart: CartLine[], lineId: string): CartLine[] {
	return cart.filter((l) => l.lineId !== lineId);
}

/**
 * Wendet Änderungen auf eine Zeile an.
 *
 * scope 'all'  — die ganze Zeile übernimmt Sonderwunsch/Preis, `qty` setzt die Menge neu.
 * scope 'one'  — die Zeile hat danach insgesamt `changes.qty` Einheiten (kann größer oder
 *                kleiner als vorher sein), davon genau 1 mit den neuen Angaben
 *                (Sonderwunsch/Preis); der Rest (`changes.qty - 1`) behält die *bisherigen*
 *                Angaben der Ursprungszeile unverändert. So lässt sich "Menge erhöhen" und
 *                "eine Einheit abweichend belegen" in einem Schritt kombinieren -- z. B. von
 *                1 auf 2 erhöhen, wobei nur die neue Einheit einen Sonderwunsch bekommt.
 *
 * Entsteht durch die Änderung eine Variante, die es schon gibt, werden die Zeilen
 * zusammengeführt statt doppelt geführt.
 */
export function applyLineChanges(
	cart: CartLine[],
	lineId: string,
	changes: LineChanges,
	scope: 'one' | 'all'
): CartLine[] {
	const target = cart.find((l) => l.lineId === lineId);
	if (!target) return cart;

	const note = changes.note.trim();
	const priceOverride = changes.priceOverride;

	if (scope === 'all') {
		if (changes.qty <= 0) return removeLine(cart, lineId);

		const updated: CartLine = {
			...target,
			qty: changes.qty,
			note: note === '' ? undefined : note,
			priceOverride: priceOverride ?? undefined
		};
		return mergeDuplicates(cart.map((l) => (l.lineId === lineId ? updated : l)));
	}

	// scope === 'one': neue Gesamtmenge ist changes.qty, davon 1 Einheit mit
	// den neuen Angaben, der Rest bleibt bei den bisherigen Angaben der Zeile.
	const newTotal = Math.max(1, changes.qty);
	const remaining = newTotal - 1;

	const withoutSplit =
		remaining > 0
			? cart.map((l) => (l.lineId === lineId ? { ...l, qty: remaining } : l))
			: removeLine(cart, lineId);

	// Die abgespaltene Einheit erbt die Zusammenstellung (Migration 0037) --
	// es ist derselbe Cocktail, nur mit anderem Sonderwunsch/Preis. Ohne das
	// stünde die abgespaltene Einheit ohne Zutaten da, und der Ausschank
	// bekäme einen leeren Bon.
	const split: CartLine = {
		...newLine(target.productId, target.name, target.basePrice, 1, note, priceOverride),
		...(target.components ? { components: target.components } : {})
	};
	return mergeDuplicates([...withoutSplit, split]);
}

/** Führt Zeilen mit identischer Variante zusammen (z. B. nach einem Split, der die Änderung zurücknimmt). */
function mergeDuplicates(cart: CartLine[]): CartLine[] {
	const result: CartLine[] = [];
	for (const line of cart) {
		// Zusammenstellung MUSS mitverglichen werden -- sonst verschmelzen zwei
		// unterschiedlich gemischte Cocktails desselben Produkts zu einer Zeile
		// und eine der beiden Zusammenstellungen ist weg.
		const match = result.find((l) =>
			sameVariant(
				l,
				line.productId,
				line.note ?? '',
				line.priceOverride ?? null,
				mixSchluessel(line.components)
			)
		);
		if (match) {
			match.qty += line.qty;
		} else {
			result.push({ ...line });
		}
	}
	return result;
}
