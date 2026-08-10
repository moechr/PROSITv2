import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	createPairingCode,
	generatePairingCode,
	hashToken,
	identifyAgent,
	PairingError,
	redeemPairingCode
} from './agents.js';

/**
 * Kopplung lokaler Druck-Agenten (Ebene 8, Stufe 2, hands-on 2026-08-10).
 * Der Code ist kurz und wird abgetippt -- Ablauf und Einmalverwendung sind
 * deshalb nicht Beiwerk, sondern das, was ihn überhaupt vertretbar macht.
 */
describe.skipIf(!process.env.DATABASE_URL)('Druck-Agenten: Kopplung', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let eventId: string;

	beforeAll(async () => {
		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('agent-test') returning id")).rows[0].id;
	});

	afterAll(async () => {
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	it('erzeugt Codes ohne leicht verwechselbare Zeichen', () => {
		// 0/O und 1/I/l werden beim Abtippen vom Bildschirm regelmäßig
		// vertauscht -- ein Code, der daran scheitert, ist ärgerlicher als ein
		// etwas längerer.
		for (let i = 0; i < 200; i++) {
			expect(generatePairingCode()).not.toMatch(/[01OIl]/);
		}
	});

	it('koppelt einen Agenten und liefert das Token genau einmal aus', async () => {
		const { code } = await createPairingCode(pool, eventId);
		const paired = await redeemPairingCode(pool, code, 'Küchen-PC');

		expect(paired.token).toBeTruthy();
		// Gespeichert wird nur der Hash -- das Klartext-Token darf nirgends liegen.
		const { rows } = await pool.query<{ token_hash: string; name: string }>(
			'select token_hash, name from print_agents where id = $1',
			[paired.agentId]
		);
		expect(rows[0].name).toBe('Küchen-PC');
		expect(rows[0].token_hash).toBe(hashToken(paired.token));
		expect(rows[0].token_hash).not.toBe(paired.token);
	});

	it('lässt denselben Code kein zweites Mal einlösen', async () => {
		const { code } = await createPairingCode(pool, eventId);
		await redeemPairingCode(pool, code, 'Erster');
		await expect(redeemPairingCode(pool, code, 'Zweiter')).rejects.toBeInstanceOf(PairingError);
	});

	it('lehnt einen abgelaufenen Code ab', async () => {
		const { code } = await createPairingCode(pool, eventId);
		await pool.query("update print_pairing_codes set expires_at = now() - interval '1 minute' where code = $1", [code]);
		await expect(redeemPairingCode(pool, code, 'Zuspät')).rejects.toBeInstanceOf(PairingError);
	});

	it('lehnt einen unbekannten Code ab', async () => {
		await expect(redeemPairingCode(pool, 'XXXXXX', 'Fremd')).rejects.toBeInstanceOf(PairingError);
	});

	it('nimmt den Code auch klein geschrieben und mit Leerzeichen an', async () => {
		// Abgetippt wird selten exakt -- daran soll die Einrichtung nicht scheitern.
		const { code } = await createPairingCode(pool, eventId);
		const paired = await redeemPairingCode(pool, `  ${code.toLowerCase()} `, 'Tolerant');
		expect(paired.agentId).toBeTruthy();
	});

	it('erkennt einen Agenten am Token und vermerkt das Lebenszeichen', async () => {
		const { code } = await createPairingCode(pool, eventId);
		const paired = await redeemPairingCode(pool, code, 'Theken-PC');

		const identity = await identifyAgent(pool, `Bearer ${paired.token}`);
		expect(identity?.id).toBe(paired.agentId);
		expect(identity?.name).toBe('Theken-PC');

		const { rows } = await pool.query<{ last_seen_at: Date | null }>('select last_seen_at from print_agents where id = $1', [
			paired.agentId
		]);
		expect(rows[0].last_seen_at).not.toBeNull();
	});

	it('liefert null ohne oder mit falschem Token -- ohne zu werfen', async () => {
		// Die Druck-Routen bleiben absichtlich auch ohne Token bedienbar (die
		// Verwaltungs-Warteschlange nutzt sie), deshalb ist "kein Agent" ein
		// normaler Fall und kein Fehler.
		expect(await identifyAgent(pool, undefined)).toBeNull();
		expect(await identifyAgent(pool, 'Bearer voellig-erfunden')).toBeNull();
		expect(await identifyAgent(pool, 'Basic irgendwas')).toBeNull();
	});
});
