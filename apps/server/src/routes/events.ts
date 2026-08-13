import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { eventBus } from '../events/bus.js';
import { beschreibePlattform, deviceRegistry, parseRolle } from '../devices/registry.js';

export function registerEventRoutes(app: FastifyInstance) {
	app.get('/events', (request, reply) => {
		// Fastify soll die Antwort nicht selbst verwalten/abschließen — wir
		// schreiben über die Lebensdauer der Verbindung wiederholt auf reply.raw.
		// Wichtig: reply.hijack() überspringt Fastifys gesamte Response-Pipeline,
		// also auch die onSend-Hooks von @fastify/cors — ohne den Header hier von
		// Hand zu setzen, blockt der Browser jede plattformübergreifende
		// EventSource-Verbindung (z. B. Handy im LAN gegen eine andere
		// Server-IP) lautlos mit einem CORS-Fehler, der wie ein Verbindungsfehler
		// aussieht und den Reconnect-Backoff in eine Dauerschleife treibt.
		reply.hijack();
		reply.raw.writeHead(200, {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache, no-transform',
			Connection: 'keep-alive',
			'Access-Control-Allow-Origin': request.headers.origin ?? '*'
		});
		reply.raw.write(': connected\n\n');

		eventBus.subscribe(reply);

		// Geräte-Übersicht (Ebene 11): die offene Verbindung IST das
		// Lebenszeichen -- kein eigener Heartbeat-Endpunkt, keine An-/Abmeldung,
		// die im Zelt ohnehin niemand durchführt. Die Angaben sind reine
		// Client-Selbstauskunft (es gibt kein Login); fehlen sie, taucht das
		// Gerät als "unbekannt" auf statt gar nicht.
		const kennung = z.object({ deviceId: z.string().min(1).max(64).optional(), name: z.string().max(80).optional(), role: z.string().optional() }).safeParse(request.query);
		const geraeteId = kennung.success ? kennung.data.deviceId : undefined;
		if (geraeteId) {
			deviceRegistry.verbinde(reply, {
				id: geraeteId,
				name: kennung.success ? (kennung.data.name?.trim() || null) : null,
				rolle: parseRolle(kennung.success ? kennung.data.role : undefined),
				// Der User-Agent kommt ohnehin mit -- keine zusätzliche Abfrage.
				plattform: beschreibePlattform(request.headers['user-agent'])
			});
			eventBus.publish({ type: 'devices' });
		}

		// Hält Proxys/Load-Balancer davon ab, eine scheinbar inaktive Verbindung
		// zu kappen, und dient dem Client als Lebenszeichen in stillen Phasen.
		const heartbeat = setInterval(() => reply.raw.write(': ping\n\n'), 20000);

		request.raw.on('close', () => {
			clearInterval(heartbeat);
			eventBus.unsubscribe(reply);
			if (geraeteId) {
				deviceRegistry.trenne(reply);
				eventBus.publish({ type: 'devices' });
			}
		});
	});

	/**
	 * Geräte-Übersicht (Ebene 11): wer ist gerade verbunden, in welcher Rolle,
	 * und wer war zuletzt da. Ersetzt das alte OrderSprinter-Zusatztool
	 * "Spider" -- die Antwort steckt ohnehin schon in den offenen
	 * SSE-Verbindungen, sie war nur nirgends sichtbar.
	 */
	app.get('/devices', async (_request, reply) => {
		return reply.send({ devices: deviceRegistry.liste() });
	});
}
