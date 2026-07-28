import { mockServer } from '$lib/orderstate/mockServer.svelte';
import type { OrderLine, SubmitResult } from './types';

/**
 * Steht später 1:1 für echte fetch()-Calls gegen apps/server. Simuliert hier bewusst
 * das Verhalten, das die Outbox robust machen soll: Latenz, gelegentlicher
 * Verbindungsabbruch, gelegentliches "ausverkauft" — und echte Idempotenz (ein
 * bereits verarbeiteter Idempotenz-Key liefert beim erneuten Versuch dasselbe
 * gespeicherte Ergebnis, statt die Buchung ein zweites Mal auszuführen).
 *
 * Angenommene Positionen wandern zusätzlich in `mockServer`, den Platzhalter für
 * den serverseitigen Bestellstatus — von dort lesen Stations- und Tischansicht.
 */

const processed = new Map<string, SubmitResult>();

function delay(ms: number) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface MockApiOptions {
	/** Wahrscheinlichkeit, dass der Request wie ein Netzfehler scheitert (0..1). */
	failRate?: number;
	/** Wahrscheinlichkeit pro Zeile, dass sie als "ausverkauft" abgelehnt wird (0..1). */
	soldOutRate?: number;
	/** Ohne Kontext (z. B. in Tests) wird nichts in den Mock-Server gebucht. */
	context?: { tableId: string; tableLabel: string; waiterName: string | null };
}

export async function submitOrder(
	orderId: string,
	lines: OrderLine[],
	options: MockApiOptions = {}
): Promise<SubmitResult> {
	const { failRate = 0.25, soldOutRate = 0.15, context } = options;

	await delay(400 + Math.random() * 900);

	// Idempotenz: schon einmal erfolgreich verarbeitet -> gespeichertes Ergebnis
	// zurückgeben, nicht neu buchen.
	const existing = processed.get(orderId);
	if (existing) {
		return existing;
	}

	if (Math.random() < failRate) {
		throw new Error('Server nicht erreichbar (simulierter Netzfehler)');
	}

	const result: SubmitResult = {
		orderId,
		lineResults: lines.map((line) => ({
			lineId: line.lineId,
			result: Math.random() < soldOutRate ? 'ausverkauft' : 'gebucht'
		}))
	};

	processed.set(orderId, result);

	if (context) {
		const accepted = lines.filter(
			(line) => result.lineResults.find((r) => r.lineId === line.lineId)?.result === 'gebucht'
		);
		if (accepted.length > 0) {
			mockServer.acceptOrder({
				id: orderId,
				tableId: context.tableId,
				tableLabel: context.tableLabel,
				waiterName: context.waiterName,
				lines: accepted.map((line) => ({
					lineId: line.lineId,
					productId: line.productId,
					name: line.name,
					qty: line.qty,
					price: line.price,
					note: line.note
				}))
			});
		}
	}

	return result;
}
