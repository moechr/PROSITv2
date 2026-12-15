import { getPool } from './db.js';

/**
 * Erkennt den Redundanz-Zustand dieses Knotens SELBST -- aus der Datenbank,
 * nicht aus Konfiguration (Ebene 10, siehe docs/architecture.md).
 *
 * **Warum das nötig wurde** (echter Vorfall, 2026-09-05): Nach einem
 * Failover lief der Betrieb für alle Beteiligten völlig normal weiter --
 * bestellen, kassieren, drucken. Unsichtbar war nur das Entscheidende: Die
 * Reserve war weg, der Verbund lief ohne Netz. Dasselbe galt beim
 * Split-Brain am selben Abend, bei dem zwei Knoten gleichzeitig Primary
 * waren. Beides sah in jeder Oberfläche aus wie Normalbetrieb; auffallen
 * konnte es nur jemandem, der von sich aus auf der Kommandozeile nachsah.
 *
 * Die Auskunft kommt bewusst aus `pg_is_in_recovery()` und
 * `pg_stat_replication` -- also aus dem, was die Datenbank in diesem Moment
 * TATSÄCHLICH tut, nicht aus einer Umgebungsvariable, die nach einem
 * Rollentausch veraltet sein kann. Genau diese Diskrepanz (Variable sagt
 * Standby, Datenbank ist längst Primary) war Teil des Vorfalls.
 */

/** Was dieser Knoten gerade ist -- und ob das ein Zustand zum Weiterlaufen ist. */
export type HaLage =
	/** Keine Redundanz erwartet (Einzelserver, Demo, Werkbank) -- nie ein Grund zur Warnung. */
	| 'einzelbetrieb'
	/** Primary mit verbundenem Standby: Normalbetrieb mit Reserve. */
	| 'ok'
	/** Primary OHNE Standby: läuft, aber ohne Netz. Der Admin muss ran. */
	| 'ohne_reserve'
	/** Diese Datenbank ist schreibgeschützt -- Kassieren/Drucken scheitert hier. */
	| 'schreibgeschuetzt'
	/** Datenbank nicht befragbar -- lieber ehrlich "unbekannt" als falsche Entwarnung. */
	| 'unbekannt';

export interface HaStatus {
	lage: HaLage;
	/** Anzahl verbundener Standbys (nur aussagekräftig auf einem Primary). */
	standbys: number;
	/**
	 * Davon synchron (konzept-cluster.md, Abschnitt 3): Nur mit mindestens einem
	 * synchronen Replikat geht eine bestätigte Bestellung bei einem Absturz des
	 * Primary nicht verloren. Patroni stuft mit `synchronous_mode_strict: false`
	 * auf asynchron zurück, wenn kein Replikat mithält; das soll sichtbar sein.
	 */
	synchron: number;
}

/**
 * Die Ableitung als reine Funktion -- damit sie ohne Datenbank prüfbar ist
 * und die Regel an genau einer Stelle steht.
 */
export function lageAus(haErwartet: boolean, inRecovery: boolean, standbys: number): HaLage {
	if (!haErwartet) return 'einzelbetrieb';
	// Ein schreibgeschützter Knoten ist der schwerere Fall und kommt deshalb
	// zuerst: Wer hier landet, kann nicht kassieren -- unabhängig davon, ob
	// er Standbys hat (die er als Standby ohnehin nicht hätte).
	if (inRecovery) return 'schreibgeschuetzt';
	return standbys > 0 ? 'ok' : 'ohne_reserve';
}

/**
 * Kurz gepuffert: /health wird von jedem Gerät regelmäßig abgefragt, und die
 * Lage ändert sich in Minuten, nicht in Sekundenbruchteilen. Ohne den Puffer
 * liefe pro Gerät und Abfrage eine eigene Datenbankrunde.
 */
const PUFFER_MS = 5000;
let gepuffert: { stand: HaStatus; bis: number } | null = null;

export function pufferLeeren(): void {
	gepuffert = null;
}

export async function haStatus(now = Date.now()): Promise<HaStatus> {
	// Einzelbetrieb kostet bewusst KEINE Datenbankrunde: Der mit Abstand
	// häufigste Fall (Demo, Werkbank, einzelner Festserver) soll durch diese
	// Auskunft nicht ein einziges Query teurer werden.
	if (process.env.PROSIT_HA !== 'true') return { lage: 'einzelbetrieb', standbys: 0, synchron: 0 };

	if (gepuffert && now < gepuffert.bis) return gepuffert.stand;

	let stand: HaStatus;
	try {
		const { rows } = await getPool().query<{ in_recovery: boolean; standbys: string; synchron: string }>(
			`select pg_is_in_recovery() as in_recovery,
			        (select count(*) from pg_stat_replication where state = 'streaming') as standbys,
			        (select count(*) from pg_stat_replication
			          where state = 'streaming' and sync_state in ('sync', 'quorum')) as synchron`
		);
		const inRecovery = rows[0]?.in_recovery ?? false;
		const standbys = Number(rows[0]?.standbys ?? 0);
		const synchron = Number(rows[0]?.synchron ?? 0);
		stand = { lage: lageAus(true, inRecovery, standbys), standbys, synchron };
	} catch {
		// Nicht werfen: /health ist die Route, die auch dann noch antworten
		// soll, wenn es der Datenbank schlecht geht -- die Zentrale liest
		// daran ab, ob der Server überhaupt lebt.
		stand = { lage: 'unbekannt', standbys: 0, synchron: 0 };
	}

	gepuffert = { stand, bis: now + PUFFER_MS };
	return stand;
}
