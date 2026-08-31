import { browser } from '$app/environment';
import { outbox } from './outbox/outbox.svelte';
import { subscribeToEvents } from './sse';

/**
 * Zwei-Stufen-Verbindungsstatus für die Bedienung (Ebene 1 im Architektur-
 * Dokument): sofort ein dezentes Signal bei Verbindungsverlust, nach einer
 * längeren Frist eine deutliche Warnung. Tischübergreifend gedacht — läuft
 * im (bedienung)-Layout, nicht in einer einzelnen Tischansicht.
 *
 * Ursprünglich nur `navigator.onLine` + eine hängende Outbox-Bestellung als
 * Signale — beide erwiesen sich in der Praxis als unzuverlässig: `onLine`
 * erkennt zuverlässig "Netzwerk-Interface weg", aber nicht "WLAN da, Server
 * nicht erreichbar" (auf iOS Safari faktisch nie verlässlich, dort blieb die
 * Warnung deshalb ganz aus), und die hängende Bestellung als Signal greift
 * erst, nachdem tatsächlich ein Sendeversuch fehlgeschlagen ist — wer gerade
 * nur den Status ansieht statt zu bestellen, bekam nie eine Warnung, obwohl
 * die Verbindung längst tot war. Der SSE-Kanal (`sse.ts`) ist eine echte,
 * eigene Verbindung zu unserem Server und damit das robustere Signal für
 * "Server tatsächlich erreichbar" — jetzt die primäre Quelle für beide
 * Stufen, `navigator.onLine`/die Outbox bleiben als zusätzliche, nicht mehr
 * alleinige Signale bestehen.
 */
export const STUCK_ORDER_WARNING_MS = 10 * 60 * 1000; // 10 Minuten Standard — noch nicht per UI konfigurierbar

/**
 * Ab wann eine Störung nicht mehr nur als Punkt, sondern zusätzlich als
 * Streifen gezeigt wird (hands-on gewünscht, 2026-08-29/30: gestaffelt --
 * "kurze Aussetzer: nur der Punkt wird orange; hält die Störung länger an
 * oder ist es echtes Offline: zusätzlich der Streifen").
 *
 * Vorher erschien der Streifen sofort bei jedem Aussetzer und beanspruchte
 * dabei Platz -- im Startbildschirm-Modus schob er die Bedienleiste aus dem
 * Bild. Ein kurzer WLAN-Hüpfer ist im Zelt der Normalfall und rechtfertigt
 * das nicht; 15s trennt "hüpft kurz" von "ist wirklich weg".
 */
export const INSTABIL_BANNER_MS = 15 * 1000;

/** Wie die Verbindung gerade dargestellt wird -- eine Quelle für Punkt UND Streifen, damit beide nie auseinanderlaufen. */
export type Verbindungsstufe = 'ok' | 'instabil' | 'gestoert';

class ConnectionStatus {
	online = $state(true);
	sseConnected = $state(true);
	private sseDownSince: number | null = null;

	init() {
		if (!browser) return;
		this.online = navigator.onLine;
		window.addEventListener('online', () => (this.online = true));
		window.addEventListener('offline', () => (this.online = false));

		subscribeToEvents(
			() => {},
			(status) => {
				if (status === 'connected') {
					this.sseConnected = true;
					this.sseDownSince = null;
				} else {
					this.sseConnected = false;
					if (this.sseDownSince === null) this.sseDownSince = Date.now();
				}
			}
		);
	}

	/** Alter der ältesten noch "wartend" hängenden Bestellung, oder null, wenn keine hängt. */
	oldestStuckOrderAgeMs(now = Date.now()): number | null {
		const waiting = outbox.orders.filter((o) => o.state === 'wartend');
		if (waiting.length === 0) return null;
		return now - Math.min(...waiting.map((o) => o.createdAt));
	}

	/** Wie lange die SSE-Verbindung schon ununterbrochen weg ist, oder null, wenn sie steht. */
	sseDownAgeMs(now = Date.now()): number | null {
		return this.sseDownSince === null ? null : now - this.sseDownSince;
	}

	hasSevereWarning(thresholdMs = STUCK_ORDER_WARNING_MS, now = Date.now()): boolean {
		const orderAge = this.oldestStuckOrderAgeMs(now);
		const sseAge = this.sseDownAgeMs(now);
		return (orderAge !== null && orderAge >= thresholdMs) || (sseAge !== null && sseAge >= thresholdMs);
	}

	/** Eine Bestellung hat schon mindestens einen echten Sendeversuch hinter sich, der fehlschlug. */
	private hatFehlversuch(): boolean {
		return outbox.orders.some((o) => o.state === 'wartend' && o.attempts > 0);
	}

	/**
	 * Der eine Zustand, aus dem sich sowohl der Ampelpunkt (ConnectionNotch)
	 * als auch der Streifen (ConnectionBanner) speisen -- vorher rechnete
	 * jede Komponente ihre eigene Variante aus "online/sseConnected/
	 * Fehlversuch" zusammen, mit der Gefahr, dass beide Unterschiedliches
	 * behaupten.
	 *
	 * 'gestoert' meint "eindeutig kaputt" (Netz ganz weg oder seit Minuten
	 * hängend), 'instabil' meint "der Server antwortet gerade nicht, das Netz
	 * selbst ist aber da" -- genau der Fall, der im Zelt ständig kurz auftritt.
	 */
	stufe(now = Date.now()): Verbindungsstufe {
		if (!this.online || this.hasSevereWarning(STUCK_ORDER_WARNING_MS, now)) return 'gestoert';
		if (!this.sseConnected || this.hatFehlversuch()) return 'instabil';
		return 'ok';
	}

	/**
	 * Ob zusätzlich zum Punkt der Streifen gezeigt wird. Echtes Offline und
	 * die alte Schwerwiegend-Regel schlagen sofort durch (beides eindeutig);
	 * eine bloß wacklige Serververbindung erst, wenn sie anhält.
	 */
	bannerFaellig(now = Date.now(), schwelleMs = INSTABIL_BANNER_MS): boolean {
		if (!this.online) return true;
		if (this.hasSevereWarning(STUCK_ORDER_WARNING_MS, now)) return true;
		const sseAge = this.sseDownAgeMs(now);
		return sseAge !== null && sseAge >= schwelleMs;
	}
}

export const connectionStatus = new ConnectionStatus();
