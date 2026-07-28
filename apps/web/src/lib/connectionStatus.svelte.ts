import { browser } from '$app/environment';
import { outbox } from './outbox/outbox.svelte';

/**
 * Zwei-Stufen-Verbindungsstatus für die Bedienung (Ebene 1 im Architektur-
 * Dokument): sofort ein dezentes Signal bei Verbindungsverlust, nach einer
 * längeren Frist eine deutliche Warnung, wenn eine Bestellung immer noch
 * nicht rausgegangen ist. Tischübergreifend gedacht — läuft im
 * (bedienung)-Layout, nicht in einer einzelnen Tischansicht.
 *
 * `navigator.onLine` erkennt zuverlässig "WLAN weg" (der hier beschriebene
 * Fall), aber nicht zuverlässig "WLAN da, Server tot" — dafür ist die
 * zweite Stufe (hängende Outbox-Bestellung) der eigentlich verlässlichere
 * Indikator, weil sie auf echten fehlgeschlagenen Requests beruht, nicht
 * nur auf dem Netzwerk-Interface-Status.
 */
export const STUCK_ORDER_WARNING_MS = 10 * 60 * 1000; // 10 Minuten Standard — noch nicht per UI konfigurierbar

class ConnectionStatus {
	online = $state(true);

	init() {
		if (!browser) return;
		this.online = navigator.onLine;
		window.addEventListener('online', () => (this.online = true));
		window.addEventListener('offline', () => (this.online = false));
	}

	/** Alter der ältesten noch "wartend" hängenden Bestellung, oder null, wenn keine hängt. */
	oldestStuckOrderAgeMs(now = Date.now()): number | null {
		const waiting = outbox.orders.filter((o) => o.state === 'wartend');
		if (waiting.length === 0) return null;
		return now - Math.min(...waiting.map((o) => o.createdAt));
	}

	hasSevereWarning(thresholdMs = STUCK_ORDER_WARNING_MS, now = Date.now()): boolean {
		const age = this.oldestStuckOrderAgeMs(now);
		return age !== null && age >= thresholdMs;
	}
}

export const connectionStatus = new ConnectionStatus();
