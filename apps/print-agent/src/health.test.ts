import { beforeEach, describe, expect, it } from 'vitest';
import { DOWN_AFTER_FAILURES, UNSTABLE_WINDOW_MS, healthSnapshot, recordFailure, recordSuccess, resetHealth } from './health.js';

/**
 * Deckt die Verbindungsüberwachung ab (hands-on gefragt, 2026-08-10: "Macht
 * der agent auch auf sich aufmerksam, wenn die verbindung zum server
 * instabil wird?").
 */
describe('healthSnapshot', () => {
	beforeEach(() => resetHealth());

	it('startet als in Ordnung', () => {
		expect(healthSnapshot().state).toBe('ok');
	});

	it('meldet einen einzelnen Aussetzer als wackelig, nicht als Ausfall', () => {
		// Genau der Fall, um den es geht: es geht noch, aber mit Aussetzern --
		// im Festzelt der Normalfall am Rand der WLAN-Reichweite.
		recordFailure('ECONNRESET');
		recordSuccess();
		const h = healthSnapshot();
		expect(h.state).toBe('unstable');
		expect(h.consecutiveFailures).toBe(0);
		expect(h.recentFailures).toBe(1);
	});

	it('meldet erst nach mehreren Fehlversuchen in Folge einen Ausfall', () => {
		for (let i = 1; i < DOWN_AFTER_FAILURES; i++) {
			recordFailure('weg');
			expect(healthSnapshot().state).not.toBe('down');
		}
		recordFailure('weg');
		expect(healthSnapshot().state).toBe('down');
	});

	it('behält den letzten Fehlertext für die Anzeige', () => {
		recordFailure('fetch failed');
		expect(healthSnapshot().lastError).toBe('fetch failed');
		expect(healthSnapshot().lastErrorAt).not.toBeNull();
	});

	it('gilt nach einem geglückten Abruf nicht mehr als ausgefallen', () => {
		for (let i = 0; i < DOWN_AFTER_FAILURES; i++) recordFailure('weg');
		expect(healthSnapshot().state).toBe('down');

		recordSuccess();
		// Nicht sofort wieder "ok": die Aussetzer wirken nach, sonst sähe eine
		// im Minutentakt abreißende Verbindung dauerhaft gesund aus.
		expect(healthSnapshot().state).toBe('unstable');
		expect(healthSnapshot().lastOkAt).not.toBeNull();
	});

	it('ist nach Ablauf des Nachwirk-Fensters wieder in Ordnung', () => {
		recordFailure('kurzer Aussetzer');
		recordSuccess();
		expect(healthSnapshot().state).toBe('unstable');
		// Weit genug in der Zukunft nachgefragt -- ohne echte Wartezeit im Test.
		expect(healthSnapshot(Date.now() + UNSTABLE_WINDOW_MS + 1_000).state).toBe('ok');
	});
});

describe('simulierter Abriss', () => {
	it('verhält sich wie ein echter Netzfehler und lässt sich zurücknehmen', async () => {
		const { assertNotSimulatedOffline, isSimulatedOffline, setSimulatedOffline } = await import('./simulate.js');

		expect(isSimulatedOffline()).toBe(false);
		expect(() => assertNotSimulatedOffline()).not.toThrow();

		setSimulatedOffline(true);
		// Muss werfen wie ein Netzfehler -- nur so laufen Alarm und
		// Wiederholung durch dieselben Pfade wie im Ernstfall.
		expect(() => assertNotSimulatedOffline()).toThrow(/simuliert/i);

		setSimulatedOffline(false);
		expect(() => assertNotSimulatedOffline()).not.toThrow();
	});
});
