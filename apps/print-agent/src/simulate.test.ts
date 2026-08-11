import { afterEach, describe, expect, it } from 'vitest';
import { assertNotSimulatedOffline, isSimulatedOffline, setSimulatedOffline, simulationSignal } from './simulate.js';

/**
 * Deckt einen hands-on gemeldeten Punkt ab (2026-08-12): "wenn ich die agent
 * simulation auf abriss stelle werden die positionen dennoch sofort als
 * verarbeitet/gedruckt gezeigt".
 *
 * Der Schalter wurde nur VOR jedem Abruf geprüft -- der Agent hängt zwischen
 * zwei Abrufen aber in einem Long-Poll von bis zu 25 Sekunden. Jede Position,
 * die in dieses Fenster fiel, wurde trotz "Abriss" noch ausgeliefert und
 * gedruckt. Ein simulierter Abriss soll sich wie ein gezogenes Netzkabel
 * verhalten, und das wartet nicht 25 Sekunden ab.
 */
describe('Simulierter Verbindungsabriss', () => {
	afterEach(() => setSimulatedOffline(false));

	it('bricht eine laufende Anfrage sofort ab, statt sie auslaufen zu lassen', () => {
		const signal = simulationSignal();
		expect(signal.aborted).toBe(false);

		setSimulatedOffline(true);
		expect(signal.aborted, 'der offene Long-Poll läuft weiter').toBe(true);
	});

	it('gibt nach dem Ausschalten wieder ein frisches, nicht abgebrochenes Signal', () => {
		// Sonst bliebe der Agent nach dem Zurückschalten dauerhaft "abgebrochen"
		// und käme nie wieder an Aufträge.
		setSimulatedOffline(true);
		setSimulatedOffline(false);
		expect(simulationSignal().aborted).toBe(false);
	});

	it('lehnt neue Abrufe ab, solange der Abriss läuft', () => {
		setSimulatedOffline(true);
		expect(isSimulatedOffline()).toBe(true);
		expect(() => assertNotSimulatedOffline()).toThrow(/simuliert/);
	});

	it('lässt Abrufe wieder zu, sobald er beendet ist', () => {
		setSimulatedOffline(true);
		setSimulatedOffline(false);
		expect(() => assertNotSimulatedOffline()).not.toThrow();
	});
});
