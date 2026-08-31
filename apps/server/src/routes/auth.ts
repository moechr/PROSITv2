import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { verifyPin } from '../auth/pin.js';
import { issueToken } from '../auth/token.js';
import { getPool } from '../db.js';

/**
 * Echte Anmeldung (Ebene 11, hands-on gewünscht 2026-08-27 -- Herleitung
 * siehe Session-Memory project_prosit_auth_plan.md).
 *
 * Vereinfacht gegenüber dem bisherigen deferred-PIN-Modell
 * (`zugriff.svelte.ts`, PIN erst beim Öffnen einer kritischen Ansicht):
 * hier wird der PIN gleich beim Login verlangt, sofern die Person einen
 * hinterlegt hat -- bei echter Auth ergibt ein Token, das erst nachträglich
 * volle Rechte bekommt, wenig Sinn. Personen OHNE hinterlegten PIN können
 * sich weiterhin ohne PIN anmelden, exakt wie im bestehenden Modell.
 */
export function registerAuthRoutes(app: FastifyInstance) {
	const loginBody = z.object({
		staffId: z.string().uuid(),
		pin: z.string().optional()
	});

	app.post(
		'/login',
		// Enger als das globale Limit aus app.ts (Ebene 12, öffentliche
		// Vorführung): Die Personenliste ist absichtlich ohne PIN erreichbar
		// (siehe Kommentar oben), `/login` ist damit die Route, an der ein
		// PIN durchprobiert werden könnte. 20 Versuche/Minute reichen für
		// jeden echten Tippfehler bei weitem, machen ein Durchprobieren aber
		// spürbar langsam.
		{ config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
		async (request, reply) => {
			const body = loginBody.safeParse(request.body);
			if (!body.success) return reply.code(400).send({ error: 'invalid_request' });

			const pool = getPool();
			const { rows } = await pool.query<{
				id: string;
				name: string;
				role: 'kellner' | 'station' | 'admin';
				allowed_views: string[];
				pin_hash: string | null;
				token_version: number;
			}>('select id, name, role, allowed_views, pin_hash, token_version from staff where id = $1', [body.data.staffId]);
			const staff = rows[0];
			if (!staff) return reply.code(404).send({ error: 'not_found', message: 'Diese Person ist nicht (mehr) angelegt.' });

			if (staff.pin_hash) {
				if (!body.data.pin) return reply.code(401).send({ error: 'pin_required', message: 'Für diese Person ist ein PIN hinterlegt.' });
				const ok = await verifyPin(body.data.pin, staff.pin_hash);
				if (!ok) return reply.code(403).send({ error: 'invalid_pin', message: 'PIN stimmt nicht.' });
			}

			const token = issueToken({
				staffId: staff.id,
				name: staff.name,
				role: staff.role,
				allowedViews: staff.allowed_views,
				tokenVersion: staff.token_version
			});

			return reply.send({
				token,
				staff: { id: staff.id, name: staff.name, role: staff.role, allowedViews: staff.allowed_views }
			});
		}
	);

	/**
	 * Widerruf: erhöht `token_version`, alle zuvor ausgestellten Tokens dieser
	 * Person werden beim nächsten Online-Check ungültig (siehe requireAuth.ts).
	 * Trifft nur Routen, die tatsächlich `requireAuth` nutzen -- im Trial also
	 * nur `POST /orders`.
	 */
	app.post('/staff/:id/revoke-sessions', async (request, reply) => {
		const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
		if (!params.success) return reply.code(400).send({ error: 'invalid_request' });

		const pool = getPool();
		const { rowCount } = await pool.query('update staff set token_version = token_version + 1 where id = $1', [params.data.id]);
		if (rowCount === 0) return reply.code(404).send({ error: 'not_found' });
		return reply.send({ ok: true });
	});
}
