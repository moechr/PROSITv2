import type pg from 'pg';

/**
 * Rückstau-Schutz für die Druck-Warteschlange (Ebene 8).
 *
 * Solange kein Drucker zugewiesen oder erreichbar ist, sammeln sich
 * Druckaufträge unbegrenzt an. Real passiert (2026-08-10): nach dem Zuweisen
 * eines Druckers liefen 4313 aufgestaute Bons in zehn Minuten aus dem Gerät.
 *
 * Ein Bon von vor zwei Stunden ist wertlos -- der Gast ist weg, das Essen
 * ausgegeben. Ihn trotzdem zu drucken kostet nicht nur Papier, sondern
 * begräbt die AKTUELLEN Bons unter dem Altbestand, genau wenn die Ausgabe
 * sie am dringendsten braucht.
 *
 * Deshalb: zu alte Aufträge werden **nicht ausgeliefert**, sondern als
 * verfallen markiert. Nicht gelöscht -- nichts soll stillschweigend
 * verschwinden, in der Verwaltung bleibt nachvollziehbar, was liegen blieb.
 */

/**
 * Ab diesem Alter wird ein Auftrag nicht mehr gedruckt.
 *
 * 30 Minuten ist bewusst großzügig gegenüber allem, was im Normalbetrieb
 * vorkommt: eine Papierrolle wechseln, einen Drucker neu starten, ein
 * verhedderter Agent -- das dauert Minuten, nicht Stunden. Wer länger weg
 * war, will den Rückstau nicht mehr auf Papier; für den gezielten Nachdruck
 * eines Problemzeitraums gibt es den eigenen Weg an der Station
 * (REPRINT_LOOKBACK, routes/printing.ts), der bewusst auch verfallene
 * Aufträge wieder einreiht.
 */
export const MAX_JOB_AGE = '30 minutes';

/**
 * SQL-Bedingung für "dieser Auftrag darf gedruckt werden". An JEDER
 * Auslieferungs-Abfrage zu verwenden (Agent-Poll und Server-Spooler) --
 * beide Wege müssen dieselbe Grenze ziehen, sonst hängt es vom Transport ab,
 * ob der Altbestand herausläuft.
 *
 * `alias` ist das Tabellen-Präfix der jeweiligen Abfrage ('' oder 'j.').
 */
/**
 * SQL-Bedingung für "für diese Position wartet noch ein Auftrag, der
 * herauskommen wird".
 *
 * Bewusst OHNE `not_before` (anders als `deliverableCondition` unten): Ein
 * Arbeitsbon, dessen Änderungsfenster noch läuft, ist noch nicht auslieferbar
 * -- aber er WIRD gedruckt. Für die Frage "würde ein zweiter Auftrag ein
 * Duplikat erzeugen?" zählt genau das, nicht der aktuelle Moment.
 */
export function pendingCondition(alias = ''): string {
	return [
		`${alias}printed_at is null`,
		`${alias}expired_at is null`,
		`${alias}created_at > now() - interval '${MAX_JOB_AGE}'`
	].join(' and ');
}

export function deliverableCondition(alias = ''): string {
	return [
		`${alias}printed_at is null`,
		`${alias}expired_at is null`,
		// Arbeitsbon: der Auftrag entsteht beim Bestellen, darf aber erst nach
		// dem Änderungsfenster heraus (Migration 0025). Vorher könnte die
		// Bedienung noch spurlos stornieren -- ein schon gedruckter Bon
		// bräuchte dagegen einen Storno-Bon hinterher.
		`${alias}not_before <= now()`,
		`${alias}created_at > now() - interval '${MAX_JOB_AGE}'`
	].join(' and ');
}

/**
 * Markiert überfällige Aufträge als verfallen und meldet, wie viele es waren.
 *
 * Läuft vor jeder Auslieferung: so ist die Warteschlangen-Anzeige in der
 * Verwaltung ehrlich (was dort als wartend steht, wird auch wirklich
 * gedruckt), statt eine Zahl zu zeigen, die nie kleiner wird.
 */
export async function expireStaleJobs(pool: pg.Pool | pg.PoolClient): Promise<number> {
	const { rowCount } = await pool.query(
		`update print_jobs
		set expired_at = now()
		where printed_at is null and expired_at is null and created_at <= now() - interval '${MAX_JOB_AGE}'`
	);
	return rowCount ?? 0;
}
