import { describe, expect, it } from 'vitest';
import { bisErreichbar } from './bisErreichbar';

const sofort = async () => {};

describe('bisErreichbar', () => {
	it('liefert die Antwort, sobald der Server erreichbar ist -- auch nach mehreren Fehlversuchen', async () => {
		let n = 0;
		const wert = await bisErreichbar(
			async () => (++n < 4 ? { erreichbar: false, wert: null } : { erreichbar: true, wert: 'Zuordnung' }),
			{ warte: sofort }
		);
		expect(wert).toBe('Zuordnung');
		expect(n).toBe(4);
	});

	it('wiederholt NICHT, wenn der Server klar antwortet (z. B. keine Zuordnung)', async () => {
		let n = 0;
		const wert = await bisErreichbar(async () => (++n, { erreichbar: true, wert: null }), { warte: sofort });
		expect(wert).toBeNull();
		expect(n).toBe(1);
	});

	it('der Abstand wächst bis zum Höchstwert und das Aufgeben kommt nach der Höchstdauer', async () => {
		const abstaende: number[] = [];
		await bisErreichbar(async () => ({ erreichbar: false, wert: null }), {
			ersterAbstandMs: 2000,
			groessterAbstandMs: 15000,
			maxDauerMs: 60_000,
			warte: async (ms) => void abstaende.push(ms)
		});
		expect(abstaende.slice(0, 5)).toEqual([2000, 4000, 8000, 15000, 15000]);
		expect(abstaende.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(60_000);
		expect(abstaende.length).toBeLessThan(12);
	});

	it('bricht ab, sobald es nicht mehr gebraucht wird (Seite verlassen, inzwischen angemeldet)', async () => {
		let n = 0;
		let weg = false;
		const wert = await bisErreichbar(async () => (++n, { erreichbar: false, wert: 'x' }), {
			warte: async () => {
				weg = true;
			},
			abbrechen: () => weg
		});
		expect(wert).toBeNull();
		expect(n).toBe(1);
	});
});
