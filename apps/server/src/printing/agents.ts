import { createHash, randomBytes, randomInt } from 'node:crypto';
import type pg from 'pg';
import { m, UebersetzbarerFehler } from '../i18n/meldungen.js';

/**
 * Kopplung lokaler Druck-Agenten (Ebene 8, Stufe 2). Der Agent bekommt seine
 * Konfiguration NICHT aus einer von Hand gepflegten Datei (so macht es
 * OrderSprinters javaprinter mit seiner config.json), sondern über einen
 * kurzlebigen Code aus der Verwaltung: Code eingeben -> dauerhaftes Token +
 * Druckerliste. Umbenennen, Transportwechsel und Bon-Layout brauchen danach
 * kein Anfassen des Geräts mehr, der Server bleibt die Quelle der Wahrheit.
 */

/** Kurz genug zum Abtippen, lang genug gegen blindes Raten innerhalb der Gültigkeit. */
const CODE_LENGTH = 6;
/** Ohne 0/O/1/I/l -- die werden beim Abtippen von einem Bildschirm regelmäßig verwechselt. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_TTL_MINUTES = 15;

export function generatePairingCode(): string {
	let code = '';
	for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
	return code;
}

/**
 * Tokens werden nur als Hash gespeichert -- der Klartext existiert genau
 * einmal, in der Antwort auf die Kopplung. SHA-256 ohne Salt ist hier
 * bewusst ausreichend: anders als ein Passwort ist das Token bereits
 * 256 Bit Zufall, ein Wörterbuchangriff greift daran nicht an.
 */
export function hashToken(token: string): string {
	return createHash('sha256').update(token).digest('hex');
}

export function generateToken(): string {
	return randomBytes(32).toString('base64url');
}

export interface PairingCode {
	code: string;
	expiresAt: Date;
}

export async function createPairingCode(pool: pg.Pool, eventId: string): Promise<PairingCode> {
	// Alte, abgelaufene Codes desselben Events gleich mit aufräumen -- die
	// Tabelle soll nicht über ein Fest hinweg volllaufen.
	await pool.query('delete from print_pairing_codes where event_id = $1 and (expires_at < now() or used_at is not null)', [
		eventId
	]);

	const code = generatePairingCode();
	const { rows } = await pool.query<{ expires_at: Date }>(
		`insert into print_pairing_codes (code, event_id, expires_at)
		values ($1, $2, now() + ($3 || ' minutes')::interval)
		returning expires_at`,
		[code, eventId, String(CODE_TTL_MINUTES)]
	);
	return { code, expiresAt: rows[0].expires_at };
}

export class PairingError extends UebersetzbarerFehler {}

export interface PairedAgent {
	agentId: string;
	token: string;
	eventId: string;
}

/**
 * Löst einen Code ein und legt dabei den Agenten an. Der Code ist danach
 * verbraucht -- ein zweiter Versuch mit demselben Code scheitert, auch
 * innerhalb der Gültigkeit.
 */
export async function redeemPairingCode(pool: pg.Pool, code: string, agentName: string): Promise<PairedAgent> {
	const client = await pool.connect();
	try {
		await client.query('begin');
		// `for update` gegen zwei gleichzeitige Einlösungen desselben Codes --
		// unwahrscheinlich, aber der Fall wäre ein zweiter Agent mit gültigem
		// Token, den niemand angelegt hat.
		const { rows } = await client.query<{ event_id: string }>(
			`select event_id from print_pairing_codes
			where code = $1 and used_at is null and expires_at > now()
			for update`,
			[code.trim().toUpperCase()]
		);
		if (!rows[0]) throw new PairingError(m('agent.kopplungUngueltig'));

		const token = generateToken();
		const { rows: agentRows } = await client.query<{ id: string }>(
			'insert into print_agents (event_id, name, token_hash) values ($1, $2, $3) returning id',
			[rows[0].event_id, agentName, hashToken(token)]
		);
		await client.query('update print_pairing_codes set used_at = now(), agent_id = $2 where code = $1', [
			code.trim().toUpperCase(),
			agentRows[0].id
		]);
		await client.query('commit');
		return { agentId: agentRows[0].id, token, eventId: rows[0].event_id };
	} catch (err) {
		await client.query('rollback');
		throw err;
	} finally {
		client.release();
	}
}

export interface AgentIdentity {
	id: string;
	name: string;
	eventId: string;
}

/**
 * Ordnet ein Bearer-Token einem Agenten zu und vermerkt das Lebenszeichen.
 *
 * Ausdrücklich **Identifikation, keine Zugangskontrolle**: der Server hat
 * insgesamt keine Auth (dokumentierter, offener Design-Fork), die
 * Druck-Routen bleiben deshalb auch ohne Token bedienbar -- die
 * Warteschlangen-Ansicht der Verwaltung ruft dieselben Endpunkte auf. Das
 * Token beantwortet "welcher Agent war das und lebt er noch", nicht "darf er
 * das". Sobald es echte Auth gibt, ist das hier die Stelle, an der sie
 * andockt.
 */
export async function identifyAgent(pool: pg.Pool, authorizationHeader: string | undefined): Promise<AgentIdentity | null> {
	const token = authorizationHeader?.startsWith('Bearer ') ? authorizationHeader.slice(7).trim() : null;
	if (!token) return null;

	const { rows } = await pool.query<{ id: string; name: string; event_id: string }>(
		'update print_agents set last_seen_at = now() where token_hash = $1 returning id, name, event_id',
		[hashToken(token)]
	);
	if (!rows[0]) return null;
	return { id: rows[0].id, name: rows[0].name, eventId: rows[0].event_id };
}
