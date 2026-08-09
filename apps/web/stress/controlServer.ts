import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { getConfig, updateConfig, type StressConfig } from './config.js';
import { listActors, totals } from './stats.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Einmal beim Start gelesen (nicht bei jedem Request) -- ein simples
// Wegwerf-Werkzeug für eine Sitzung, kein Hot-Reload nötig; wer control.html
// ändert, startet den Stresstest ohnehin neu.
const controlHtml = readFileSync(path.join(__dirname, 'control.html'), 'utf-8');

function sendJson(res: import('node:http').ServerResponse, status: number, body: unknown) {
	const payload = JSON.stringify(body);
	res.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Content-Length': Buffer.byteLength(payload)
	});
	res.end(payload);
}

async function readBody(req: import('node:http').IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks).toString('utf-8');
}

/**
 * Winziger, bewusst dependency-freier HTTP-Server (nur `node:http`) für die
 * Steuerseite des sichtbaren Multi-Browser-Stresstests -- siehe README.md.
 * Kein WebSocket/SSE-Push nötig: die Steuerseite pollt `/api/status` einmal
 * pro Sekunde, das reicht für ein Dashboard, das ohnehin nur während einer
 * manuell beobachteten Stresstest-Sitzung offen ist.
 */
export function startControlServer(port = 4477) {
	const server = createServer(async (req, res) => {
		try {
			const url = new URL(req.url ?? '/', 'http://localhost');

			if (req.method === 'GET' && url.pathname === '/') {
				res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
				res.end(controlHtml);
				return;
			}

			if (req.method === 'GET' && url.pathname === '/api/status') {
				sendJson(res, 200, { config: getConfig(), actors: listActors(), totals: totals() });
				return;
			}

			if (req.method === 'POST' && url.pathname === '/api/config') {
				const body = await readBody(req);
				let patch: Partial<StressConfig>;
				try {
					patch = JSON.parse(body || '{}');
				} catch {
					sendJson(res, 400, { error: 'invalid_json' });
					return;
				}
				const next = updateConfig(patch);
				sendJson(res, 200, { config: next });
				return;
			}

			res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
			res.end('Not found');
		} catch (err) {
			sendJson(res, 500, { error: 'internal_error', message: err instanceof Error ? err.message : String(err) });
		}
	});

	server.listen(port);
	return server;
}
