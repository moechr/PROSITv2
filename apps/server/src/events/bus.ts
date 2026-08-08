import type { FastifyReply } from 'fastify';

export type ServerEvent = { type: 'orders' } | { type: 'menu' } | { type: 'broadcast' };

/**
 * In-Prozess-Pub/Sub für SSE (Ebene 4). Bewusst grobkörnig: ein Event sagt
 * nur "Bestellungen haben sich geändert" oder "Speisekarte/Bestand hat sich
 * geändert", nie was genau — jeder Client ruft daraufhin seinen ohnehin
 * vorhandenen, korrekt gescopten GET-Endpunkt erneut auf (dieselbe Logik wie
 * beim dokumentierten Reconnect-Fallback, hier nur bei jedem Event statt nur
 * beim Wiederverbinden). Bei den hier üblichen Lastgrößen (~20-30
 * Bestellungen/Min, ~20 Geräte) ist ein gelegentlicher unnötiger Refetch
 * spürbar billiger und weniger fehleranfällig als eine fein-granulare
 * Tisch-/Stations-Auflösung an jeder Aufrufstelle.
 *
 * Nur für den aktiven Einzelserver gedacht (Ebene 10, Redundanz, ist noch
 * nicht gebaut) — bei einem Failover verbinden sich Clients einfach neu und
 * bekommen wie bei jedem Reconnect sofort den aktuellen Stand.
 */
class EventBus {
	private clients = new Set<FastifyReply>();

	subscribe(reply: FastifyReply) {
		this.clients.add(reply);
	}

	unsubscribe(reply: FastifyReply) {
		this.clients.delete(reply);
	}

	publish(event: ServerEvent) {
		const payload = `data: ${JSON.stringify(event)}\n\n`;
		for (const reply of this.clients) {
			reply.raw.write(payload);
		}
	}
}

export const eventBus = new EventBus();
