import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPin } from '../auth/pin.js';
import { MAX_FEHLVERSUCHE, pinSperreLeeren } from '../auth/pinSperre.js';
import { buildApp } from '../app.js';

/**
 * `app.inject()` statt eines echten Ports, dasselbe eingebaute Fastify-
 * Testwerkzeug, das `buildApp()` laut eigenem Kommentar genau dafür von
 * `index.ts` trennt. Erster Test in diesem Projekt, der auf HTTP-Ebene statt
 * gegen die reinen DB-Funktionen prüft -- hier passend, weil `requireAuth`
 * genau an der HTTP-Schicht (Header, Statuscodes) ansetzt.
 */
describe.skipIf(!process.env.DATABASE_URL)('Anmeldung und globale Sperre', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let app: Awaited<ReturnType<typeof buildApp>>;
	let eventId: string;
	let tableId: string;
	let productId: string;
	let staffOhnePin: string;
	let staffMitPin: string;
	const PIN = '4711';

	beforeAll(async () => {
		app = await buildApp();
		await app.ready();

		eventId = (await pool.query<{ id: string }>("insert into events (name) values ('auth-test') returning id")).rows[0].id;
		const roomId = (
			await pool.query<{ id: string }>('insert into rooms (event_id, label) values ($1, $2) returning id', [eventId, 'Testraum'])
		).rows[0].id;
		tableId = (
			await pool.query<{ id: string }>('insert into tables (event_id, room_id, table_number) values ($1, $2, $3) returning id', [
				eventId,
				roomId,
				1
			])
		).rows[0].id;
		productId = (
			await pool.query<{ id: string }>(
				'insert into products (event_id, name, price, stock) values ($1, $2, $3, $4) returning id',
				[eventId, 'Testprodukt', 5, null]
			)
		).rows[0].id;

		staffOhnePin = (
			await pool.query<{ id: string }>(
				"insert into staff (event_id, name, role, allowed_views) values ($1, 'Anna', 'kellner', array['bedienung']) returning id",
				[eventId]
			)
		).rows[0].id;
		const pinHash = await hashPin(PIN);
		staffMitPin = (
			await pool.query<{ id: string }>(
				"insert into staff (event_id, name, role, allowed_views, pin_hash) values ($1, 'Berta', 'admin', array['bedienung','verwaltung'], $2) returning id",
				[eventId, pinHash]
			)
		).rows[0].id;
	});

	afterAll(async () => {
		await app.close();
		// Bestellungen zuerst -- order_line_components.ingredient_id ist
		// `restrict`, siehe seedDemo.ts.
		await pool.query('delete from orders where event_id = $1', [eventId]);
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	it('meldet eine Person ohne hinterlegten PIN direkt an', async () => {
		const res = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffOhnePin } });
		expect(res.statusCode).toBe(200);
		const body = res.json();
		expect(body.staff.name).toBe('Anna');
		expect(typeof body.token).toBe('string');
		expect(body.token.split('.')).toHaveLength(3);
	});

	it('liefert die persönlichen Einstellungen mit ihren Standardwerten mit', async () => {
		// Ebene 11, hands-on gewünscht 2026-09-01. Standard einer frisch
		// angelegten Person: normale Schriftgröße, keine der beiden
		// Übersteuerungen gesetzt -- es gilt die event-weite Vorgabe.
		const res = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffOhnePin } });
		expect(res.json().staff).toMatchObject({
			fontScale: 'normal',
			confirmBeforePayment: null,
			tableEntryMode: null,
			productPickerMode: null,
			// Standard seit Migration 0047 (hands-on gewünscht, 2026-09-03:
			// "Quertz soll default sein"), nicht mehr 'alphabet'.
			keyboardLayout: 'qwertz',
			// Migration 0049: nicht gewählt -- es gilt die Sprache des Geräts.
			language: null
		});
	});

	it('verlangt den PIN für eine Person, die einen hinterlegt hat', async () => {
		const ohnePin = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffMitPin } });
		expect(ohnePin.statusCode).toBe(401);
		expect(ohnePin.json().error).toBe('pin_required');

		const falscherPin = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffMitPin, pin: '0000' } });
		expect(falscherPin.statusCode).toBe(403);

		const richtig = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffMitPin, pin: PIN } });
		expect(richtig.statusCode).toBe(200);
		expect(richtig.json().staff.name).toBe('Berta');
	});

	function orderPayload() {
		return {
			id: randomUUID(),
			tableId,
			lines: [{ id: randomUUID(), productId, name: 'Testprodukt', price: 5, qty: 1 }]
		};
	}

	it('lehnt POST /orders ohne Token ab', async () => {
		const res = await app.inject({ method: 'POST', url: '/orders', payload: orderPayload() });
		expect(res.statusCode).toBe(401);
		expect(res.json().error).toBe('auth_required');
		expect(res.json().message).toBe('Anmeldung erforderlich.');
	});

	it('antwortet in der Sprache, die die App mitschickt', async () => {
		const res = await app.inject({
			method: 'POST',
			url: '/orders',
			payload: orderPayload(),
			headers: { 'accept-language': 'en' }
		});
		expect(res.statusCode).toBe(401);
		expect(res.json().error).toBe('auth_required');
		expect(res.json().message).toBe('Login required.');
	});

	it('lehnt POST /orders mit kaputtem Token ab', async () => {
		const res = await app.inject({
			method: 'POST',
			url: '/orders',
			headers: { authorization: 'Bearer offensichtlich-kein-echtes-token' },
			payload: orderPayload()
		});
		expect(res.statusCode).toBe(401);
		expect(res.json().error).toBe('auth_invalid');
	});

	it('bucht mit gültigem Token -- und übernimmt den Namen aus dem Token, nicht aus einem (hier gar nicht mehr vorhandenen) Client-Feld', async () => {
		const login = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffOhnePin } });
		const { token } = login.json();

		const payload = orderPayload();
		const res = await app.inject({
			method: 'POST',
			url: '/orders',
			headers: { authorization: `Bearer ${token}` },
			payload
		});
		expect(res.statusCode).toBe(201);

		const { rows } = await pool.query<{ waiter_name: string }>('select waiter_name from orders where id = $1', [payload.id]);
		expect(rows[0].waiter_name).toBe('Anna');
	});

	it('kassiert unter dem Namen aus dem Token, nicht dem aus dem Body -- und eine Wiederholung bucht nicht doppelt', async () => {
		const { token } = (await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffOhnePin } })).json();
		const headers = { authorization: `Bearer ${token}` };
		const order = orderPayload();
		expect((await app.inject({ method: 'POST', url: '/orders', headers, payload: order })).statusCode).toBe(201);

		const zahlung = { id: randomUUID(), lines: [{ lineId: order.lines[0].id, qty: 1 }], tipAmount: 0, waiterName: 'Mallory' };
		const erste = await app.inject({ method: 'POST', url: `/tables/${tableId}/pay`, headers, payload: zahlung });
		expect(erste.statusCode).toBe(200);
		const zweite = await app.inject({ method: 'POST', url: `/tables/${tableId}/pay`, headers, payload: zahlung });
		expect(zweite.statusCode).toBe(200);
		expect(zweite.json()).toEqual(erste.json());

		const { rows } = await pool.query<{ waiter_name: string }>('select waiter_name from payments where id = $1', [zahlung.id]);
		expect(rows).toHaveLength(1);
		expect(rows[0].waiter_name).toBe('Anna');
	});

	it('sperrt eine Person nach zu vielen falschen PINs -- auch der richtige PIN kommt dann nicht durch', async () => {
		try {
			for (let i = 0; i < MAX_FEHLVERSUCHE; i++) {
				const falsch = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffMitPin, pin: '0000' } });
				expect(falsch.statusCode).toBe(403);
			}
			const gesperrt = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffMitPin, pin: PIN } });
			expect(gesperrt.statusCode).toBe(429);
			expect(gesperrt.json().error).toBe('pin_locked');

			// Andere Personen bleiben unberührt.
			expect((await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffOhnePin } })).statusCode).toBe(200);
		} finally {
			// Die Tests weiter unten melden Berta mit PIN an.
			pinSperreLeeren();
		}
	});

	it('Widerruf (revoke-sessions) macht ein zuvor ausgestelltes Token beim nächsten Request ungültig', async () => {
		const login = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffOhnePin } });
		const { token } = login.json();

		const vorWiderruf = await app.inject({
			method: 'POST',
			url: '/orders',
			headers: { authorization: `Bearer ${token}` },
			payload: orderPayload()
		});
		expect(vorWiderruf.statusCode).toBe(201);

		// Der Widerruf ist eine Verwaltungshandlung: Er braucht ein Token MIT
		// Verwaltungsfreigabe -- Anna (nur Bedienung) darf sich nicht selbst
		// oder andere abmelden, sonst wäre die Rechtestufe wirkungslos.
		const adminLogin = await app.inject({
			method: 'POST',
			url: '/login',
			payload: { staffId: staffMitPin, pin: PIN }
		});
		const widerruf = await app.inject({
			method: 'POST',
			url: `/staff/${staffOhnePin}/revoke-sessions`,
			headers: { authorization: `Bearer ${adminLogin.json().token}` }
		});
		expect(widerruf.statusCode).toBe(200);

		const nachWiderruf = await app.inject({
			method: 'POST',
			url: '/orders',
			headers: { authorization: `Bearer ${token}` },
			payload: orderPayload()
		});
		expect(nachWiderruf.statusCode).toBe(401);
		expect(nachWiderruf.json().error).toBe('auth_revoked');
	});
	/**
	 * Die eigentliche Absicherung des Umbaus von "je Route freigeschaltet" auf
	 * "standardmäßig gesperrt" (siehe auth/requireAuth.ts).
	 *
	 * Der Vorläufer gate'te nur `POST /orders`. Ein Test, der nur das prüft,
	 * würde grün bleiben, wenn die globale Sperre wieder herausfällt und alle
	 * ÜBRIGEN 53 schreibenden Routen offen stehen -- genau der Fehler, den
	 * dieser Umbau verhindern soll. Deshalb hier bewusst Routen aus ganz
	 * unterschiedlichen Bereichen.
	 */
	describe('standardmäßig gesperrt', () => {
		const geschuetzt: { method: 'POST' | 'PATCH' | 'DELETE'; url: string }[] = [
			{ method: 'POST', url: '/products' },
			{ method: 'POST', url: '/staff' },
			{ method: 'POST', url: '/rooms' },
			{ method: 'POST', url: '/broadcasts' },
			{ method: 'POST', url: '/print-instances' },
			{ method: 'POST', url: '/import' },
			{ method: 'POST', url: '/database-restore' },
			{ method: 'PATCH', url: '/event' },
			{ method: 'PATCH', url: '/staff/me/preferences' },
			{ method: 'DELETE', url: '/print-instances/00000000-0000-0000-0000-000000000000' }
		];

		for (const route of geschuetzt) {
			it(`${route.method} ${route.url} ohne Token -> 401`, async () => {
				const res = await app.inject({ method: route.method, url: route.url, payload: {} });
				expect(res.statusCode, `${route.method} ${route.url} war ohne Anmeldung erreichbar`).toBe(401);
			});
		}

		/**
		 * Sensible Lesezugriffe: Sie tragen Daten aus dem Haus (Konfiguration,
		 * kompletter Datenbestand, Protokolle) und sind deshalb trotz `GET`
		 * gesperrt.
		 */
		for (const url of ['/export', '/database-backup', '/server-log', '/action-log', '/backup-status', '/devices']) {
			it(`GET ${url} ohne Token -> 401`, async () => {
				const res = await app.inject({ method: 'GET', url });
				expect(res.statusCode, `GET ${url} war ohne Anmeldung erreichbar`).toBe(401);
			});
		}

		/**
		 * Der Router dekodiert `%xx` vor dem Routing -- die Sperre muss
		 * dieselbe Route auch in kodierter Schreibweise erkennen (Fund
		 * 2026-10-29: `/databas%65-backup` lieferte den Dump ohne Anmeldung).
		 */
		for (const url of ['/databas%65-backup', '/%65xport', '/server-l%6Fg']) {
			it(`GET ${url} (kodiert) ohne Token -> 401`, async () => {
				const res = await app.inject({ method: 'GET', url });
				expect(res.statusCode, `GET ${url} war ohne Anmeldung erreichbar`).toBe(401);
			});
		}
	});

	/**
	 * Die Gegenprobe: Was offen bleiben MUSS, muss auch offen bleiben. Ohne
	 * diese Tests wäre "alles sperren" trivial richtig -- und die App
	 * unbenutzbar, weil man sich nicht mehr anmelden könnte.
	 */
	describe('bewusste Ausnahmen bleiben erreichbar', () => {
		it('GET /health ohne Token', async () => {
			expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
		});

		it('GET /staff ohne Token -- sonst kann die Anmeldeseite keine Namensliste bauen', async () => {
			expect((await app.inject({ method: 'GET', url: '/staff' })).statusCode).toBe(200);
		});

		it('GET /menu ohne Token -- Speisekarte bleibt vorerst offen (siehe requireAuth.ts)', async () => {
			expect((await app.inject({ method: 'GET', url: '/menu' })).statusCode).toBe(200);
		});

		it('POST /print-agents/pair ohne Token -- der Agent hat beim Koppeln noch keines', async () => {
			// Falscher Code -> 400/404, aber eben NICHT 401: die Route ist erreichbar.
			const res = await app.inject({
				method: 'POST',
				url: '/print-agents/pair',
				payload: { code: 'XXXXXX', name: 'Test' }
			});
			expect(res.statusCode).not.toBe(401);
		});
	});
	/**
	 * Angemeldet ist nicht dasselbe wie berechtigt.
	 *
	 * Ohne diese Stufe könnte jede angemeldete Person die Speisekarte umbauen,
	 * Personal anlegen oder die Datenbank überschreiben -- ein verlorenes
	 * Bedien-Tablet wäre damit deutlich mehr als ein verlorenes Bestellgerät.
	 *
	 * "Anna" hat nur `bedienung`, "Berta" zusätzlich `verwaltung` (siehe
	 * beforeAll oben) -- genau die Unterscheidung, um die es hier geht.
	 */
	describe('Verwaltungsrecht', () => {
		async function tokenFuer(staffId: string, pin?: string): Promise<string> {
			const res = await app.inject({ method: 'POST', url: '/login', payload: { staffId, pin } });
			return res.json().token;
		}

		it('lässt eine Bedienung nicht an die Verwaltung -- 403, nicht 401', async () => {
			const res = await app.inject({
				method: 'POST',
				url: '/products',
				headers: { authorization: `Bearer ${await tokenFuer(staffOhnePin)}` },
				payload: {}
			});
			// 403 statt 401: Angemeldet ist sie ja -- ihr fehlt die Freigabe.
			expect(res.statusCode).toBe(403);
			expect(res.json().error).toBe('forbidden');
		});

		it('auch nicht über eine kodierte Schreibweise der Route', async () => {
			const res = await app.inject({
				method: 'POST',
				url: '/pr%6Fducts',
				headers: { authorization: `Bearer ${await tokenFuer(staffOhnePin)}` },
				payload: {}
			});
			expect(res.statusCode).toBe(403);
			expect(res.json().error).toBe('forbidden');
		});

		it('lässt dieselbe Person aber ihre eigene Arbeit tun', async () => {
			const res = await app.inject({
				method: 'POST',
				url: '/orders',
				headers: { authorization: `Bearer ${await tokenFuer(staffOhnePin)}` },
				payload: orderPayload()
			});
			expect(res.statusCode, 'eine Bedienung muss bestellen dürfen').toBe(201);
		});

		it('den eigenen PIN prüfen bleibt erlaubt -- sonst käme sie nicht an die Kasse', async () => {
			const res = await app.inject({
				method: 'POST',
				url: `/staff/${staffOhnePin}/verify-pin`,
				headers: { authorization: `Bearer ${await tokenFuer(staffOhnePin)}` },
				payload: { pin: '0000' }
			});
			/**
			 * Achtung, zwei verschiedene 403 an derselben Stelle: Die Route
			 * selbst antwortet mit 403, wenn der PIN nicht stimmt (siehe
			 * admin.ts) -- und die Rechteprüfung ebenfalls, wenn die Freigabe
			 * fehlt. Der erste Testentwurf prüfte nur "nicht 403" und wäre
			 * damit auch dann rot gewesen, wenn die Ausnahme sauber greift.
			 *
			 * Unterschieden wird am Rumpf: Die Rechteprüfung schickt
			 * `error: 'forbidden'`, die PIN-Prüfung `ok: false`.
			 */
			expect(res.json().error, 'Rechteprüfung hat die eigene PIN-Prüfung blockiert').not.toBe('forbidden');
		});

		it.each(['/reports/summary', '/reports/verlauf', '/reports/bericht.pdf', '/reports/orders.csv'])(
			'GET %s nur mit Verwaltungsrecht',
			async (url) => {
				const mit = async (staffId: string, pin?: string) => {
					const { token } = (await app.inject({ method: 'POST', url: '/login', payload: { staffId, pin } })).json();
					return (await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } })).statusCode;
				};
				expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
				expect((await app.inject({ method: 'HEAD', url })).statusCode).toBe(401);
				expect(await mit(staffOhnePin)).toBe(403);
				expect(await mit(staffMitPin, PIN)).toBe(200);
			}
		);

		it('eine Person MIT Verwaltungsfreigabe kommt durch', async () => {
			const res = await app.inject({
				method: 'POST',
				url: '/products',
				headers: { authorization: `Bearer ${await tokenFuer(staffMitPin, PIN)}` },
				payload: {}
			});
			// 400 (leerer Body) statt 403 -- die Berechtigung selbst stimmt.
			expect(res.statusCode).not.toBe(403);
		});

		it('die eigenen Einstellungen ändern bleibt erlaubt -- sonst könnte nur die Verwaltung die eigene Schriftgröße einer Bedienung ändern', async () => {
			const res = await app.inject({
				method: 'PATCH',
				url: '/staff/me/preferences',
				headers: { authorization: `Bearer ${await tokenFuer(staffOhnePin)}` },
				payload: {
					fontScale: 'gross',
					confirmBeforePayment: null,
					tableEntryMode: null,
					productPickerMode: null,
					keyboardLayout: 'alphabet'
				}
			});
			expect(res.json().error, 'Rechteprüfung hat die eigene Einstellungsänderung blockiert').not.toBe('forbidden');
			expect(res.statusCode).toBe(200);
		});
	});

	/** Ebene 11, hands-on gewünscht 2026-09-01: "anpassbare Schriftgröße pro user", "bestätigung vor dem kassieren, tischauswahl öffnet mit -- per user einstellbar". */
	describe('PATCH /staff/me/preferences', () => {
		// Eigene, kleine Variante statt der gleichnamigen Hilfsfunktion aus
		// `describe('Verwaltungsrecht', ...)` oben -- die ist dort bewusst
		// lokal (block-scoped), dieser Block ist ein Geschwister, kein Kind.
		async function tokenFuer(staffId: string, pin?: string): Promise<string> {
			const res = await app.inject({ method: 'POST', url: '/login', payload: { staffId, pin } });
			return res.json().token;
		}

		it('schreibt alle fünf Felder auf die eigene Zeile -- und nur die eigene', async () => {
			const res = await app.inject({
				method: 'PATCH',
				url: '/staff/me/preferences',
				headers: { authorization: `Bearer ${await tokenFuer(staffOhnePin)}` },
				payload: {
					fontScale: 'sehr-gross',
					confirmBeforePayment: true,
					tableEntryMode: 'nummer',
					productPickerMode: 'suche',
					keyboardLayout: 'qwertz'
				}
			});
			expect(res.statusCode).toBe(200);

			const { rows } = await pool.query<{
				font_scale: string;
				confirm_before_payment: boolean | null;
				table_entry_mode: string | null;
				product_picker_mode: string | null;
				keyboard_layout: string;
			}>(
				'select font_scale, confirm_before_payment, table_entry_mode, product_picker_mode, keyboard_layout from staff where id = $1',
				[staffOhnePin]
			);
			expect(rows[0]).toEqual({
				font_scale: 'sehr-gross',
				confirm_before_payment: true,
				table_entry_mode: 'nummer',
				product_picker_mode: 'suche',
				keyboard_layout: 'qwertz'
			});

			// Berta (die andere Person) bleibt unberührt -- keine versehentliche
			// Anfrage ohne WHERE-Bedingung.
			const { rows: berta } = await pool.query<{ font_scale: string }>('select font_scale from staff where id = $1', [
				staffMitPin
			]);
			expect(berta[0].font_scale).toBe('normal');
		});

		it('setzt eine Übersteuerung auf NULL zurück, statt sie stehen zu lassen', async () => {
			const token = await tokenFuer(staffOhnePin);
			await app.inject({
				method: 'PATCH',
				url: '/staff/me/preferences',
				headers: { authorization: `Bearer ${token}` },
				payload: {
					fontScale: 'normal',
					confirmBeforePayment: true,
					tableEntryMode: 'nummer',
					productPickerMode: 'suche',
					keyboardLayout: 'qwertz'
				}
			});

			const zurueckgesetzt = await app.inject({
				method: 'PATCH',
				url: '/staff/me/preferences',
				headers: { authorization: `Bearer ${token}` },
				payload: {
					fontScale: 'normal',
					confirmBeforePayment: null,
					tableEntryMode: null,
					productPickerMode: null,
					keyboardLayout: 'alphabet'
				}
			});
			expect(zurueckgesetzt.statusCode).toBe(200);

			const { rows } = await pool.query<{
				confirm_before_payment: boolean | null;
				table_entry_mode: string | null;
				product_picker_mode: string | null;
			}>('select confirm_before_payment, table_entry_mode, product_picker_mode from staff where id = $1', [staffOhnePin]);
			expect(rows[0]).toEqual({ confirm_before_payment: null, table_entry_mode: null, product_picker_mode: null });
		});

		describe('Sprache (Migration 0049)', () => {
			const grund = {
				fontScale: 'normal',
				confirmBeforePayment: null,
				tableEntryMode: null,
				productPickerMode: null,
				keyboardLayout: 'qwertz'
			};
			async function sprache(): Promise<string | null> {
				const { rows } = await pool.query<{ language: string | null }>('select language from staff where id = $1', [
					staffOhnePin
				]);
				return rows[0].language;
			}

			it('speichert die Sprache und liefert sie bei der nächsten Anmeldung mit', async () => {
				const res = await app.inject({
					method: 'PATCH',
					url: '/staff/me/preferences',
					headers: { authorization: `Bearer ${await tokenFuer(staffOhnePin)}` },
					payload: { ...grund, language: 'en' }
				});
				expect(res.statusCode).toBe(200);
				expect(await sprache()).toBe('en');

				// Genau dafür steht sie am Konto und nicht nur im Gerät: Sie gilt
				// auf jedem Gerät, auf dem sich die Person anmeldet.
				const login = await app.inject({ method: 'POST', url: '/login', payload: { staffId: staffOhnePin } });
				expect(login.json().staff.language).toBe('en');
			});

			it('lässt die Sprache stehen, wenn ein älteres Gerät das Feld nicht mitschickt', async () => {
				// Ein Gerät mit der App-Fassung von vor der Zweisprachigkeit im
				// Zwischenspeicher kennt das Feld nicht. Wäre es Pflicht, scheiterte
				// dort jedes Speichern -- auch das der Schriftgröße.
				const token = await tokenFuer(staffOhnePin);
				await app.inject({
					method: 'PATCH',
					url: '/staff/me/preferences',
					headers: { authorization: `Bearer ${token}` },
					payload: { ...grund, language: 'en' }
				});
				const altesGeraet = await app.inject({
					method: 'PATCH',
					url: '/staff/me/preferences',
					headers: { authorization: `Bearer ${token}` },
					payload: { ...grund, fontScale: 'gross' }
				});
				expect(altesGeraet.statusCode).toBe(200);
				expect(await sprache()).toBe('en');
			});

			it('setzt die Sprache auf "nicht gewählt" zurück', async () => {
				const res = await app.inject({
					method: 'PATCH',
					url: '/staff/me/preferences',
					headers: { authorization: `Bearer ${await tokenFuer(staffOhnePin)}` },
					payload: { ...grund, language: null }
				});
				expect(res.statusCode).toBe(200);
				expect(await sprache()).toBeNull();
			});

			it('lehnt eine Sprache ab, die es nicht gibt', async () => {
				const res = await app.inject({
					method: 'PATCH',
					url: '/staff/me/preferences',
					headers: { authorization: `Bearer ${await tokenFuer(staffOhnePin)}` },
					payload: { ...grund, language: 'fr' }
				});
				expect(res.statusCode).toBe(400);
			});
		});

		it('lehnt eine unbekannte Schriftgröße ab', async () => {
			const res = await app.inject({
				method: 'PATCH',
				url: '/staff/me/preferences',
				headers: { authorization: `Bearer ${await tokenFuer(staffOhnePin)}` },
				payload: {
					fontScale: 'riesig',
					confirmBeforePayment: null,
					tableEntryMode: null,
					productPickerMode: null,
					keyboardLayout: 'alphabet'
				}
			});
			expect(res.statusCode).toBe(400);
		});
	});
});
