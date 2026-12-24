import { randomUUID } from 'node:crypto';
import type pg from 'pg';

/**
 * „Erkennen“ aus Verwaltung › Geräte (Migration 0060): Der Agent eines Geräts
 * druckt auf eine seiner Warteschlangen einen Zettel mit ihrem Namen, der
 * ganzen Seriennummer und dem USB-Anschluss. So findet man heraus, welcher
 * echte Drucker hinter `EPSON_TM-T20_123456` steckt.
 *
 * Gleiches Muster wie das Leeren der Warteschlange (druckstau.ts): Der Server
 * kann den Rechner nicht ansprechen. Der Agent meldet seine Warteschlangen in
 * kurzen Abständen und holt sich mit der Antwort den offenen Auftrag ab.
 */

/**
 * So lange darf der Agent den Auftrag noch abholen. Ein Rechner, der erst
 * später wieder angeht, soll nicht überraschend einen Zettel drucken.
 */
const AUFTRAG_GILT = '2 minutes';

export interface ErkennenErgebnis {
	ok: boolean;
	fehler: string | null;
}

export type ErkennenStand = { stand: 'laeuft' } | { stand: 'keine_antwort' } | ({ stand: 'fertig' } & ErkennenErgebnis);

export type ErkennenAnfrage =
	| { ok: true; auftrag: string }
	| { ok: false; grund: 'kein_agent' | 'unbekannte_warteschlange' };

/**
 * Legt den Auftrag am jüngsten Agenten mit diesem Hostnamen an. Ein neuer
 * Auftrag ersetzt einen offenen: gemeint ist immer der letzte Knopfdruck.
 */
export async function erkennenAnfordern(
	pool: pg.Pool,
	eventId: string,
	hostname: string,
	queue: string
): Promise<ErkennenAnfrage> {
	const { rows } = await pool.query<{ id: string; local_printers: { name: string }[] | null }>(
		`select id, local_printers from print_agents
		  where event_id = $1 and name = $2
		  order by last_seen_at desc nulls last, created_at desc
		  limit 1`,
		[eventId, hostname]
	);
	const agent = rows[0];
	if (!agent) return { ok: false, grund: 'kein_agent' };
	// Nur gemeldete Warteschlangen: Der Agent prüft das zwar selbst noch einmal,
	// aber ein Tippfehler soll gleich hier auffallen und nicht erst nach Sekunden.
	if (!(agent.local_printers ?? []).some((p) => p.name === queue)) return { ok: false, grund: 'unbekannte_warteschlange' };

	const auftrag = randomUUID();
	await pool.query(
		`update print_agents
		    set erkennen_id = $2, erkennen_queue = $3, erkennen_at = now(), erkennen_ergebnis = null
		  where id = $1`,
		[agent.id, auftrag, queue]
	);
	return { ok: true, auftrag };
}

export async function erkennenStand(pool: pg.Pool, eventId: string, auftrag: string): Promise<ErkennenStand | null> {
	const { rows } = await pool.query<{ erkennen_ergebnis: ErkennenErgebnis | null; offen: boolean }>(
		`select erkennen_ergebnis, erkennen_at > now() - interval '${AUFTRAG_GILT}' as offen
		   from print_agents where event_id = $1 and erkennen_id = $2`,
		[eventId, auftrag]
	);
	const zeile = rows[0];
	if (!zeile) return null;
	if (zeile.erkennen_ergebnis) return { stand: 'fertig', ...zeile.erkennen_ergebnis };
	return { stand: zeile.offen ? 'laeuft' : 'keine_antwort' };
}

/**
 * Verarbeitet die Meldung des Agenten: übernimmt ein mitgeschicktes Ergebnis
 * und gibt den offenen Auftrag zurück, falls es einen gibt.
 */
export async function erkennenMeldung(
	pool: pg.Pool,
	agentId: string,
	erkannt: ({ auftrag: string } & ErkennenErgebnis) | null | undefined
): Promise<{ auftrag: string; queue: string } | null> {
	if (erkannt) {
		// Nur für den Auftrag, der noch steht: Ein später eintreffendes Ergebnis
		// eines ersetzten Auftrags darf den neuen nicht als erledigt markieren.
		await pool.query(
			`update print_agents set erkennen_ergebnis = $3
			  where id = $1 and erkennen_id = $2 and erkennen_ergebnis is null`,
			[agentId, erkannt.auftrag, JSON.stringify({ ok: erkannt.ok, fehler: erkannt.fehler })]
		);
	}
	const { rows } = await pool.query<{ erkennen_id: string; erkennen_queue: string }>(
		`select erkennen_id, erkennen_queue from print_agents
		  where id = $1 and erkennen_id is not null and erkennen_ergebnis is null
		    and erkennen_at > now() - interval '${AUFTRAG_GILT}'`,
		[agentId]
	);
	return rows[0] ? { auftrag: rows[0].erkennen_id, queue: rows[0].erkennen_queue } : null;
}
