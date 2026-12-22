/** Auswertung nach Bereichen: Ausgabestelle oder Kategorie. */
export type GruppenArt = 'kategorie' | 'station';

export interface MitBereich {
	categoryName: string;
	stationName: string | null;
}

export interface BerichtGruppe<T> {
	name: string;
	zeilen: T[];
}

/**
 * Teilt Zeilen nach Bereich auf. Die Bereiche kommen in der Reihenfolge der
 * Speisekarte (`folge`), Unbekanntes und "ohne ..." ans Ende; die Zeilen
 * behalten ihre Sortierung vom Server.
 */
export function gruppiere<T extends MitBereich>(
	zeilen: readonly T[],
	art: GruppenArt,
	folge: readonly string[],
	ohneStation: string
): BerichtGruppe<T>[] {
	const nach = new Map<string, T[]>();
	for (const zeile of zeilen) {
		const name = art === 'kategorie' ? zeile.categoryName : (zeile.stationName ?? ohneStation);
		const liste = nach.get(name);
		if (liste) liste.push(zeile);
		else nach.set(name, [zeile]);
	}
	const rang = (name: string) => {
		const i = folge.indexOf(name);
		return i === -1 ? folge.length : i;
	};
	return [...nach].map(([name, z]) => ({ name, zeilen: z })).sort((a, b) => rang(a.name) - rang(b.name));
}
