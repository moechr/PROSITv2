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
/**
 * Mindestabstand zwischen zwei gleichen `orders`- bzw. `menu`-Ereignissen an
 * die Geräte. Jedes Ereignis lässt ALLE Geräte neu laden; im Lasttest auf
 * echter Hardware (2026-10-29, 40 Bedienungen) kamen rund fünf pro Sekunde,
 * und allein die Tischübersicht wurde 175-mal pro Sekunde abgeholt -- das
 * band einen ganzen Prozessorkern, und die Stationslisten wurden genauso oft
 * neu gerechnet. Das erste Ereignis geht sofort raus, alle weiteren innerhalb
 * des Abstands werden zu einem am Ende zusammengefasst: Kein Gerät wartet
 * länger als diesen Abstand auf eine Änderung, und keine geht verloren.
 *
 * Über PROSIT_EREIGNIS_ABSTAND_MS einstellbar; die Tests setzen 0
 * (vitest.config.ts), weil sie ein Ereignis direkt nach der Aktion erwarten.
 */
const ABSTAND_MS = Number(process.env.PROSIT_EREIGNIS_ABSTAND_MS ?? 500);
const GEDROSSELT = new Set<ServerEvent['type']>(['orders', 'menu']);

class EventBus {
	private clients = new Set<FastifyReply>();
	private zuletztGesendet = new Map<ServerEvent['type'], number>();
	private nachzuegler = new Map<ServerEvent['type'], NodeJS.Timeout>();

	subscribe(reply: FastifyReply) {
		this.clients.add(reply);
	}

	unsubscribe(reply: FastifyReply) {
		this.clients.delete(reply);
	}

	publish(event: ServerEvent) {
		// VOR dem Versand und auch, wenn der Versand gleich gedrosselt wird: Wer
		// jetzt lädt -- etwa die Bedienung direkt nach ihrer eigenen Bestellung
		// --, soll nicht den gemerkten Stand von vorher bekommen
		// (geteilteAntwort.ts). Kommen und Gehen von Geräten ändert an
		// Speisekarte und Tischen nichts.
		if (event.type !== 'devices') verwerfen();
		if (!GEDROSSELT.has(event.type) || ABSTAND_MS <= 0) return this.senden(event);

		if (this.nachzuegler.has(event.type)) return; // ein Sammel-Ereignis ist schon geplant und nimmt diese Änderung mit
		const seit = Date.now() - (this.zuletztGesendet.get(event.type) ?? 0);
		if (seit >= ABSTAND_MS) return this.senden(event);
		this.nachzuegler.set(
			event.type,
			setTimeout(() => {
				this.nachzuegler.delete(event.type);
				this.senden(event);
			}, ABSTAND_MS - seit)
		);
	}

	private senden(event: ServerEvent) {
		this.zuletztGesendet.set(event.type, Date.now());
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
/** Änderungsfenster (Sekunden), nach deren Ablauf ein "orders" fällig ist -- siehe freigabeNachCommit. */
const pendingFreigaben = new WeakMap<object, number[]>();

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
	for (const sekunden of new Set(pendingFreigaben.get(client) ?? [])) freigabeAnkuendigen(sekunden);
	pendingFreigaben.delete(client);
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
	pendingFreigaben.delete(client);
}

/**
 * Ein "orders" für den Moment, in dem ein Änderungsfenster abläuft.
 *
 * Eine Station sieht eine Position erst nach `release_delay_seconds` (Ebene 1),
 * und sie lädt nur bei einem Ereignis oder beim Polling neu. Das Freiwerden
 * selbst ist aber keine Änderung in der Datenbank und meldete sich deshalb
 * nicht: In ruhigen Phasen erschien eine Bestellung an Küche oder Pizza-Ofen
 * erst beim nächsten Polling, bis zu 25 s nach dem Fenster (Lasttest auf
 * echter Hardware, 2026-10-29). Unter Last fiel es nicht auf, weil ohnehin
 * ständig Ereignisse kamen.
 *
 * Erst nach dem Commit eingeplant wie alle Ereignisse. Je Zielsekunde höchstens
 * ein Ereignis, damit eine Welle von Bestellungen nicht genauso viele
 * nachträgliche Ereignisse erzeugt. Nur im Speicher: Startet der Server neu,
 * fängt das Polling der Geräte den Rest auf.
 */
export function freigabeNachCommit(client: object, sekunden: number[]) {
	const liste = pendingFreigaben.get(client);
	if (liste) liste.push(...sekunden);
	else pendingFreigaben.set(client, [...sekunden]);
}

/** Ein kleiner Nachlauf, damit `now()` in der Abfrage der Station sicher hinter der Freigabe liegt. */
const FREIGABE_NACHLAUF_MS = 250;
const geplanteFreigaben = new Set<number>();

function freigabeAnkuendigen(sekunden: number) {
	if (!(sekunden > 0)) return;
	const zielSekunde = Math.ceil((Date.now() + sekunden * 1000) / 1000);
	if (geplanteFreigaben.has(zielSekunde)) return;
	geplanteFreigaben.add(zielSekunde);
	setTimeout(() => {
		geplanteFreigaben.delete(zielSekunde);
		eventBus.publish({ type: 'orders' });
	}, zielSekunde * 1000 - Date.now() + FREIGABE_NACHLAUF_MS).unref();
}
