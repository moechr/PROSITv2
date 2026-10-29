import type { FastifyReply } from 'fastify';
import { verwerfen } from './geteilteAntwort.js';

export type ServerEvent =
	| { type: 'orders' }
	| { type: 'menu' }
	| { type: 'broadcast' }
	/** Ein Gerät ist gekommen oder gegangen -- nur die Geräte-Übersicht hört zu (Ebene 11). */
	| { type: 'devices' };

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
 * Seit dem Lasttest (2026-10-29, 30 Geräte) mit einer Einschränkung: Billig
 * bleibt das nur, weil die meistgeladenen Antworten (Speisekarte,
 * Tischübersicht, Stationsliste) einmal gerechnet und geteilt werden, siehe
 * geteilteAntwort.ts. Ohne das kostete eine Bestellung 60 Datenbankrunden.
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
		// VOR dem Versand: Die Geräte laden auf das Ereignis hin neu und sollen
		// dabei nicht den gemerkten Stand von vorher bekommen (geteilteAntwort.ts).
		// Kommen und Gehen von Geräten ändert an Speisekarte und Tischen nichts.
		if (event.type !== 'devices') verwerfen();
		const payload = `data: ${JSON.stringify(event)}\n\n`;
		for (const reply of this.clients) {
			reply.raw.write(payload);
		}
	}
}

export const eventBus = new EventBus();

/**
 * Ereignisse, die erst NACH dem Commit rausgehen dürfen.
 *
 * Vorher meldeten die Domänenfunktionen (printLine, cancelLine, bookOrder …)
 * ihre Änderung mitten in der offenen Transaktion:
 *
 *     begin
 *     applyPrint()        -- geschrieben, für andere unsichtbar
 *     eventBus.publish()  -- ALLE Clients laden jetzt neu
 *     commit              -- erst hier wird es sichtbar
 *
 * Jeder Client lud damit einen Stand, in dem die gerade ausgelöste Änderung
 * noch gar nicht enthalten sein KANN. Auf einer schnellen Verbindung gewann
 * meist der Commit das Rennen und es fiel nicht auf; per HAR bei gedrosselter
 * 3G-Verbindung eindeutig belegt (2026-08-11): die abgeschlossene Position
 * blieb sekundenlang als offen stehen, und das verspätete Verschwinden ließ
 * die Nachrückpause an scheinbar willkürlichen Stellen Lücken zeigen.
 *
 * Ein `reloadSeq` im Client half dagegen nicht: es entscheidet nach
 * ANKUNFT, nicht danach, ob die Antwort einen veralteten Stand zeigt.
 *
 * Deshalb hier eine Sammelstelle pro Datenbankverbindung: die
 * Domänenfunktionen melden weiterhin an, was sich geändert hat, aber
 * verschickt wird es erst von `commitAndPublish()` -- also garantiert nach
 * dem Commit. `WeakMap`, damit eine zurückgegebene Verbindung nichts
 * festhält.
 */
const pending = new WeakMap<object, ServerEvent[]>();

export function publishAfterCommit(client: object, event: ServerEvent) {
	const list = pending.get(client);
	if (list) list.push(event);
	else pending.set(client, [event]);
}

/**
 * Commit + Veröffentlichung in einem Schritt. Bewusst zusammen, damit nicht
 * an einer der Aufrufstellen das Verschicken vergessen wird -- die
 * Ereignisse wären dann still verloren, und die Oberflächen aktualisierten
 * sich erst beim nächsten Poll.
 */
export async function commitAndPublish(client: { query(sql: string): Promise<unknown> }): Promise<void> {
	await client.query('commit');
	const events = pending.get(client);
	if (!events) return;
	pending.delete(client);
	// Doppelte zusammenfassen: eine Batch-Aktion über N Zeilen meldet N-mal
	// dasselbe "orders", ein einziges Event genügt allen Clients.
	for (const type of new Set(events.map((e) => e.type))) {
		eventBus.publish({ type } as ServerEvent);
	}
}

/** Nach einem Rollback: nichts ist passiert, also darf auch nichts gemeldet werden. */
export function discardPendingEvents(client: object) {
	pending.delete(client);
}
