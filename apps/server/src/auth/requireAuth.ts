import type { FastifyReply, FastifyRequest } from 'fastify';
import { getPool } from '../db.js';
import { verifyToken } from './token.js';

/**
 * Fastify-`preHandler` für einzelne Routen (Trial-Branch "experiment/
 * token-auth") -- bewusst NICHT global registriert. Dieser Versuch gate't
 * nur `POST /orders` (siehe routes/orders.ts) als eine einzelne,
 * aussagekräftige Stichprobe, nicht die ganze API auf einmal -- der volle
 * Umbau (jede schreibende Route, siehe Auth-Plan-Artefakt "Was sich im
 * App-Verhalten ändern müsste") ist ein eigener, größerer Auftrag.
 *
 * Zwei Prüfstufen, genau wie im Plan beschrieben:
 * 1. Signatur + Ablauf -- rein rechnerisch, keine DB (siehe token.ts).
 * 2. `token_version` gegen die Datenbank -- das ist die Widerrufsprüfung,
 *    läuft nur, wenn ohnehin eine DB-Verbindung da ist (der Request kommt
 *    ja gerade an, das Gerät ist in diesem Moment online).
 *
 * Bei Erfolg hängt sich `request.staffAuth` mit den aktuellen (nicht den im
 * Token eingefrorenen) `allowedViews` an -- ändert die Verwaltung die Rechte
 * einer Person, wirkt das damit sofort beim nächsten Request, ohne auf den
 * Ablauf des alten Tokens warten zu müssen.
 */
export interface StaffAuth {
	staffId: string;
	name: string;
	role: 'kellner' | 'station' | 'admin';
	allowedViews: string[];
}

declare module 'fastify' {
	interface FastifyRequest {
		staffAuth?: StaffAuth;
	}
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
	const header = request.headers.authorization;
	const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : null;
	if (!token) {
		reply.code(401).send({ error: 'auth_required', message: 'Anmeldung erforderlich.' });
		return;
	}

	const payload = verifyToken(token);
	if (!payload) {
		reply.code(401).send({ error: 'auth_invalid', message: 'Anmeldung abgelaufen oder ungültig -- bitte erneut anmelden.' });
		return;
	}

	const pool = getPool();
	const { rows } = await pool.query<{ token_version: number; allowed_views: string[]; name: string; role: string }>(
		'select token_version, allowed_views, name, role from staff where id = $1',
		[payload.staffId]
	);
	const staff = rows[0];
	if (!staff || staff.token_version !== payload.tokenVersion) {
		reply.code(401).send({ error: 'auth_revoked', message: 'Anmeldung wurde zurückgezogen -- bitte erneut anmelden.' });
		return;
	}

	request.staffAuth = {
		staffId: payload.staffId,
		name: staff.name,
		role: staff.role as StaffAuth['role'],
		allowedViews: staff.allowed_views
	};
}
