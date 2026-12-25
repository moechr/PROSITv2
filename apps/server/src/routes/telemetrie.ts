import type { FastifyInstance } from 'fastify';
import { meldungSchema, telemetrieAnnahme } from '../telemetrie/annahme.js';

/** Annahme der Telemetrie aus den Geräten, siehe telemetrie/annahme.ts. */
export function registerTelemetrieRoutes(app: FastifyInstance) {
	app.post('/telemetrie', { bodyLimit: 128 * 1024 }, async (request, reply) => {
		const body = meldungSchema.safeParse(request.body);
		if (!body.success) return reply.code(400).send({ error: 'invalid_request' });
		const antwort = telemetrieAnnahme.annehmen(body.data);
		if (!antwort) return reply.code(429).send({ error: 'too_many_requests' });
		return reply.send(antwort);
	});
}
