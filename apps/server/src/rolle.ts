import type pg from 'pg';

/**
 * Ist die Datenbank dieses Knotens gerade der Primary? (konzept-cluster.md, Abschnitt 4)
 *
 * Unter Patroni wechselt ein Knoten seine Rolle, OHNE dass der Server-Container
 * neu startet: Postgres wird befördert oder zurückgestuft, der Node-Prozess
 * läuft einfach weiter. Eine Umgebungsvariable wie das frühere `PROSIT_STANDBY`
 * wäre nach dem ersten Wechsel falsch. Deshalb fragt jeder Hintergrunddienst
 * (Spooler, Sicherung, Demo-Reset) vor jedem Durchlauf hier nach.
 *
 * Kurz gepuffert, weil der Spooler bei jedem Drucksignal läuft. Eine
 * Sekunde ist klein gegen die 20 s, die eine Wahl unter Patroni dauert.
 *
 * Ist die Datenbank nicht erreichbar, lautet die Antwort `false`: Wer nicht
 * weiß, ob er schreiben darf, lässt es. Der nächste Durchlauf fragt neu.
 */

const PUFFER_MS = 1000;
let gepuffert: { primary: boolean; bis: number } | null = null;

export async function istPrimary(pool: pg.Pool, now = Date.now()): Promise<boolean> {
	if (gepuffert && now < gepuffert.bis) return gepuffert.primary;
	let primary: boolean;
	try {
		const { rows } = await pool.query<{ in_recovery: boolean }>('select pg_is_in_recovery() as in_recovery');
		primary = rows[0]?.in_recovery === false;
	} catch {
		primary = false;
	}
	gepuffert = { primary, bis: now + PUFFER_MS };
	return primary;
}

/** Nur für Tests. */
export function rollenPufferLeeren(): void {
	gepuffert = null;
}

/**
 * Loggt einen Rollenwechsel genau einmal je Dienst, statt bei jedem Durchlauf.
 * Liefert, ob der Dienst diesmal laufen darf.
 */
export function rollenWaechter(dienst: string, log: (msg: string) => void): (primary: boolean) => boolean {
	let zuletzt: boolean | null = null;
	return (primary) => {
		if (primary !== zuletzt) {
			if (zuletzt !== null || !primary) {
				log(primary ? `[${dienst}] Datenbank ist Primary, läuft.` : `[${dienst}] Datenbank ist Replikat, pausiert.`);
			}
			zuletzt = primary;
		}
		return primary;
	};
}
