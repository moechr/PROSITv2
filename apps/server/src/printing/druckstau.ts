import { randomUUID } from 'node:crypto';
import type pg from 'pg';

/**
 * Hängende Druckaufträge loswerden (Migration 0058). Ein Bon kann an zwei
 * Stellen feststecken, und beide brauchen ihren eigenen Weg:
 *
 * 1. in PROSITs Warteschlange (`print_jobs`) -- wartend oder verfallen,
 * 2. in der Warteschlange des Betriebssystems am Rechner des Druck-Agenten.
 *    Für PROSIT gilt der Bon dann schon als gedruckt, weil das Drucksystem ihn
 *    angenommen hat.
 */

/** Ältere Meldungen des Agenten gelten nicht mehr: Er meldet alle 20 Sekunden. */
const MELDUNG_GILT = '2 minutes';

/**
 * So lange darf der Agent einen Leeren-Auftrag noch abholen. Bewusst kurz:
 * Ein Rechner, der erst am nächsten Morgen wieder angeht, soll nicht die
 * frischen Bons wegwerfen, weil gestern jemand auf "Leeren" getippt hat.
 */
const AUFTRAG_GILT = '2 minutes';

export interface LeerenErgebnis {
	entfernt: number;
	uebrig: number;
	fehler: string | null;
}

export type LeerenStand = { stand: 'laeuft' } | { stand: 'keine_antwort' } | ({ stand: 'fertig' } & LeerenErgebnis);

/** SQL-Spalten für die Druckerliste -- die Zeitgrenzen zieht die Datenbankuhr. */
export const DRUCKSTAU_SPALTEN = `
	case when i.transport = 'agent' and i.geraet_jobs_at > now() - interval '${MELDUNG_GILT}'
		then i.geraet_jobs end as geraet_jobs,
	-- Ein altes Ergebnis hilft niemandem mehr.
	case when i.geraet_leeren_at > now() - interval '10 minutes' then i.geraet_leeren_id end as geraet_leeren_id,
	i.geraet_leeren_ergebnis,
	(i.geraet_leeren_at > now() - interval '${AUFTRAG_GILT}') as geraet_leeren_offen`;

export interface DruckstauZeile {
	geraet_jobs: number | null;
	geraet_leeren_id: string | null;
	geraet_leeren_ergebnis: LeerenErgebnis | null;
	geraet_leeren_offen: boolean | null;
}

export function leerenStand(zeile: DruckstauZeile): LeerenStand | null {
	if (!zeile.geraet_leeren_id) return null;
	if (zeile.geraet_leeren_ergebnis) return { stand: 'fertig', ...zeile.geraet_leeren_ergebnis };
	return { stand: zeile.geraet_leeren_offen ? 'laeuft' : 'keine_antwort' };
}

/**
 * Löscht alles, was für diesen Drucker noch nicht gedruckt wurde (wartend und
 * verfallen). Gedruckte Aufträge bleiben, an ihnen hängen Nachdruck und
 * Auswertung.
 *
 * `bis` ist der Moment, für den die Person die Anzahl gesehen und bestätigt
 * hat: Ein Bon, der während der Rückfrage dazukommt, bleibt stehen -- sonst
 * fehlte der Küche eine Bestellung, von der niemand weiß.
 *
 * Schickt der Spooler einen dieser Bons gerade an den Drucker, hält er die
 * Zeile gesperrt; das Löschen wartet kurz und lässt sie danach als gedruckt
 * stehen (`printed_at` wird beim Weiterlaufen neu geprüft).
 */
export async function loescheWartende(pool: pg.Pool, printInstanceId: string, bis: Date): Promise<number> {
	const { rowCount } = await pool.query(
		'delete from print_jobs where print_instance_id = $1 and printed_at is null and created_at <= $2',
		[printInstanceId, bis]
	);
	return rowCount ?? 0;
}

/** Merkt den Auftrag für den Agenten vor. `false`, wenn dort niemand ist, der ihn abholt. */
export async function geraetLeerenAnfordern(pool: pg.Pool, printInstanceId: string): Promise<boolean> {
	const { rowCount } = await pool.query(
		`update print_instances
		set geraet_leeren_id = $2, geraet_leeren_at = now(), geraet_leeren_ergebnis = null
		where id = $1 and transport = 'agent' and geraet_jobs_at > now() - interval '${MELDUNG_GILT}'`,
		[printInstanceId, randomUUID()]
	);
	return (rowCount ?? 0) > 0;
}

export interface WarteschlangenMeldung {
	printInstanceId: string;
	jobs: number;
	/** Ergebnis eines ausgeführten Auftrags, mit dessen Kennung. */
	geleert?: LeerenErgebnis & { auftrag: string };
}

/**
 * Nimmt die Meldung des Agenten entgegen und gibt die offenen Leeren-Aufträge
 * zurück. Ein Auftrag kommt so lange mit, bis der Agent sein Ergebnis meldet
 * (oder er verfällt) -- geht eine Antwort im WLAN verloren, fragt der Agent
 * einfach wieder.
 */
export async function verarbeiteMeldung(
	pool: pg.Pool,
	eventId: string,
	meldungen: WarteschlangenMeldung[]
): Promise<{ printInstanceId: string; auftrag: string }[]> {
	const leeren: { printInstanceId: string; auftrag: string }[] = [];
	for (const m of meldungen) {
		if (m.geleert) {
			const { auftrag, entfernt, uebrig, fehler } = m.geleert;
			// Nur zum passenden Auftrag: Hat inzwischen jemand erneut getippt,
			// gehört dieses Ergebnis nicht zu ihm.
			await pool.query(
				`update print_instances set geraet_leeren_ergebnis = $3::jsonb
				where id = $1 and geraet_leeren_id = $2 and event_id = $4`,
				[m.printInstanceId, auftrag, JSON.stringify({ entfernt, uebrig, fehler }), eventId]
			);
		}
		const { rows } = await pool.query<{ auftrag: string | null }>(
			`update print_instances set geraet_jobs = $2, geraet_jobs_at = now()
			where id = $1 and event_id = $3
			returning case when geraet_leeren_ergebnis is null
				and geraet_leeren_at > now() - interval '${AUFTRAG_GILT}' then geraet_leeren_id end as auftrag`,
			[m.printInstanceId, m.jobs, eventId]
		);
		if (rows[0]?.auftrag) leeren.push({ printInstanceId: m.printInstanceId, auftrag: rows[0].auftrag });
	}
	return leeren;
}
