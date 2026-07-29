export interface ProductStockRow {
	id: string;
	stock: number | null;
}

export interface IngredientEdge {
	productId: string;
	ingredientId: string;
}

/**
 * Ebene 6 in reinem TS statt tief verschachteltem SQL: leichter zu testen
 * (siehe availability.test.ts, läuft ohne Datenbank) und der Produktkatalog
 * eines Vereinsfests ist klein genug, dass die Berechnung in Node trivial
 * ist. Rekursiv statt nur eine Ebene tief, für den Fall, dass ein
 * Kombiprodukt selbst wieder ein Kombiprodukt referenziert.
 *
 * `null` bedeutet "unbegrenzt" (keine Bestandsführung, z. B. Fassbier ohne
 * Stückzählung) — zählt beim min() über mehrere Zutaten nicht mit, es sei
 * denn wirklich ALLE Zutaten sind unbegrenzt, dann ist es auch das
 * Kombiprodukt.
 */
export function computeRemainingStock(
	products: ProductStockRow[],
	edges: IngredientEdge[]
): Map<string, number | null> {
	const stockById = new Map(products.map((p) => [p.id, p.stock]));
	const childrenByProduct = new Map<string, string[]>();
	for (const edge of edges) {
		const list = childrenByProduct.get(edge.productId);
		if (list) list.push(edge.ingredientId);
		else childrenByProduct.set(edge.productId, [edge.ingredientId]);
	}

	const memo = new Map<string, number | null>();

	function remaining(productId: string, path: Set<string>): number | null {
		const cached = memo.get(productId);
		if (cached !== undefined) return cached;
		// Zirkuläre Zutatenreferenz sollte durch die DB-Modellierung nicht vorkommen,
		// aber "nichts mehr übrig" ist die sichere Antwort statt einer Endlosschleife.
		if (path.has(productId)) return 0;

		const children = childrenByProduct.get(productId);
		let result: number | null;
		if (!children || children.length === 0) {
			result = stockById.get(productId) ?? null;
		} else {
			const nextPath = new Set(path).add(productId);
			const childValues = children.map((childId) => remaining(childId, nextPath));
			const finiteValues = childValues.filter((v): v is number => v !== null);
			result = finiteValues.length > 0 ? Math.min(...finiteValues) : null;
		}
		memo.set(productId, result);
		return result;
	}

	const result = new Map<string, number | null>();
	for (const product of products) {
		result.set(product.id, remaining(product.id, new Set()));
	}
	return result;
}

/** Verfügbarkeit als abgeleiteter Sonderfall von computeRemainingStock — verfügbar heißt "mehr als 0 übrig, oder unbegrenzt". */
export function computeAvailability(
	products: ProductStockRow[],
	edges: IngredientEdge[]
): Map<string, boolean> {
	const remaining = computeRemainingStock(products, edges);
	const result = new Map<string, boolean>();
	for (const [id, value] of remaining) {
		result.set(id, value === null || value > 0);
	}
	return result;
}
