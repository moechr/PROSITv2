import type { FastifyInstance } from 'fastify';
import { getPool } from '../db.js';
import { meldung } from '../i18n/meldungen.js';

/** Dieselbe "das aktuelle Event"-Konvention wie in menu.ts/admin.ts/backup.ts -- siehe dortige Begründung. */
async function currentEventId(pool: ReturnType<typeof getPool>): Promise<string | null> {
	const { rows } = await pool.query<{ id: string }>('select id from events order by created_at desc limit 1');
	return rows[0]?.id ?? null;
}

/** Bon-Nummern ab dieser Basis (Ebene 11) -- rein optisch von echten Tischnummern unterscheidbar auf dem gedruckten Bon, keine Schema-Änderung nötig (`table_number` bleibt eine ganz normale Zahl). */
const TICKET_NUMBER_BASE = 9000;

/**
 * Direktverkauf/Bon-Verkauf (Ebene 11, hands-on gemeldet, 2026-08-08:
 * "dann soll es auch einen direktverkaufsmöglichkeit geben. dies aber nur,
 * wenn es in der konfig aktiviert wird... der kunde erhält einen Bon, den
 * gibt er an der ausgabe ab"). Ein Direktverkauf ist datenmodell-seitig
 * nichts Neues: eine ganz normale Tisch-Bestellung in einem eigenen, aus
 * dem normalen Sitzplan ausgeblendeten Raum (`rooms.is_direktverkauf`),
 * die der Client direkt im Anschluss volltändig bezahlt (bestehende
 * POST /orders + POST /tables/:id/pay, kein neuer Buchungs-/
 * Zahlungs-Endpunkt nötig). Diese Route deckt nur das eine neue Stück ab:
 * "wo trägt der nächste Bon seine Nummer ein". Kein Einlöse-Flow an der
 * Station nötig -- die Position läuft durch dieselbe Ausgabestellen-
 * Pipeline wie jede andere Bestellung, gruppiert unter der Bon-Nummer statt
 * einem Tischnamen (siehe orderStatus.ts, `t.display_name`).
 */
export function registerDirektverkaufRoutes(app: FastifyInstance) {
	app.post('/direktverkauf/ticket', async (request, reply) => {
		const pool = getPool();
		const eventId = await currentEventId(pool);
		if (!eventId) return reply.code(404).send({ error: 'no_event' });

		const { rows: eventRows } = await pool.query<{ direktverkauf_enabled: boolean }>(
			'select direktverkauf_enabled from events where id = $1',
			[eventId]
		);
		if (!eventRows[0]?.direktverkauf_enabled) {
			return reply.code(403).send({ error: 'direktverkauf_disabled', message: meldung(request, 'direktverkauf.aus') });
		}

		const client = await pool.connect();
		try {
			await client.query('begin');

			// Sonder-Raum idempotent sicherstellen -- existiert er schon
			// (jeder weitere Bon dieses Events), wird er nur wiederverwendet.
			let roomId: string;
			const { rows: roomRows } = await client.query<{ id: string }>(
				'select id from rooms where event_id = $1 and is_direktverkauf = true limit 1',
				[eventId]
			);
			if (roomRows[0]) {
				roomId = roomRows[0].id;
			} else {
				const {
					rows: [newRoom]
				} = await client.query<{ id: string }>(
					'insert into rooms (event_id, label, sort_order, is_direktverkauf) values ($1, $2, $3, true) returning id',
					[eventId, 'Direktverkauf', 9999]
				);
				roomId = newRoom.id;
			}

			// Nächste freie Bon-Nummer ab TICKET_NUMBER_BASE -- `for update` auf
			// den Raum, damit zwei gleichzeitige Kassiervorgänge nicht dieselbe
			// Nummer ziehen (row lock reicht hier, kein eigenes Sequence-Objekt
			// nötig bei diesem Bestellvolumen).
			await client.query('select id from rooms where id = $1 for update', [roomId]);
			const {
				rows: [{ max_number }]
			} = await client.query<{ max_number: number | null }>(
				'select max(table_number) as max_number from tables where event_id = $1 and table_number >= $2',
				[eventId, TICKET_NUMBER_BASE]
			);
			const ticketNumber = Math.max(TICKET_NUMBER_BASE, (max_number ?? TICKET_NUMBER_BASE - 1) + 1);

			const {
				rows: [table]
			} = await client.query<{ id: string; display_name: string }>(
				// `is_direktverkauf` steuert die Bezeichnung ("DV-9001" statt
				// "Tisch 9001", Migration 0020) -- an der Ausgabe müssen sich die
				// beiden Sorten auf einen Blick unterscheiden lassen.
				'insert into tables (event_id, room_id, table_number, is_direktverkauf) values ($1, $2, $3, true) returning id, display_name',
				[eventId, roomId, ticketNumber]
			);

			await client.query('commit');
			return reply.code(201).send({ tableId: table.id, ticketLabel: table.display_name });
		} catch (err) {
			await client.query('rollback');
			throw err;
		} finally {
			client.release();
		}
	});
}
