import { PermanentSubmitError } from '../api';
import type { OrderLine, SubmitResult } from './types';

/**
 * Nur noch für Tests: simuliert das Verhalten, das die Outbox robust machen
 * soll (Latenz, konfigurierbarer Netzfehler, konfigurierbares "ausverkauft",
 * echte Idempotenz). Die Produktivimplementierung ist `../api.ts`
 * (echte fetch-Calls gegen apps/server) — `Outbox` bekommt die Sende-Funktion
 * injiziert (siehe outbox.svelte.ts), Tests injizieren stattdessen dieses hier.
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
	/** Wahrscheinlichkeit, dass der Request wie ein dauerhaftes 4xx scheitert (0..1). */
	permanentFailRate?: number;
}

export async function submitOrder(
	orderId: string,
	lines: OrderLine[],
	options: MockApiOptions = {}
): Promise<SubmitResult> {
	const { failRate = 0.25, soldOutRate = 0.15, permanentFailRate = 0 } = options;

	await delay(400 + Math.random() * 900);

	// Idempotenz: schon einmal erfolgreich verarbeitet -> gespeichertes Ergebnis
	// zurückgeben, nicht neu buchen.
	const existing = processed.get(orderId);
	if (existing) {
		return existing;
	}

	if (Math.random() < permanentFailRate) {
		throw new PermanentSubmitError('Server hat die Bestellung abgelehnt (simuliert, 404)');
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
	return result;
}
