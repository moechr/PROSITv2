import { t } from '$lib/i18n/index.svelte';
import { fetchWithTimeout } from './fetchWithTimeout';
import type { OrderLine, SubmitResult } from './outbox/types';

/**
 * Basis-URL des Servers. Auf dem Handy im Festzelt-WLAN läuft das später über
 * dieselbe Domain wie das Frontend (Ebene 9 in docs/architecture.md); im
 * lokalen Dev-Setup zeigt es standardmäßig auf den Fastify-Dev-Server.
 *
 * Ohne gesetzte `VITE_API_BASE_URL` (der Normalfall in `.env`, siehe dortiger
 * Kommentar) NICHT hart "localhost" annehmen, sondern denselben Host wie die
 * Seite selbst gerade geladen wurde -- sonst laufen von einem Handy im WLAN
 * (Seite lädt korrekt über die LAN-IP des Rechners, z. B. 192.168.x.x:5183,
 * der Dev-Server läuft ja mit `--host`) alle API-/SSE-Aufrufe ins Leere:
 * "localhost" bedeutet für das Handy sich selbst, nicht den PC mit dem
 * Server (hands-on gemeldet, 2026-08-06: "Verbindung instabil" vom Handy
 * aus, obwohl die Seite selbst erreichbar war -- der Server läuft zwar
 * bereits mit `host: '0.0.0.0'`, erreichbar war er trotzdem nicht, weil gar
 * nicht erst dorthin gefragt wurde). Auf dem PC selbst (`localhost:5183`)
 * bleibt das Verhalten unverändert, `window.location.hostname` ist dort
 * ebenfalls `localhost`.
 */
function resolveApiBase(): string {
	const configured = import.meta.env.VITE_API_BASE_URL;
	if (configured) return configured;
	if (typeof window !== 'undefined') return `http://${window.location.hostname}:3000`;
	return 'http://localhost:3000';
}

export const apiBase: string = resolveApiBase();

export interface SubmitContext {
	tableId: string;
	tableLabel: string;
	waiterName: string | null;
}

export type SubmitOrderFn = (
	orderId: string,
	lines: OrderLine[],
	options?: { context?: SubmitContext }
) => Promise<SubmitResult>;

/**
 * Ein 4xx auf denselben Request erneut zu schicken ändert nichts -- der
 * Server hat mit denselben Daten schon einmal entschieden (unbekannter
 * Tisch, ungültige Daten). Die Outbox (siehe dortiger catch-Block) erkennt
 * daran, dass Wiederholen sinnlos ist, und wartet stattdessen auf eine
 * Entscheidung der Bedienung, statt endlos denselben Fehler zu wiederholen
 * (hands-on gemeldet, 2026-08-19: ein Tisch existierte nach einem
 * Datenreset nicht mehr, die Outbox versuchte es trotzdem 174-mal). Ein
 * 5xx/Netzfehler/Timeout bleibt ein normaler `Error` -- da IST ein erneuter
 * Versuch sinnvoll.
 */
export class PermanentSubmitError extends Error {}

/**
 * Der Server hat die Anmeldung abgelehnt (401) -- etwas anderes als ein
 * dauerhaft ungültiger Request.
 *
 * Bewusst eine EIGENE Klasse und nicht `PermanentSubmitError`: Beide werden
 * nicht automatisch wiederholt, aber aus verschiedenen Gründen und mit
 * verschiedenen Auswegen. Ein `fehlgeschlagen` (z. B. unbekannter Tisch)
 * braucht ein bewusstes "erneut versuchen"; eine abgelaufene Anmeldung
 * braucht eine Neuanmeldung -- und danach soll die Bestellung von selbst
 * rausgehen, ohne dass jemand sie einzeln antippt.
 */
export class AuthRequiredError extends Error {}

/**
 * Ebene 2: id/lines[].lineId sind bereits die vom Client erzeugten
 * Idempotenz-Keys, gehen 1:1 als Primary Keys in die Bestellung ein
 * (siehe apps/server/src/orders/bookOrder.ts) — hier nur noch weiterreichen,
 * nicht neu erzeugen. Ein Wiederholungsversuch mit derselben ID bucht daher
 * serverseitig nicht doppelt, sondern liefert nur das gespeicherte Ergebnis
 * von damals zurück.
 *
 * `fetchWithTimeout` statt eines nackten `fetch()` (hands-on gemeldet,
 * 2026-08-19: eine Bestellung hing auf einem alten Handy mit wackligem WLAN
 * über 20 Minuten als "wird gesendet" fest, obwohl sie am Server längst
 * gebucht war). Grund: Die Outbox (outbox.svelte.ts) plant einen erneuten
 * Versuch NUR im catch-Block von `trySend()` -- ein `fetch()` ohne Timeout,
 * dessen TCP-Verbindung auf einer instabilen Verbindung lautlos hängen
 * bleibt (kein Fehler, keine Antwort), löst diesen catch-Block nie aus. Das
 * "bewusst unbegrenzte Retry-Verhalten" der Outbox (Ebene 1) meint eine
 * unbegrenzte ANZAHL an Versuchen, nicht eine unbegrenzte Dauer je Versuch --
 * ohne Timeout bricht genau diese Annahme: ein einziger hängender Versuch
 * verhindert für immer, dass es überhaupt zu einem nächsten kommt. Länger als
 * der 8s-Standard (der für einfache Lese-Anfragen gedacht ist, siehe dortiger
 * Kommentar), damit eine Bestellung mit vielen Positionen auf langsamer
 * Verbindung nicht unnötig vorzeitig abbricht.
 */
export const submitOrder: SubmitOrderFn = async (orderId, lines, options = {}) => {
	const context = options.context;
	const res = await fetchWithTimeout(
		`${apiBase}/orders`,
		{
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				id: orderId,
				tableId: context?.tableId,
				waiterName: context?.waiterName ?? null,
				lines: lines.map((line) => ({
					id: line.lineId,
					productId: line.productId,
					name: line.name,
					price: line.price,
					qty: line.qty,
					note: line.note ?? null,
					// Gewählte Zutaten (Migration 0037). Der Server rechnet daraus
					// den Bestandsabzug -- ohne dieses Feld bliebe eine
					// Cocktail-Bestellung ohne Zutaten und der Ausschank ratlos.
					components:
						line.components?.map((c) => ({ ingredientId: c.ingredientId, qty: c.qty })) ?? null
				}))
			})
		},
		20000
	);

	if (!res.ok) {
		// VOR der 4xx-Prüfung: Ein 401 ist kein dauerhaft kaputter Request,
		// sondern eine fehlende/abgelaufene Anmeldung -- ohne diese Zeile
		// landete er als `fehlgeschlagen` und die Bestellung müsste nach dem
		// Neuanmelden von Hand einzeln erneut angestoßen werden.
		if (res.status === 401) {
			throw new AuthRequiredError(t('fehler.anmeldungAbgelaufen'));
		}
		const message = t('fehler.bestellungAbgelehnt', { status: res.status });
		if (res.status >= 400 && res.status < 500) throw new PermanentSubmitError(message);
		throw new Error(message);
	}

	const data = (await res.json()) as { orderId: string; lines: { lineId: string; result: 'gebucht' | 'ausverkauft' }[] };
	return { orderId: data.orderId, lineResults: data.lines };
};
