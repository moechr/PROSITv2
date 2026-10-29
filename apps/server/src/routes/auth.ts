import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { verifyPin } from '../auth/pin.js';
import { fehlversuchMerken, fehlversucheVergessen, gesperrtFuer } from '../auth/pinSperre.js';
import { issueToken } from '../auth/token.js';
import { getPool } from '../db.js';
import { meldung } from '../i18n/meldungen.js';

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
				font_scale: 'klein' | 'normal' | 'gross' | 'sehr-gross';
				confirm_before_payment: boolean | null;
				table_entry_mode: 'liste' | 'nummer' | null;
				product_picker_mode: 'kacheln' | 'suche' | null;
				keyboard_layout: 'alphabet' | 'qwertz';
				language: 'de' | 'en' | null;
			}>(
				`select id, name, role, allowed_views, pin_hash, token_version,
				        font_scale, confirm_before_payment, table_entry_mode, product_picker_mode, keyboard_layout, language
				   from staff where id = $1`,
				[body.data.staffId]
			);
			const staff = rows[0];
			if (!staff) return reply.code(404).send({ error: 'not_found', message: meldung(request, 'auth.personUnbekannt') });

			if (staff.pin_hash) {
				if (!body.data.pin) return reply.code(401).send({ error: 'pin_required', message: meldung(request, 'auth.pinNoetig') });
				// Vor dem Prüfen, nicht danach: Während der Sperre wird gar nicht
				// erst verglichen -- auch ein zufällig richtiger PIN kommt nicht durch.
				const minuten = gesperrtFuer(staff.id);
				if (minuten !== null) {
					return reply.code(429).send({ error: 'pin_locked', message: meldung(request, 'auth.zuVieleVersuche', { minuten }) });
				}
				const ok = await verifyPin(body.data.pin, staff.pin_hash);
				if (!ok) {
					fehlversuchMerken(staff.id);
					return reply.code(403).send({ error: 'invalid_pin', message: meldung(request, 'auth.pinFalsch') });
				}
				fehlversucheVergessen(staff.id);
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
				staff: {
					id: staff.id,
					name: staff.name,
					role: staff.role,
					allowedViews: staff.allowed_views,
					// Persönliche Einstellungen (Ebene 11, hands-on gewünscht
					// 2026-09-01) -- bewusst NUR hier in der authentifizierten
					// Login-Antwort, NICHT im öffentlichen GET /staff (das speist
					// die Namensliste der Anmeldeseite und ist ohne Token
					// erreichbar): allowedViews/pinSet dort preiszugeben ist
					// etabliert und für die Anmeldemaske nötig, persönliche
					// Vorlieben sind das nicht.
					fontScale: staff.font_scale,
					confirmBeforePayment: staff.confirm_before_payment,
					tableEntryMode: staff.table_entry_mode,
					productPickerMode: staff.product_picker_mode,
					keyboardLayout: staff.keyboard_layout,
					// NULL = nicht gewählt, es gilt die Sprache des Geräts (Migration 0049).
					language: staff.language
				}
			});
		}
	);

	/**
	 * Persönliche Einstellungen dieser Person ändern (Ebene 11, hands-on
	 * gewünscht 2026-09-01) -- bewusst `/staff/me/...`, nicht `/staff/:id`:
	 * Der Pfad selbst schließt aus, dass jemand die Einstellungen einer
	 * ANDEREN Person ändert, ganz ohne eigene Eigentümerprüfung im Handler.
	 * `/staff` liegt unter Verwaltungsrecht (siehe requireAuth.ts,
	 * NUR_VERWALTUNG) -- diese Route ist dort ausdrücklich ausgenommen
	 * (TROTZDEM_OHNE_VERWALTUNG), sonst könnte nur die Verwaltung die eigene
	 * Schriftgröße einer Bedienung ändern.
	 */
	app.patch('/staff/me/preferences', async (request, reply) => {
		const body = z
			.object({
				fontScale: z.enum(['klein', 'normal', 'gross', 'sehr-gross']),
				confirmBeforePayment: z.boolean().nullable(),
				tableEntryMode: z.enum(['liste', 'nummer']).nullable(),
				productPickerMode: z.enum(['kacheln', 'suche']).nullable(),
				keyboardLayout: z.enum(['alphabet', 'qwertz']),
				// OPTIONAL, anders als die übrigen Felder: Ein Gerät, das noch die
				// App-Fassung von vor der Zweisprachigkeit im Zwischenspeicher hat,
				// kennt dieses Feld nicht. Wäre es Pflicht, scheiterte dort jedes
				// Speichern -- auch das der Schriftgröße --, bis sich das Gerät
				// aktualisiert. Fehlt es, bleibt die gespeicherte Sprache, wie sie ist.
				language: z.enum(['de', 'en']).nullable().optional()
			})
			.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request', details: body.error.flatten() });

		// `requireAuth` (globaler Hook, app.ts) hat `staffAuth` schon angehängt
		// -- diese Route braucht Anmeldung wie jede schreibende (Standard),
		// nur KEIN Verwaltungsrecht (siehe Kommentar oben).
		const staffId = request.staffAuth?.staffId;
		if (!staffId) return reply.code(401).send({ error: 'auth_required' });

		const mitSprache = body.data.language !== undefined;
		await getPool().query(
			`update staff set font_scale = $2, confirm_before_payment = $3, table_entry_mode = $4, product_picker_mode = $5, keyboard_layout = $6${mitSprache ? ', language = $7' : ''} where id = $1`,
			[
				staffId,
				body.data.fontScale,
				body.data.confirmBeforePayment,
				body.data.tableEntryMode,
				body.data.productPickerMode,
				body.data.keyboardLayout,
				...(mitSprache ? [body.data.language] : [])
			]
		);
		return reply.send({ ok: true });
	});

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
