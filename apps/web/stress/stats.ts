/**
 * Live-Zustand aller gerade laufenden Actor-Fenster, für die Steuerseite
 * (control.html, per /api/status abgefragt). Bewusst kein Verlauf/Log über
 * die Prozesslaufzeit hinaus -- der Stresstest ist ein Wegwerf-Werkzeug für
 * eine einzelne Sitzung, kein Monitoring-System.
 */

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
	finishes: number;
	lastError?: string;
	since: number;
}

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
	if (error !== undefined) a.lastError = error;
}

export function bumpOrders(id: number, ok: boolean) {
	const a = actors.get(id);
	if (!a) return;
	if (ok) a.ordersSent++;
	else a.ordersFailed++;
}

export function bumpPays(id: number) {
	const a = actors.get(id);
	if (a) a.paysSent++;
}

export function bumpFinishes(id: number) {
	const a = actors.get(id);
	if (a) a.finishes++;
}

export function listActors(): ActorStat[] {
	return [...actors.values()].sort((a, b) => a.id - b.id);
}

export function totals() {
	const all = listActors();
	return {
		activeWindows: all.length,
		waiters: all.filter((a) => a.role === 'waiter').length,
		stations: all.filter((a) => a.role === 'station').length,
		ordersSent: all.reduce((s, a) => s + a.ordersSent, 0),
		ordersFailed: all.reduce((s, a) => s + a.ordersFailed, 0),
		paysSent: all.reduce((s, a) => s + a.paysSent, 0),
		finishes: all.reduce((s, a) => s + a.finishes, 0)
	};
}
