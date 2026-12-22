/** Verschiebt ein Element innerhalb einer Liste, ohne das Original zu ändern. */
export function verschiebe<T>(liste: readonly T[], von: number, nach: number): T[] {
	const kopie = [...liste];
	const [element] = kopie.splice(von, 1);
	if (element === undefined) return kopie;
	kopie.splice(nach, 0, element);
	return kopie;
}

/**
 * Wohin das gezogene Element gehört: Es rückt an einem Nachbarn vorbei, sobald
 * seine Mitte dessen Mitte überquert. `mitten` sind die Mitten aller Zeilen
 * vor dem Ziehen, von oben nach unten.
 */
export function zielIndex(mitten: readonly number[], von: number, versatz: number): number {
	const mitte = mitten[von] + versatz;
	let ziel = von;
	while (ziel < mitten.length - 1 && mitte > mitten[ziel + 1]) ziel++;
	while (ziel > 0 && mitte < mitten[ziel - 1]) ziel--;
	return ziel;
}
