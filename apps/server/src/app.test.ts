import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';

/**
 * Deckt `trustProxy: true` ab (siehe Kommentar in app.ts). Ein echter
 * Vorfall auf der öffentlichen Cloud-Demo (2026-09-01): Der Server ist in
 * jedem Deployment nur über Caddy erreichbar, nie direkt (kein `ports:` am
 * `server`-Service). Ohne `trustProxy` sah Fastify als Absender jeder
 * Anfrage immer nur Caddys eigene Container-IP -- das Rate-Limit
 * (app.ts, nur unter `PUBLIC_DEMO=true` aktiv) zählte dadurch nicht pro
 * Besucher, sondern in einen einzigen, von allen gleichzeitigen Besuchern
 * GEMEINSAM geteilten Topf. Zwei Personen, die gemeinsam durchklickten,
 * lösten dadurch für alle gerade anwesenden Besucher einen scheinbaren
 * Ausfall (429) aus -- weit unterhalb dessen, was ein einzelner Besucher
 * je auslösen würde.
 *
 * Der Test prüft die eigentliche Ursache (liest `request.ip` den
 * weitergereichten Header?), nicht das Rate-Limit-Verhalten selbst noch
 * einmal nach -- dessen Standard-Schlüsselermittlung (`@fastify/rate-limit`)
 * baut ohnehin auf `request.ip` auf und ist dort schon getestet.
 */
describe('trustProxy', () => {
	it('request.ip liest X-Forwarded-For, nicht die TCP-Peer-Adresse von Caddy', async () => {
		const app = await buildApp();
		app.get('/__ip-test', async (request) => ({ ip: request.ip }));

		const res = await app.inject({
			method: 'GET',
			url: '/__ip-test',
			headers: { 'x-forwarded-for': '203.0.113.42' }
		});
		expect(res.json().ip).toBe('203.0.113.42');
		await app.close();
	});
});
