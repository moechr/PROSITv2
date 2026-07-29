import type { FastifyInstance } from 'fastify';
import { eventBus } from '../events/bus.js';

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

		// Hält Proxys/Load-Balancer davon ab, eine scheinbar inaktive Verbindung
		// zu kappen, und dient dem Client als Lebenszeichen in stillen Phasen.
		const heartbeat = setInterval(() => reply.raw.write(': ping\n\n'), 20000);

		request.raw.on('close', () => {
			clearInterval(heartbeat);
			eventBus.unsubscribe(reply);
		});
	});
}
