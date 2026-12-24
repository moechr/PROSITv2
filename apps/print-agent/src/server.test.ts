import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getEventListeners } from 'node:events';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchJobs, mitZeitgrenze } from './server.js';

/**
 * Listener-Leck in `mitZeitgrenze` (im Log eines Knotens, 2026-12-20:
 * MaxListenersExceededWarning). Die Schleifen geben ein Abbruchsignal mit,
 * das so lange lebt wie der Agent; früher hängte jeder Abruf dort zwei
 * Listener an und nahm sie nie wieder ab.
 */

let server: Server;
let url = '';
let langsam = false;

beforeAll(async () => {
	server = createServer((req, res) => {
		const antworten = () => {
			if (req.url?.startsWith('/print-instances/kaputt/')) {
				res.writeHead(404, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify({ message: 'Drucker unbekannt' }));
				return;
			}
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end('{"jobs":[]}');
		};
		if (langsam) setTimeout(antworten, 2000);
		else antworten();
	});
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
	server.closeAllConnections?.();
	await new Promise((r) => server.close(r));
});

describe('mitZeitgrenze', () => {
	it('lässt nach vielen Aufträgen keine Listener am Signal der Schleife zurück', async () => {
		const schleife = new AbortController();
		for (let i = 0; i < 30; i++) await fetchJobs(url, 't', 'drucker-1', 0, schleife.signal);
		expect(getEventListeners(schleife.signal, 'abort')).toHaveLength(0);
	}, 20_000);

	it('gibt auch nach einer Fehlerantwort frei', async () => {
		const schleife = new AbortController();
		for (let i = 0; i < 20; i++) {
			await expect(fetchJobs(url, 't', 'kaputt', 0, schleife.signal)).rejects.toThrow('Drucker unbekannt');
		}
		expect(getEventListeners(schleife.signal, 'abort')).toHaveLength(0);
	});

	it('bricht einen laufenden Abruf weiterhin ab, wenn die Schleife stoppt', async () => {
		const schleife = new AbortController();
		langsam = true;
		try {
			const abruf = fetchJobs(url, 't', 'drucker-1', 0, schleife.signal);
			setTimeout(() => schleife.abort(new Error('Agent stoppt')), 50);
			await expect(abruf).rejects.toThrow();
		} finally {
			langsam = false;
		}
		expect(getEventListeners(schleife.signal, 'abort')).toHaveLength(0);
	});

	it('bricht nach der Zeitgrenze ab, auch ohne äußeres Signal', async () => {
		const grenze = mitZeitgrenze(20);
		await new Promise((r) => setTimeout(r, 60));
		expect(grenze.signal.aborted).toBe(true);
	});

	it('übernimmt ein schon abgebrochenes Signal sofort, ohne Listener anzuhängen', () => {
		const schleife = new AbortController();
		schleife.abort(new Error('schon weg'));
		const grenze = mitZeitgrenze(10_000, schleife.signal);
		expect(grenze.signal.aborted).toBe(true);
		expect(getEventListeners(schleife.signal, 'abort')).toHaveLength(0);
	});
});
