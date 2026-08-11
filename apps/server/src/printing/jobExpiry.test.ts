import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deliverableCondition, expireStaleJobs, MAX_JOB_AGE } from './jobExpiry.js';

/**
 * Rückstau-Schutz (Ebene 8, hands-on gemeldet 2026-08-10): nach dem Zuweisen
 * eines Druckers liefen 4313 aufgestaute Bons in zehn Minuten aus dem Gerät.
 *
 * Geprüft wird gegen die echte Datenbank, weil der Kern der Sache eine
 * SQL-Bedingung ist -- ein Test gegen eine nachgebaute Filterlogik würde
 * genau das nicht abdecken, worauf es ankommt.
 */
describe.skipIf(!process.env.DATABASE_URL)('Rückstau-Schutz für Druckaufträge', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let instanceId: string;
	/** Ein `ticket`-Auftrag braucht laut Check-Constraint eine echte Position. */
	let orderLineId: string;

	beforeAll(async () => {
		const { rows } = await pool.query<{ id: string }>('select id from events limit 1');
		const eventId = rows[0].id;
		const { rows: inst } = await pool.query<{ id: string }>(
			'insert into print_instances (event_id, name) values ($1, $2) returning id',
			[eventId, `test-rueckstau-${randomUUID().slice(0, 8)}`]
		);
		instanceId = inst[0].id;

		const { rows: lines } = await pool.query<{ id: string }>('select id from order_lines limit 1');
		if (!lines[0]) throw new Error('Test braucht mindestens eine Bestellposition in der Datenbank.');
		orderLineId = lines[0].id;
	});

	afterAll(async () => {
		await pool.query('delete from print_jobs where print_instance_id = $1', [instanceId]);
		await pool.query('delete from print_instances where id = $1', [instanceId]);
		await pool.end();
	});

	/**
	 * Legt einen Auftrag mit einem bestimmten Alter an. `ageExpression` ist
	 * ein SQL-Ausdruck und wird eingesetzt statt als Parameter übergeben --
	 * ein Parameter kann kein Rechen-Ausdruck sein ("30 minutes + interval
	 * '2 minutes'"), und die Werte kommen ausschließlich aus diesem Test.
	 */
	async function jobAged(ageExpression: string): Promise<string> {
		const { rows } = await pool.query<{ id: string }>(
			`insert into print_jobs (print_instance_id, order_line_id, kind, created_at)
			values ($1, $2, 'ticket', now() - (${ageExpression})) returning id`,
			[instanceId, orderLineId]
		);
		return rows[0].id;
	}

	async function deliverableIds(): Promise<string[]> {
		const { rows } = await pool.query<{ id: string }>(
			`select id from print_jobs where print_instance_id = $1 and ${deliverableCondition()}`,
			[instanceId]
		);
		return rows.map((r) => r.id);
	}

	it('liefert frische Aufträge aus und hält den Altbestand zurück', async () => {
		const frisch = await jobAged("interval '1 minute'");
		const alt = await jobAged("interval '3 hours'");

		const auslieferbar = await deliverableIds();
		expect(auslieferbar).toContain(frisch);
		// Der eigentliche Punkt: ein Bon von vor drei Stunden ist wertlos --
		// der Gast ist weg, das Essen ausgegeben. Er würde nur die AKTUELLEN
		// Bons unter Altpapier begraben.
		expect(auslieferbar).not.toContain(alt);
	});

	it('markiert Überfälliges als verfallen, statt es zu löschen', async () => {
		const alt = await jobAged("interval '3 hours'");
		const anzahl = await expireStaleJobs(pool);
		expect(anzahl).toBeGreaterThan(0);

		// Nachvollziehbar bleiben: nichts verschwindet stillschweigend.
		const { rows } = await pool.query<{ expired_at: Date | null; printed_at: Date | null }>(
			'select expired_at, printed_at from print_jobs where id = $1',
			[alt]
		);
		expect(rows).toHaveLength(1);
		expect(rows[0].expired_at).not.toBeNull();
		// Nicht als gedruckt verbuchen -- das wäre eine Lüge im Protokoll.
		expect(rows[0].printed_at).toBeNull();
	});

	it('lässt frische Aufträge beim Aussortieren unangetastet', async () => {
		const frisch = await jobAged("interval '1 minute'");
		await expireStaleJobs(pool);
		const { rows } = await pool.query<{ expired_at: Date | null }>(
			'select expired_at from print_jobs where id = $1',
			[frisch]
		);
		expect(rows[0].expired_at).toBeNull();
	});

	it('zieht die Grenze bei MAX_JOB_AGE, nicht irgendwo', async () => {
		// Knapp darunter muss durchgehen, knapp darüber nicht -- sonst wäre die
		// Konstante nur Dekoration.
		const knappDrunter = await jobAged(`interval '${MAX_JOB_AGE}' - interval '2 minutes'`);
		const knappDrueber = await jobAged(`interval '${MAX_JOB_AGE}' + interval '2 minutes'`);

		const auslieferbar = await deliverableIds();
		expect(auslieferbar).toContain(knappDrunter);
		expect(auslieferbar).not.toContain(knappDrueber);
	});
});
