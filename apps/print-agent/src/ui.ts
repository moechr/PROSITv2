import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { hostname } from 'node:os';
import { readCombinedAgentLog } from './fileLog.js';
import { counters, recentEntries, subscribeToLog } from './log.js';
import { healthSnapshot } from './health.js';
import { printerHealthSnapshot } from './printerHealth.js';
import { isSimulatedOffline, setSimulatedOffline } from './simulate.js';
import { defaultConfigPath, deleteConfig, loadConfig, saveConfig, type AgentConfig, type PrinterMapping } from './config.js';
import { listPrinters } from './printers.js';
import { listRemotePrinters, pair } from './server.js';
import { PAGE_HTML } from './ui-page.js';

/**
 * Kleine lokale Weboberfläche des Agenten (hands-on gewünscht, 2026-08-10:
 * "kann der agent auch mit einer GUI starten? damit man auch den traffic ein
 * bisschen ansehen kann. ähnlich wie beim ordersprinter?").
 *
 * Bewusst als Webseite, die der Agent selbst ausliefert, statt als echtes
 * Fenster: kein GUI-Toolkit, kein Electron, keine plattformabhängigen
 * Bauschritte -- unter Windows und Linux identisch, und der Live-Log läuft
 * über dieselbe SSE-Technik, die die App ohnehin überall verwendet.
 *
 * Sie kann zusätzlich die **Einrichtung**: Kopplungscode eingeben und
 * Drucker zuordnen. Das ersetzt die Rückfragen im Terminal -- Auswahllisten
 * im Browser sind dafür schlicht das bessere Werkzeug.
 *
 * Hört standardmäßig nur auf 127.0.0.1: die Oberfläche darf den
 * Kopplungscode entgegennehmen und die Konfiguration ändern, das gehört
 * nicht offen ins Netz. Wer sie von einem anderen Gerät aus sehen will,
 * setzt PROSIT_AGENT_UI_HOST bewusst.
 */

export const DEFAULT_UI_PORT = 7070;

export interface UiOptions {
	port?: number;
	host?: string;
	/** Wird nach erfolgreicher Einrichtung aufgerufen, damit der Agent die Schleifen (neu) startet. */
	onConfigured?: (config: AgentConfig) => void;
}

function json(res: ServerResponse, status: number, body: unknown): void {
	const payload = JSON.stringify(body);
	res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(payload) });
	res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(chunk as Buffer);
	if (chunks.length === 0) return {};
	return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

export async function startUi(options: UiOptions = {}): Promise<{ url: string; close: () => Promise<void> }> {
	const port = options.port ?? Number(process.env.PROSIT_AGENT_UI_PORT ?? DEFAULT_UI_PORT);
	const host = options.host ?? process.env.PROSIT_AGENT_UI_HOST ?? '127.0.0.1';

	const server = createServer((req, res) => {
		void handle(req, res, options).catch((err) => {
			json(res, 500, { error: (err as Error).message });
		});
	});

	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, host, resolve);
	});

	return {
		url: `http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/`,
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections?.();
				server.close(() => resolve());
			})
	};
}

async function handle(req: IncomingMessage, res: ServerResponse, options: UiOptions): Promise<void> {
	const url = new URL(req.url ?? '/', 'http://localhost');

	if (url.pathname === '/') {
		res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
		res.end(PAGE_HTML);
		return;
	}

	/** Live-Protokoll. Gleiche Bauart wie der SSE-Kanal des Servers. */
	if (url.pathname === '/events') {
		res.writeHead(200, {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache, no-transform',
			Connection: 'keep-alive'
		});
		res.write(': verbunden\n\n');
		const unsubscribe = subscribeToLog((entry) => res.write(`data: ${JSON.stringify(entry)}\n\n`));
		// Hält die Verbindung offen, wenn längere Zeit nichts passiert.
		const heartbeat = setInterval(() => res.write(': ping\n\n'), 20_000);
		req.on('close', () => {
			clearInterval(heartbeat);
			unsubscribe();
		});
		return;
	}

	/**
	 * Debug-Log herunterladen (hands-on vorgemerkt, 2026-08-17) -- die
	 * rotierende Datei aus fileLog.ts, nicht nur der In-Memory-Ringpuffer
	 * der Live-Ansicht (der einen Neustart nicht übersteht).
	 */
	if (url.pathname === '/api/log') {
		// Ortszeit des Agent-Rechners statt UTC (2026-12-16).
		const timeStamp = new Date().toLocaleString('sv-SE').replace(' ', '_').replace(/:/g, '-');
		const content = readCombinedAgentLog();
		res.writeHead(200, {
			'Content-Type': 'text/plain; charset=utf-8',
			'Content-Disposition': `attachment; filename="prosit-agent-log-${timeStamp}.log"`,
			'Content-Length': Buffer.byteLength(content)
		});
		res.end(content);
		return;
	}

	if (url.pathname === '/api/status') {
		const config = await loadConfig();
		json(res, 200, {
			configured: Boolean(config),
			configPath: defaultConfigPath(),
			serverUrl: config?.serverUrl ?? null,
			printers: config?.printers ?? [],
			counters,
			health: healthSnapshot(),
			// Zweites Glied der Kette: Verbindung zum Drucker. Ohne das zeigte die
			// Oberfläche nur die Verbindung zum SERVER an -- und die stand am
			// 2026-08-13 durchgehend, während zwei Stunden lang kein Bon herauskam.
			printerHealth: printerHealthSnapshot(),
			simulatedOffline: isSimulatedOffline(),
			entries: recentEntries()
		});
		return;
	}

	/** Für die Einrichtungsmaske: was gibt es hier und was gibt es am Server. */
	if (url.pathname === '/api/printers') {
		const serverUrl = url.searchParams.get('serverUrl')?.replace(/\/+$/, '') ?? '';
		const local = await listPrinters();
		let remote: Array<{ id: string; name: string; transport: string }> = [];
		let remoteError: string | null = null;
		if (serverUrl) {
			try {
				remote = (await listRemotePrinters(serverUrl)).filter((p) => p.transport === 'agent');
			} catch (err) {
				remoteError = (err as Error).message;
			}
		}
		json(res, 200, { local, remote, remoteError, suggestedName: hostname() });
		return;
	}

	if (url.pathname === '/api/pair' && req.method === 'POST') {
		const body = await readJsonBody(req);
		const serverUrl = String(body.serverUrl ?? '').replace(/\/+$/, '');
		const code = String(body.code ?? '').trim();
		const name = String(body.name ?? '').trim() || hostname();
		const mappings = (body.printers as PrinterMapping[] | undefined) ?? [];

		if (!serverUrl || !code) return json(res, 400, { error: 'Serveradresse und Code werden gebraucht.' });
		if (mappings.length === 0) return json(res, 400, { error: 'Mindestens ein Drucker muss zugeordnet sein.' });

		try {
			const { agentId, token } = await pair(serverUrl, code, name);
			const config: AgentConfig = { serverUrl, token, agentId, printers: mappings };
			await saveConfig(config);
			options.onConfigured?.(config);
			json(res, 201, { ok: true });
		} catch (err) {
			json(res, 400, { error: (err as Error).message });
		}
		return;
	}

	/**
	 * Nur die Drucker-Zuordnung ändern (hands-on gefragt, 2026-08-10: "wie kann
	 * ich den druck agent lokal zurücksetzen? zB für druckeränderungen?").
	 *
	 * Bewusst OHNE neue Kopplung: ein anderer Drucker am selben Rechner ist
	 * kein neuer Agent. Das Token bleibt gültig, es braucht also keinen Code
	 * aus der Verwaltung -- genau der Fall, der im Betrieb am häufigsten
	 * vorkommt (Drucker getauscht, umbenannt, anderer Anschluss).
	 */
	if (url.pathname === '/api/remap' && req.method === 'POST') {
		const config = await loadConfig();
		if (!config) return json(res, 400, { error: 'Noch nicht eingerichtet — bitte zuerst koppeln.' });

		const body = await readJsonBody(req);
		const mappings = (body.printers as PrinterMapping[] | undefined) ?? [];
		if (mappings.length === 0) return json(res, 400, { error: 'Mindestens ein Drucker muss zugeordnet sein.' });

		const updated: AgentConfig = { ...config, printers: mappings };
		await saveConfig(updated);
		options.onConfigured?.(updated);
		json(res, 200, { ok: true });
		return;
	}

	if (url.pathname === '/api/simulate' && req.method === 'POST') {
		const body = await readJsonBody(req);
		setSimulatedOffline(Boolean(body.offline));
		json(res, 200, { simulatedOffline: isSimulatedOffline() });
		return;
	}

	/**
	 * Vollständig zurücksetzen: Konfiguration weg, danach steht wieder die
	 * Einrichtung da. Für den Fall, dass der Agent an einen anderen Server
	 * soll oder die Kopplung in der Verwaltung entfernt wurde.
	 */
	if (url.pathname === '/api/reset' && req.method === 'POST') {
		await deleteConfig();
		json(res, 200, { ok: true });
		return;
	}

	res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
	res.end('Nicht gefunden');
}
