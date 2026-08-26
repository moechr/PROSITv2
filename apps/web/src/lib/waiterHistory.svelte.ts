import { browser } from '$app/environment';
import { friendlyError } from './friendlyError';
import { fetchWaiterOrders, POLL_INTERVAL_MS } from './orderstate/api';
import type { LineStatus, ServerOrder } from './orderstate/orderStatus';
import { startPolling } from './poll';
import {
	erledigteRueckerstattungen as geleseneAckListe,
	markiereRueckerstattungErledigt as schreibeAck
} from './refundAck';
import { session } from './session.svelte';
import { subscribeToEvents } from './sse';

/**
 * Serverseitiger Bestellverlauf DIESER Bedienung (Ebene 11) -- geteilter
 * Zustand statt eigenem Fetch/Poll/SSE je Seite (gleiches Muster wie
 * catalog.svelte.ts/outbox.svelte.ts). Grund: sowohl "Meine Bestellungen"
 * selbst als auch die Status-Icons am Bottom-Nav-Button darüber (hands-on
 * gewünscht, 2026-08-26: "beim Meine Bestellungen Button icons ergänzen die
 * dem bediener zeigen sollen, wenn er noch was zu tun hat") brauchen
 * dieselben Daten -- der Button muss VOR dem Öffnen der Seite schon wissen,
 * was dort steht. Ohne diese eine geteilte Quelle liefe doppelt dieselbe
 * 25s-Umfrage + derselbe SSE-'orders'-Nachlade-Trigger, genau die Art
 * Duplikat, die dieses Projekt an anderer Stelle schon mal als echten Bug
 * gefunden hat (siehe sse.ts: "genau EINE EventSource pro Tab").
 */
class WaiterHistory {
	orders = $state<ServerOrder[]>([]);
	error = $state<string | null>(null);

	/**
	 * Welche offenen Rückerstattungen schon erledigt sind (Ebene 11, siehe
	 * refundAck.ts) -- hier zusätzlich als reaktiver Zustand gespiegelt statt
	 * nur lokal in my-orders/+page.svelte wie bisher: der Bottom-Nav-Button
	 * (hands-on gewünscht, 2026-08-26: "wenn eine rückerstattung offen ist,
	 * soll auch gewarnt werden") muss mitbekommen, wenn dort etwas abgehakt
	 * wird, auch ohne dass die Seite neu geladen wird. `refundAck.ts` selbst
	 * bleibt der reine, ungerunte Speicher (localStorage) -- diese Klasse
	 * hier ist nur der EINE geteilte, reaktive Cache-Punkt darauf, analog zu
	 * `orders` oben.
	 */
	erledigteRueckerstattungen = $state<Set<string>>(new Set());

	private initialized = false;

	init() {
		if (!browser) return;
		if (!this.initialized) this.erledigteRueckerstattungen = geleseneAckListe();
		// Läuft bei JEDEM Aufruf, nicht nur beim ersten -- deckt sowohl den
		// Kaltstart als auch einen Personalwechsel ab (Abmelden -> neue Person
		// meldet sich an -> das Bedienung-Root-Layout mountet neu). Ohne diese
		// Zeile bliebe nach einem Wechsel bis zu 25s bzw. bis zum nächsten
		// 'orders'-Event der Verlauf der VORHERIGEN Person sichtbar, weil die
		// Abonnements unten (siehe `initialized`-Sperre) nur einmal je
		// Modul-Lebensdauer eingerichtet werden.
		this.reload();
		if (this.initialized) return;
		this.initialized = true;

		subscribeToEvents((event) => {
			if (event.type === 'orders') this.reload();
		});
		// Fallback wie überall sonst (Ebene 2) -- SSE ist der Haupttreiber,
		// der 25s-Poll fängt Hintergrund-Drosselung/verpasste Events ab.
		startPolling(() => this.reload(), POLL_INTERVAL_MS);
	}

	async reload() {
		const waiter = session.currentUser;
		if (!waiter) {
			this.orders = [];
			return;
		}
		try {
			this.orders = await fetchWaiterOrders(waiter);
			this.error = null;
		} catch (err) {
			this.error = friendlyError(err, 'Verlauf konnte nicht geladen werden');
		}
	}

	/** Wie `refundAck.ts`s Funktion, nur zusätzlich reaktiv -- alle Leser (Bottom-Nav-Badge UND my-orders/+page.svelte) sehen die Änderung sofort. */
	markiereRueckerstattungErledigt(lineId: string) {
		this.erledigteRueckerstattungen = schreibeAck(lineId);
	}
}

export const waiterHistory = new WaiterHistory();

/**
 * Vier Sichten auf denselben Verlauf, an EINER Stelle statt in Layout UND
 * Seite dupliziert. Drei davon (Zubereitung/unbezahlt/frisch storniert)
 * verschwinden von selbst, sobald sich der Zustand ändert -- brauchen keinen
 * eigenen Abhak-Mechanismus. `offeneRueckerstattungen` ist die Ausnahme: eine
 * bezahlte, aber stornierte Position bleibt eine offene Aufgabe, bis jemand
 * das Geld tatsächlich zurückgegeben UND das hier bewusst abgehakt hat
 * (siehe `erledigteRueckerstattungen` oben/`refundAck.ts`) -- ohne diesen
 * Unterschied würde entweder Geld beim Verein hängen bleiben und niemand
 * merkt es (kein Zeitfenster wie bei `frischStorniert`), oder ein längst
 * erledigter Fall bliebe für immer als Warnung stehen.
 */

/** Positionen, die noch nicht abgeschlossen sind (Station noch nicht fertig). Rein informativ, keine Handlung der Bedienung nötig -- deshalb bewusst NICHT als "kritisch" eingefärbt. */
export function offeneZubereitung(orders: ServerOrder[]): number {
	const inArbeit: LineStatus[] = ['offen', 'in_arbeit'];
	return orders.reduce((sum, o) => sum + o.lines.filter((l) => inArbeit.includes(l.status)).length, 0);
}

/**
 * Unbezahlte Position, während Sofortabrechnung eingeschaltet ist (hands-on
 * genannt: "unbezahlte position bei sofortkasse"). Bewusst NUR bei
 * eingeschalteter Sofortabrechnung ausgewertet (Aufrufer prüft
 * `catalog.eventSettings.sofortabrechnungEnabled` selbst) -- ohne
 * Sofortabrechnung ist eine offene, noch unbezahlte Position der ganz
 * normale Zustand über die ganze Schicht hinweg (Tisch zahlt erst am Ende),
 * ein Icon dafür wäre dort reine Dauer-Störung statt eines Hinweises.
 */
export function unbezahlteZeilen(orders: ServerOrder[]): number {
	return orders.reduce(
		(sum, o) =>
			sum + o.lines.filter((l) => l.status !== 'storniert' && (l.paidQty ?? 0) < l.qty).length,
		0
	);
}

/** Wie lange eine Stornierung noch als "frisch" zählt (siehe `stornierteZeilen`). */
const STORNO_FRISCH_MS = 20 * 60 * 1000;

/**
 * Kürzlich storniert (hands-on genannt: "artikel storniert worden") --
 * bewusst mit Zeitfenster über `cancelledAt` statt jede Stornierung in den
 * letzten 50 Bestellungen mitzuzählen: eine Stornierung braucht -- anders
 * als eine offene Rückerstattung -- keine bewusste Handlung der Bedienung,
 * nur kurzzeitige Aufmerksamkeit ("wurde das gerade eben abgeräumt?"). Ohne
 * Zeitfenster bliebe das Icon über die ganze restliche Schicht stehen, auch
 * wenn längst nichts mehr zu tun ist -- reiner Dauerlärm statt eines
 * Hinweises. Braucht deshalb (anders als `offeneRueckgaben` in
 * my-orders/+page.svelte für die BEZAHLTE Rückerstattung) keinen eigenen
 * Abhak-Mechanismus: es verschwindet von selbst.
 */
export function frischStorniert(orders: ServerOrder[]): number {
	const grenze = Date.now() - STORNO_FRISCH_MS;
	return orders.reduce(
		(sum, o) => sum + o.lines.filter((l) => l.status === 'storniert' && (l.cancelledAt ?? 0) >= grenze).length,
		0
	);
}

/**
 * Storniert, aber schon bezahlt -- der Rückgabebetrag ist noch nicht als
 * zurückgegeben abgehakt (hands-on gewünscht, 2026-08-26: "wenn eine
 * rückerstattung offen ist, soll auch gewarnt werden"). Dieselbe Definition
 * wie `offeneRueckgaben` in my-orders/+page.svelte (dort zusätzlich mit
 * Tischname/Betrag für die eigentliche Liste) -- hier nur die Anzahl, fürs
 * Icon am Bottom-Nav-Button.
 */
export function offeneRueckerstattungen(orders: ServerOrder[], erledigt: Set<string>): number {
	return orders.reduce(
		(sum, o) =>
			sum +
			o.lines.filter((l) => l.status === 'storniert' && (l.paidAmount ?? 0) > 0 && !erledigt.has(l.lineId)).length,
		0
	);
}
