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
}

export const connectionStatus = new ConnectionStatus();
