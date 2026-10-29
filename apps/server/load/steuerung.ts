/**
 * Steuerseite des Lasttests: zeigt live, was die virtuellen Geräte erleben,
 * und nimmt Änderungen entgegen. Nur `node:http`, keine Abhängigkeiten --
 * der Generator soll sich auf jedem Laptop starten lassen.
 *
 * Lauscht auf allen Schnittstellen, damit man vom Handy oder vom Rechner am
 * Server aus zusehen kann. Es gibt keine Anmeldung: Wer im selben Netz ist,
 * kann die Last verstellen. Für ein Testnetz ist das gewollt, im Fest-WLAN
 * mit Gästen nicht -- dann `--port 0` und nur die Konsole.
 */

import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Lauf } from './lauf.js';

const SEITE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'steuerung.html');

async function lesen(req: IncomingMessage): Promise<Record<string, unknown>> {
	let text = '';
	for await (const teil of req) text += teil;
	try {
		return text ? (JSON.parse(text) as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

export function adressen(port: number): string[] {
	const liste = [`http://localhost:${port}`];
	for (const schnittstellen of Object.values(networkInterfaces())) {
		for (const s of schnittstellen ?? []) if (s.family === 'IPv4' && !s.internal) liste.push(`http://${s.address}:${port}`);
	}
	return liste;
}

export function steuerungStarten(lauf: Lauf, port: number, beenden: () => void): void {
	const server = createServer(async (req, res) => {
		const antworten = (status: number, daten: unknown) => {
			res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
			res.end(JSON.stringify(daten));
		};
		try {
			if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
				res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
				res.end(await readFile(SEITE, 'utf8'));
				return;
			}
			if (req.method === 'GET' && req.url === '/stand') return antworten(200, lauf.stand());
			if (req.method === 'POST' && req.url === '/einstellungen') {
				await lauf.aendern(await lesen(req));
				return antworten(200, lauf.stand());
			}
			if (req.method === 'POST' && req.url === '/aktion') {
				const { art, sek } = await lesen(req);
				if (art === 'pause') lauf.pausieren(true);
				else if (art === 'weiter') lauf.pausieren(false);
				else if (art === 'funkloch') lauf.funklochFuerAlle(typeof sek === 'number' ? Math.min(Math.max(sek, 1), 600) : 20);
				else if (art === 'drucker-aus') lauf.druckerAus(typeof sek === 'number' ? Math.min(Math.max(sek, 1), 1800) : 60);
				else if (art === 'beenden') beenden();
				else return antworten(400, { error: 'unbekannte Aktion' });
				return antworten(200, lauf.stand());
			}
			antworten(404, { error: 'nicht gefunden' });
		} catch (err) {
			antworten(500, { error: String(err) });
		}
	});
	server.listen(port, '0.0.0.0');
}
