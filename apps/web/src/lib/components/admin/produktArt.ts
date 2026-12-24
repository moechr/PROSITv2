import type { AdminProduct } from '$lib/admin/api';
import { passtZuPraefix, woerter } from '$lib/produktsuche';

/**
 * Hilfen für die Speisekarten-Verwaltung (Umbau nach dem Mockup vom
 * 14.12.2026): Art eines Artikels, Zutatensuche im Editor, „Steckt in“ und
 * der Vorschlag in „Zuordnung offen“. Reine Funktionen, damit sie ohne
 * Oberfläche testbar sind.
 */

/**
 * Die vier Arten, die der Editor unterscheidet. Technisch ist es immer
 * derselbe Datensatz (isPseudo, isMixable, ingredientIds), siehe
 * ProductEditor.svelte.
 */
export type ProduktArt = 'produkt' | 'kombigericht' | 'zusammenstellbar' | 'komponente';

type ArtFelder = Pick<AdminProduct, 'isPseudo' | 'isMixable' | 'ingredientIds'>;

export function artVon(p: ArtFelder): ProduktArt {
	if (p.isPseudo) return 'komponente';
	if (p.isMixable) return 'zusammenstellbar';
	if (p.ingredientIds.length > 0) return 'kombigericht';
	return 'produkt';
}

/** Artikel, in denen diese Zutat (oder dieser Artikel) als Bestandteil steckt. */
export function stecktIn(id: string, products: AdminProduct[]): AdminProduct[] {
	return products.filter((p) => p.id !== id && p.ingredientIds.includes(id));
}

/**
 * Kandidaten für „+ Zutat“: erst die Zutaten, dann bestellbare Artikel (ein
 * Radler darf aus Bier bestehen). Ohne den Artikel selbst und ohne das schon
 * Gewählte, nach Namen sortiert. Die Suche verzeiht Umlaute wie die
 * Buchstaben-Suche der Bedienung („wu“ findet „Würstchen“).
 */
export function sucheZutaten(
	products: AdminProduct[],
	suche: string,
	opt: { ausser: string | null; gewaehlt: readonly string[] }
): { zutaten: AdminProduct[]; artikel: AdminProduct[] } {
	// Jedes eingegebene Wort muss einen Wortanfang im Namen treffen.
	const anfaenge = woerter(suche);
	const passt = (p: AdminProduct) => {
		if (p.id === opt.ausser || opt.gewaehlt.includes(p.id)) return false;
		const w = woerter(p.name);
		return anfaenge.every((a) => passtZuPraefix(w, a));
	};
	const sortiert = products.filter(passt).sort((a, b) => a.name.localeCompare(b.name, 'de'));
	return {
		zutaten: sortiert.filter((p) => p.isPseudo),
		artikel: sortiert.filter((p) => !p.isPseudo)
	};
}

/**
 * Vorschlag für die Ausgabestelle eines Artikels in „Zuordnung offen“: die
 * Ausgabestelle, an die die meisten anderen Artikel derselben Kategorie
 * gehen. Ohne Kategorie, ohne eindeutige Mehrheit oder wenn die Ausgabestelle
 * schon gesetzt ist: kein Vorschlag. Eine Kategorie lässt sich umgekehrt
 * nicht sinnvoll aus der Ausgabestelle raten (an die Theke gehen Bier und
 * Kaffee), deshalb nur diese Richtung.
 */
export function stationsVorschlag(p: AdminProduct, products: AdminProduct[]): string | null {
	if (p.stationId !== null || p.categoryId === null) return null;
	const zaehler = new Map<string, number>();
	for (const q of products) {
		if (q.id === p.id || q.isPseudo || q.categoryId !== p.categoryId || q.stationId === null) continue;
		zaehler.set(q.stationId, (zaehler.get(q.stationId) ?? 0) + 1);
	}
	const sortiert = [...zaehler.entries()].sort((a, b) => b[1] - a[1]);
	if (sortiert.length === 0) return null;
	if (sortiert.length > 1 && sortiert[1][1] === sortiert[0][1]) return null;
	return sortiert[0][0];
}
