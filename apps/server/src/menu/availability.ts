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
 * min()-Regel aus der Architektur: ein Produkt ist verfügbar, wenn es
 * entweder ein Blatt mit Bestand > 0 (oder gar keiner Bestandsführung,
 * stock = null) ist, oder — falls es Zutaten referenziert — JEDE Zutat
 * verfügbar ist.
 */
export function computeAvailability(
	products: ProductStockRow[],
	edges: IngredientEdge[]
): Map<string, boolean> {
	const stockById = new Map(products.map((p) => [p.id, p.stock]));
	const childrenByProduct = new Map<string, string[]>();
	for (const edge of edges) {
		const list = childrenByProduct.get(edge.productId);
		if (list) list.push(edge.ingredientId);
		else childrenByProduct.set(edge.productId, [edge.ingredientId]);
	}

	const memo = new Map<string, boolean>();

	function isAvailable(productId: string, path: Set<string>): boolean {
		const cached = memo.get(productId);
		if (cached !== undefined) return cached;
		// Zirkuläre Zutatenreferenz sollte durch die DB-Modellierung nicht vorkommen,
		// aber "nicht verfügbar" ist die sichere Antwort statt einer Endlosschleife.
		if (path.has(productId)) return false;

		const children = childrenByProduct.get(productId);
		let result: boolean;
		if (!children || children.length === 0) {
			const stock = stockById.get(productId);
			result = stock === null || stock === undefined || stock > 0;
		} else {
			const nextPath = new Set(path).add(productId);
			result = children.every((childId) => isAvailable(childId, nextPath));
		}
		memo.set(productId, result);
		return result;
	}

	const result = new Map<string, boolean>();
	for (const product of products) {
		result.set(product.id, isAvailable(product.id, new Set()));
	}
	return result;
}
