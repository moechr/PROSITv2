/**
 * Reihenfolge von "Insgesamt herzustellen" an der Ausgabestelle.
 *
 * **Immer mit fester Regel bei Gleichstand** (hands-on gemeldet 2026-12-06:
 * "in der gif demo ... stört das springen bei insgesamt herzustellen").
 * Zwei Artikel aus derselben Bestellung haben exakt dieselbe Wartezeit; ohne
 * zweites Kriterium entschied darüber nur, in welcher Reihenfolge die
 * Positionen gerade vom Server kamen -- und die wechselte bei jeder
 * Aktualisierung. An der Theke tauschten Radler und Weizen dann ohne jedes
 * Zutun die Plätze, genau dort, wo jemand gleich tippen will.
 *
 * Bei Gleichstand entscheidet der Name, danach der Schlüssel (gleicher Name
 * mit unterschiedlichen Zutaten/Anmerkungen) -- damit ist die Reihenfolge
 * vollständig festgelegt.
 */
export type SortMode = 'wait' | 'qty' | 'name';

export interface SortierbareGruppe {
	key: string;
	name: string;
	qty: number;
	oldestOrderedAt: number;
}

function nachName(a: SortierbareGruppe, b: SortierbareGruppe): number {
	return a.name.localeCompare(b.name, 'de') || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

export function sortiereGruppen<T extends SortierbareGruppe>(gruppen: T[], modus: SortMode): T[] {
	const kopie = [...gruppen];
	switch (modus) {
		case 'qty':
			return kopie.sort((a, b) => b.qty - a.qty || nachName(a, b));
		case 'name':
			return kopie.sort(nachName);
		case 'wait':
		default:
			return kopie.sort((a, b) => a.oldestOrderedAt - b.oldestOrderedAt || nachName(a, b));
	}
}
