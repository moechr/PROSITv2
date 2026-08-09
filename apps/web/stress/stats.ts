/**
 * Live-Zustand aller gerade laufenden Actor-Fenster, für die Steuerseite
 * (control.html, per /api/status abgefragt). Nur der JEWEILS LETZTE Fehler/
 * das letzte Ausfallereignis pro Fenster -- für eine echte Nachbetrachtung
 * über den ganzen Lauf hinweg schreibt setActorState()/recordChaosEvent()
 * zusätzlich in logger.ts (persistentes JSONL-Protokoll, siehe dort).
 *
 * Latenzen (Responsiveness, hands-on gemeldet 2026-08-09) laufen als
 * exponentiell geglätteter gleitender Mittelwert -- dasselbe Prinzip wie
 * `products.avg_prep_seconds` (apps/server/src/menu/avgPrepTime.ts), hier
 * nur clientseitig fürs Stresstest-Dashboard statt serverseitig persistiert.
 */
import { logEvent } from './logger.js';

export type ActorRole = 'waiter' | 'station';
export type ActorState = 'startet' | 'denkt nach' | 'bestellt' | 'kassiert' | 'räumt Station ab' | 'wartet' | 'Fehler' | 'stoppt';

export interface ActorStat {
	id: number;
	role: ActorRole;
	name: string;
	state: ActorState;
	ordersSent: number;
	ordersFailed: number;
	paysSent: number;
	paysFailed: number;
	finishes: number;
	/** Letzte Kassier-Antwortzeit (Klick "Als bezahlt markieren" bis Dialog schließt), geglätteter Mittelwert -- Responsiveness-Signal. */
	lastPayLatencyMs?: number;
	avgPayLatencyMs?: number;
	/** Letzte "Bon abschließen"-Antwortzeit an einer Ausgabestelle, geglätteter Mittelwert. */
	lastFinishLatencyMs?: number;
	avgFinishLatencyMs?: number;
	/** Zuletzt ausgelöstes Ausfallszenario, nur zur Anzeige (siehe chaos.ts). */
	lastChaosEvent?: string;
	lastError?: string;
	since: number;
}

const EMA_ALPHA = 0.3;

const actors = new Map<number, ActorStat>();

export function registerActor(stat: ActorStat) {
	actors.set(stat.id, stat);
}

export function unregisterActor(id: number) {
	actors.delete(id);
}

export function setActorState(id: number, state: ActorState, error?: string) {
	const a = actors.get(id);
	if (!a) return;
	a.state = state;
	a.since = Date.now();
	if (error !== undefined) {
		a.lastError = error;
		logEvent({ actorId: id, role: a.role, type: 'actor_error', message: error });
	}
}

export function recordChaosEvent(id: number, label: string) {
	const a = actors.get(id);
	if (!a) return;
	a.lastChaosEvent = label;
	logEvent({ actorId: id, role: a.role, type: 'chaos', event: label });
}

export function bumpOrders(id: number, ok: boolean) {
	const a = actors.get(id);
	if (!a) return;
	if (ok) a.ordersSent++;
	else a.ordersFailed++;
}

export function bumpPays(id: number, ok: boolean, latencyMs?: number) {
	const a = actors.get(id);
	if (!a) return;
	if (ok) {
		a.paysSent++;
		if (latencyMs !== undefined) {
			a.lastPayLatencyMs = latencyMs;
			a.avgPayLatencyMs = a.avgPayLatencyMs === undefined ? latencyMs : EMA_ALPHA * latencyMs + (1 - EMA_ALPHA) * a.avgPayLatencyMs;
		}
	} else {
		a.paysFailed++;
	}
}

export function bumpFinishes(id: number, latencyMs?: number) {
	const a = actors.get(id);
	if (!a) return;
	a.finishes++;
	if (latencyMs !== undefined) {
		a.lastFinishLatencyMs = latencyMs;
		a.avgFinishLatencyMs = a.avgFinishLatencyMs === undefined ? latencyMs : EMA_ALPHA * latencyMs + (1 - EMA_ALPHA) * a.avgFinishLatencyMs;
	}
}

export function listActors(): ActorStat[] {
	return [...actors.values()].sort((a, b) => a.id - b.id);
}

export function totals() {
	const all = listActors();
	const payLatencies = all.map((a) => a.avgPayLatencyMs).filter((n): n is number => n !== undefined);
	const finishLatencies = all.map((a) => a.avgFinishLatencyMs).filter((n): n is number => n !== undefined);
	const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, n) => s + n, 0) / xs.length) : null);
	return {
		activeWindows: all.length,
		waiters: all.filter((a) => a.role === 'waiter').length,
		stations: all.filter((a) => a.role === 'station').length,
		ordersSent: all.reduce((s, a) => s + a.ordersSent, 0),
		ordersFailed: all.reduce((s, a) => s + a.ordersFailed, 0),
		paysSent: all.reduce((s, a) => s + a.paysSent, 0),
		paysFailed: all.reduce((s, a) => s + a.paysFailed, 0),
		finishes: all.reduce((s, a) => s + a.finishes, 0),
		avgPayLatencyMs: avg(payLatencies),
		avgFinishLatencyMs: avg(finishLatencies)
	};
}
