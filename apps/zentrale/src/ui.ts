import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { anmelden, personen, profilAusrollen, profilZiehen, ueberblick } from './client.js';
import { defaultConfigPath, loadConfig, saveConfig, type System } from './config.js';
import { VORGAENGE, istVorgangName, knotenZustand, vorgangAusfuehren } from './ha.js';
import { profilLesen, profilLoeschen, profilSpeichern, profileListe } from './profile.js';
import { PAGE_HTML } from './ui-page.js';

/**
 * Lokale Weboberfläche der Zentrale.
 *
 * Hört standardmäßig **nur auf 127.0.0.1**: Die Seite verwaltet
 * Verwaltungs-Zugänge zu allen eingetragenen Systemen -- das ist der
 * empfindlichste Datenbestand im ganzen Projekt und gehört nicht offen ins
 * Netz. Wer sie von einem anderen Gerät aus sehen will, setzt
 * PROSIT_ZENTRALE_HOST bewusst.
 *
 * Gleiche Bauart wie die Oberfläche des Druck-Agenten: ein Node-Prozess, eine
 * Seite als String, kein Build-Schritt.
 */

export const DEFAULT_PORT = 7080;

export interface UiOptions {
	port?: number;
	host?: string;
	/** Nur für Tests: eigener Ort für die Konfiguration. */
	configPath?: string;
	profileDir?: string;
}

function json(res: ServerResponse, status: number, body: unknown): void {
	const payload = JSON.stringify(body);
	res.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Content-Length': Buffer.byteLength(payload)
	});
	res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(chunk as Buffer);
	if (chunks.length === 0) return {};
	return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

export async function startUi(options: UiOptions = {}): Promise<{ url: string; close: () => Promise<void> }> {
	const port = options.port ?? Number(process.env.PROSIT_ZENTRALE_PORT ?? DEFAULT_PORT);
	const host = options.host ?? process.env.PROSIT_ZENTRALE_HOST ?? '127.0.0.1';

	const server = createServer((req, res) => {
		void handle(req, res, options).catch((err) => json(res, 500, { error: (err as Error).message }));
	});

	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, host, resolve);
	});

	// Den TATSÄCHLICHEN Port erfragen, nicht den gewünschten: Mit Port 0 sucht
	// das Betriebssystem einen freien aus (so laufen die Tests, ohne sich
	// gegenseitig den Port wegzunehmen), und dann wäre `port` hier 0.
	const adresse = server.address();
	const echterPort = typeof adresse === 'object' && adresse ? adresse.port : port;

	return {
		url: `http://${host === '0.0.0.0' ? 'localhost' : host}:${echterPort}/`,
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections?.();
				server.close(() => resolve());
			})
	};
}

/** Ein System aus der Konfiguration holen -- oder sauber mit 404 antworten. */
async function findeSystem(id: string, configPath?: string): Promise<System | null> {
	const config = await loadConfig(configPath);
	return config.systeme.find((s) => s.id === id) ?? null;
}

async function handle(req: IncomingMessage, res: ServerResponse, options: UiOptions): Promise<void> {
	const url = new URL(req.url ?? '/', 'http://localhost');
	const pfad = url.pathname;
	const configPath = options.configPath;
	const dir = options.profileDir;

	if (pfad === '/') {
		res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
		res.end(PAGE_HTML);
		return;
	}

	/**
	 * Der komplette Stand in einer Antwort: alle Systeme abgefragt, dazu die
	 * Profilliste.
	 *
	 * Die Systeme werden **nebeneinander** abgefragt -- nacheinander würde ein
	 * einzelnes totes System (Zeitüberschreitung) die ganze Übersicht
	 * blockieren, und genau das ist der Fall, in dem man sie am dringendsten
	 * braucht.
	 */
	if (pfad === '/api/stand') {
		const config = await loadConfig(configPath);
		const systeme = await Promise.all(
			config.systeme.map(async (s) => {
				const blick = await ueberblick(s);
				// Nur wenn die API schweigt, ueber SSH nachsehen -- sonst liefe
				// bei jedem Takt der Uebersicht (20 s) eine eigene
				// SSH-Verbindung je Knoten, fuer eine Auskunft, die /health
				// gerade schon gegeben hat.
				const zustand = !blick.erreichbar && s.sshHost ? await knotenZustand(s) : null;
				return {
				id: s.id,
				name: s.name,
				url: s.url,
				personName: s.personName,
				// Anders als das Token kein Geheimnis, sondern eine LAN-Adresse --
				// die Seite braucht sie, um die HA-Knoepfe ueberhaupt anzuzeigen.
				sshHost: s.sshHost,
				// Das Token selbst geht NICHT an die Seite -- sie braucht nur zu
				// wissen, ob eines hinterlegt ist.
				token: Boolean(s.token),
				ueberblick: blick,
				zustand
				};
			})
		);
		json(res, 200, {
			systeme,
			profile: await profileListe(dir),
			configPath: defaultConfigPath(),
			// Titel und "muss nachgefragt werden" kommen aus EINER Quelle (ha.ts)
			// statt in der Seite noch einmal getippt zu werden.
			vorgaenge: Object.fromEntries(
				Object.entries(VORGAENGE).map(([k, v]) => [k, { titel: v.titel, einschneidend: v.einschneidend }])
			)
		});
		return;
	}

	if (pfad === '/api/systeme' && req.method === 'POST') {
		const body = await readJsonBody(req);
		const name = String(body.name ?? '').trim();
		const rohAdresse = String(body.url ?? '').trim().replace(/\/+$/, '');
		if (!name || !rohAdresse) return json(res, 400, { error: 'Name und Adresse werden gebraucht.' });
		if (!/^https?:\/\//i.test(rohAdresse)) {
			return json(res, 400, { error: 'Die Adresse muss mit http:// oder https:// beginnen.' });
		}

		const config = await loadConfig(configPath);
		const sshHost = String(body.sshHost ?? '').trim() || null;
		config.systeme.push({
			id: randomUUID(),
			name,
			url: rohAdresse,
			token: '',
			personName: null,
			sshHost,
			repoDir: null
		});
		await saveConfig(config, configPath);
		json(res, 201, { ok: true });
		return;
	}

	const systemTreffer = pfad.match(/^\/api\/systeme\/([^/]+)(\/[a-z-]+)?$/);
	if (systemTreffer) {
		const id = systemTreffer[1];
		const unterpfad = systemTreffer[2] ?? '';
		const system = await findeSystem(id, configPath);
		if (!system) return json(res, 404, { error: 'Dieses System steht nicht (mehr) in der Liste.' });

		if (!unterpfad && req.method === 'DELETE') {
			const config = await loadConfig(configPath);
			config.systeme = config.systeme.filter((s) => s.id !== id);
			await saveConfig(config, configPath);
			return json(res, 200, { ok: true });
		}

		if (unterpfad === '/ssh' && req.method === 'POST') {
			const body = await readJsonBody(req);
			const config = await loadConfig(configPath);
			const eintrag = config.systeme.find((s) => s.id === id);
			if (eintrag) {
				eintrag.sshHost = String(body.sshHost ?? '').trim() || null;
				await saveConfig(config, configPath);
			}
			return json(res, 200, { ok: true });
		}

		/**
		 * Einen der beiden HA-Vorgaenge auf dem Knoten ausloesen. Was von hier
		 * kommt, ist ausschliesslich die AUSWAHL zwischen zwei fest verdrahteten
		 * Vorgaengen -- nie ein Befehlstext (siehe ha.ts).
		 */
		if (unterpfad === '/ha' && req.method === 'POST') {
			const body = await readJsonBody(req);
			const vorgang = String(body.vorgang ?? '');
			if (!istVorgangName(vorgang)) return json(res, 400, { error: 'Unbekannter Vorgang.' });
			if (!system.sshHost) return json(res, 400, { error: 'Für dieses System ist kein SSH-Zugang hinterlegt.' });
			const ergebnis = await vorgangAusfuehren(system, vorgang);
			// Auch im Fehlerfall 200: Die Ausgabe der Skripte IST die Antwort,
			// die der Admin lesen muss ("Partner antwortet noch -- Abbruch"),
			// und die soll die Oberflaeche anzeigen statt sie als
			// Netzwerkfehler zu verschlucken.
			return json(res, 200, ergebnis);
		}

		if (unterpfad === '/personen') {
			try {
				return json(res, 200, { personen: await personen(system.url) });
			} catch (err) {
				return json(res, 502, { error: (err as Error).message });
			}
		}

		if (unterpfad === '/anmelden' && req.method === 'POST') {
			const body = await readJsonBody(req);
			const staffId = String(body.staffId ?? '');
			const pin = body.pin ? String(body.pin) : undefined;
			try {
				const { token, name } = await anmelden(system.url, staffId, pin);
				const config = await loadConfig(configPath);
				const eintrag = config.systeme.find((s) => s.id === id);
				if (eintrag) {
					eintrag.token = token;
					eintrag.personName = name;
					await saveConfig(config, configPath);
				}
				return json(res, 200, { ok: true });
			} catch (err) {
				return json(res, 400, { error: (err as Error).message });
			}
		}

		if (unterpfad === '/profil-ziehen' && req.method === 'POST') {
			const body = await readJsonBody(req);
			try {
				const profil = await profilZiehen(system);
				const eintrag = await profilSpeichern(String(body.name ?? ''), profil, dir);
				return json(res, 201, { ok: true, profil: eintrag });
			} catch (err) {
				return json(res, 400, { error: (err as Error).message });
			}
		}

		if (unterpfad === '/profil-ausrollen' && req.method === 'POST') {
			const body = await readJsonBody(req);
			try {
				const profil = await profilLesen(String(body.dateiname ?? ''), dir);
				await profilAusrollen(system, profil);
				return json(res, 200, { ok: true });
			} catch (err) {
				return json(res, 400, { error: (err as Error).message });
			}
		}
	}

	const profilTreffer = pfad.match(/^\/api\/profile\/(.+)$/);
	if (profilTreffer && req.method === 'DELETE') {
		try {
			await profilLoeschen(decodeURIComponent(profilTreffer[1]), dir);
			return json(res, 200, { ok: true });
		} catch (err) {
			return json(res, 400, { error: (err as Error).message });
		}
	}

	res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
	res.end('Nicht gefunden');
}
