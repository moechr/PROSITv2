import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startUi } from './ui.js';

/**
 * Durchstich der Zentrale gegen einen **nachgebauten** PROSIT-Server.
 *
 * Warum nachgebaut und nicht der echte: Geprüft wird hier die Zentrale, und
 * zwar in genau den Lagen, die sich mit einem echten Server kaum herstellen
 * lassen -- ein System, das gar nicht antwortet, eines ohne hinterlegten
 * Zugang, ein abgelehnter Import. Die Gegenprobe gegen den echten Server ist
 * ein eigener Schritt (siehe README) und ersetzt das nicht.
 *
 * Der Stub prüft dabei mit, dass die Zentrale das Token wirklich mitschickt --
 * ohne das sähe eine Übersicht heil aus, während im Betrieb überall 401 stünde.
 */
describe('Zentrale gegen einen nachgebauten Server', () => {
	let stub: Server;
	let stubUrl: string;
	let ui: Awaited<ReturnType<typeof startUi>>;
	let uiUrl: string;
	let arbeitsordner: string;
	let configPath: string;
	let profileOrdner: string;

	/** Was der Stub zuletzt als Import empfangen hat -- der Beweis fürs Ausrollen. */
	let empfangenesProfil: unknown = null;
	/** Nächste Import-Antwort; lässt sich für den Ablehnungsfall umstellen. */
	let importAntwort = { status: 200, body: { ok: true } as Record<string, unknown> };

	const PROFIL = { version: 2, products: [{ name: 'Bier', price: 350 }], stations: [{ name: 'Theke' }] };

	beforeAll(async () => {
		stub = createServer((req, res) => {
			const url = new URL(req.url ?? '/', 'http://localhost');
			const angemeldet = req.headers.authorization === 'Bearer test-token';
			const sende = (status: number, body: unknown) => {
				res.writeHead(status, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify(body));
			};

			// Öffentlich, genau wie beim echten Server.
			if (url.pathname === '/health') return sende(200, { ok: true, standby: false, gitSha: 'abc1234567', gestartetAm: 1 });
			if (url.pathname === '/staff') {
				return sende(200, {
					staff: [
						{ id: 'p1', name: 'Chefin', role: 'admin', allowedViews: ['verwaltung'] },
						{ id: 'p2', name: 'Kellner', role: 'kellner', allowedViews: ['bedienung'] }
					]
				});
			}
			if (url.pathname === '/login') return sende(200, { token: 'test-token', staff: { name: 'Chefin' } });

			// Alles Weitere verlangt den Zugang -- wie hinter requireAuth.
			if (!angemeldet) return sende(401, { error: 'auth_required' });

			if (url.pathname === '/print-instances') {
				return sende(200, {
					printInstances: [
						{
							id: 'd1',
							name: 'Theke',
							transport: 'network',
							host: '10.0.0.9',
							lastSeenAt: null,
							lastError: null,
							addressConfirmedAt: null,
							pendingJobs: 2
						}
					]
				});
			}
			if (url.pathname === '/backup-status') {
				return sende(200, { enabled: true, directory: '/backups', intervalMinutes: 60, lastSuccessAt: 5, lastError: null, lastErrorAt: null });
			}
			if (url.pathname === '/devices') {
				return sende(200, {
					devices: [{ online: true }, { online: false }],
					zugeordnetOffline: [{ deviceId: 'x' }]
				});
			}
			if (url.pathname === '/export') return sende(200, PROFIL);
			if (url.pathname === '/import' && req.method === 'POST') {
				const teile: Buffer[] = [];
				req.on('data', (c: Buffer) => teile.push(c));
				req.on('end', () => {
					empfangenesProfil = JSON.parse(Buffer.concat(teile).toString('utf8'));
					sende(importAntwort.status, importAntwort.body);
				});
				return;
			}
			sende(404, { error: 'not_found' });
		});
		await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', resolve));
		stubUrl = `http://127.0.0.1:${(stub.address() as { port: number }).port}`;

		arbeitsordner = await mkdtemp(join(tmpdir(), 'prosit-zentrale-it-'));
		configPath = join(arbeitsordner, 'config.json');
		profileOrdner = join(arbeitsordner, 'profile');
		ui = await startUi({ port: 0, host: '127.0.0.1', configPath, profileDir: profileOrdner });
		uiUrl = ui.url.replace(/\/$/, '');
	});

	afterAll(async () => {
		await ui.close();
		await new Promise<void>((resolve) => stub.close(() => resolve()));
		await rm(arbeitsordner, { recursive: true, force: true });
	});

	async function api(pfad: string, init?: RequestInit) {
		const res = await fetch(`${uiUrl}${pfad}`, init);
		return { status: res.status, body: (await res.json()) as Record<string, never> };
	}

	async function stand() {
		return (await api('/api/stand')).body as unknown as {
			systeme: {
				id: string;
				name: string;
				token: boolean;
				personName: string | null;
				ueberblick: Record<string, unknown>;
			}[];
			profile: { name: string; dateiname: string }[];
		};
	}

	it('zeigt ein System ohne hinterlegten Zugang trotzdem als erreichbar', async () => {
		const angelegt = await api('/api/systeme', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name: 'Fest-Server', url: stubUrl })
		});
		expect(angelegt.status).toBe(201);

		const s = (await stand()).systeme[0];
		expect(s.ueberblick.erreichbar, 'ohne Zugang gar nichts zu zeigen wäre das Gegenteil einer Übersicht').toBe(true);
		expect(s.ueberblick.gitSha).toBe('abc1234567');
		// Die rechtepflichtigen Teile bleiben leer, aber ohne Fehlermeldung.
		expect(s.ueberblick.drucker).toBeNull();
		expect(s.token).toBe(false);
	});

	it('weist eine Adresse ohne Schema ab -- sonst entsteht ein unbrauchbarer Eintrag', async () => {
		const res = await api('/api/systeme', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name: 'Krumm', url: '192.168.1.5:3000' })
		});
		expect(res.status).toBe(400);
	});

	it('meldet sich wie eine Person an und sieht danach Drucker, Sicherung und Geräte', async () => {
		const id = (await stand()).systeme[0].id;

		const personen = (await api(`/api/systeme/${id}/personen`)).body as unknown as { personen: { id: string }[] };
		expect(personen.personen).toHaveLength(2);

		const res = await api(`/api/systeme/${id}/anmelden`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ staffId: 'p1' })
		});
		expect(res.status).toBe(200);

		const s = (await stand()).systeme[0];
		expect(s.personName, 'ohne Namen weiß niemand, wessen Zugang dort liegt').toBe('Chefin');
		// Der eigentliche Beweis: Der Stub gibt diese Daten nur mit Token heraus.
		expect((s.ueberblick.drucker as { name: string }[])[0].name).toBe('Theke');
		expect((s.ueberblick.sicherung as { enabled: boolean }).enabled).toBe(true);
		expect(s.ueberblick.geraete).toEqual({ online: 1, gesamt: 2, zugeordnetOffline: 1 });
	});

	it('gibt das Token nie an die Oberfläche zurück', async () => {
		// Die Seite braucht nur zu wissen, OB einer hinterlegt ist. Ein Token im
		// JSON läge im Browser-Verlauf und in jedem Screenshot.
		const roh = await fetch(`${uiUrl}/api/stand`).then((r) => r.text());
		expect(roh).not.toContain('test-token');
		expect((await stand()).systeme[0].token).toBe(true);
	});

	it('zieht ein Profil und rollt es unverändert wieder aus', async () => {
		const id = (await stand()).systeme[0].id;

		const gezogen = await api(`/api/systeme/${id}/profil-ziehen`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ name: 'Sommerfest 2026' })
		});
		expect(gezogen.status).toBe(201);

		const liste = (await stand()).profile;
		expect(liste.map((p) => p.name)).toContain('Sommerfest-2026');

		empfangenesProfil = null;
		const ausgerollt = await api(`/api/systeme/${id}/profil-ausrollen`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ dateiname: liste[0].dateiname })
		});
		expect(ausgerollt.status).toBe(200);
		// Unverändert: Ein Werkzeug, das unterwegs etwas umschreibt, wäre genau
		// die Fehlerquelle, die ein Profil vermeiden soll.
		expect(empfangenesProfil).toEqual(PROFIL);
	});

	it('reicht die Ablehnung des Servers im Klartext durch', async () => {
		const id = (await stand()).systeme[0].id;
		const dateiname = (await stand()).profile[0].dateiname;

		importAntwort = {
			status: 409,
			body: { error: 'has_orders', message: 'Am Ziel stehen bereits Bestellungen.' }
		};
		try {
			const res = await api(`/api/systeme/${id}/profil-ausrollen`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ dateiname })
			});
			expect(res.status).toBe(400);
			// "Fehler 409" wäre auf dem Aufbau-Notebook wertlos -- der Satz des
			// Servers sagt, was zu tun ist.
			expect((res.body as unknown as { error: string }).error).toBe('Am Ziel stehen bereits Bestellungen.');
		} finally {
			importAntwort = { status: 200, body: { ok: true } };
		}
	});

	it('hält ein totes System für sich, statt die ganze Übersicht aufzuhalten', async () => {
		await api('/api/systeme', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			// Adresse, an der nichts lauscht.
			body: JSON.stringify({ name: 'Standby (aus)', url: 'http://127.0.0.1:1' })
		});

		const systeme = (await stand()).systeme;
		const lebend = systeme.find((s) => s.name === 'Fest-Server');
		const tot = systeme.find((s) => s.name === 'Standby (aus)');
		expect(tot?.ueberblick.erreichbar).toBe(false);
		expect(tot?.ueberblick.fehler).toBeTruthy();
		// Das ist der Punkt: Der lebende Knoten bleibt vollständig sichtbar.
		expect(lebend?.ueberblick.erreichbar).toBe(true);
		expect(lebend?.ueberblick.drucker).not.toBeNull();
	});
});
