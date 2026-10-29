import { afterEach, describe, expect, it, vi } from 'vitest';
import { geteilt, verwerfen, zuruecksetzen } from './geteilteAntwort.js';

afterEach(() => {
	zuruecksetzen();
	vi.useRealTimers();
});

/** Eine Berechnung, die erst fertig wird, wenn der Test es sagt. */
function aufAbruf<T>(wert: T) {
	let fertig!: () => void;
	const zugesagt = new Promise<void>((r) => (fertig = r));
	const berechnen = vi.fn(async () => {
		await zugesagt;
		return wert;
	});
	return { berechnen, fertig };
}

describe('geteilt', () => {
	it('rechnet für gleichzeitige Abrufe nur einmal', async () => {
		const { berechnen, fertig } = aufAbruf('karte');
		const abrufe = Array.from({ length: 30 }, () => geteilt('menu', 5000, berechnen));
		fertig();
		expect(await Promise.all(abrufe)).toEqual(Array(30).fill('karte'));
		expect(berechnen).toHaveBeenCalledTimes(1);
	});

	it('gibt das Ergebnis bis zum nächsten Ereignis weiter, danach rechnet es neu', async () => {
		const berechnen = vi.fn(async () => berechnen.mock.calls.length);
		expect(await geteilt('menu', 5000, berechnen)).toBe(1);
		expect(await geteilt('menu', 5000, berechnen)).toBe(1);
		verwerfen();
		expect(await geteilt('menu', 5000, berechnen)).toBe(2);
	});

	it('merkt sich keine Berechnung, die vor dem Ereignis begann', async () => {
		const alt = aufAbruf('vor dem Commit');
		const abruf = geteilt('menu', 5000, alt.berechnen);
		verwerfen();
		alt.fertig();
		// Wer schon wartete, bekommt sein Ergebnis ...
		expect(await abruf).toBe('vor dem Commit');
		// ... wer danach fragt, nicht.
		expect(await geteilt('menu', 5000, async () => 'nach dem Commit')).toBe('nach dem Commit');
	});

	it('rechnet nach einem Ereignis nicht neben der alten Berechnung, sondern danach einmal für alle', async () => {
		const alt = aufAbruf('alt');
		void geteilt('menu', 5000, alt.berechnen);
		verwerfen();
		const neu = vi.fn(async () => 'neu');
		const abrufe = Array.from({ length: 30 }, () => geteilt('menu', 5000, neu));
		await Promise.resolve();
		expect(neu).not.toHaveBeenCalled(); // die alte läuft noch
		alt.fertig();
		expect(await Promise.all(abrufe)).toEqual(Array(30).fill('neu'));
		expect(neu).toHaveBeenCalledTimes(1);
	});

	it('hält unter Dauerfeuer höchstens eine Berechnung gleichzeitig am Laufen', async () => {
		let gleichzeitig = 0;
		let hoechstens = 0;
		const berechnen = async () => {
			gleichzeitig++;
			hoechstens = Math.max(hoechstens, gleichzeitig);
			await new Promise((r) => setTimeout(r, 5));
			gleichzeitig--;
			return 'x';
		};
		const abrufe: Promise<string>[] = [];
		for (let i = 0; i < 50; i++) {
			verwerfen(); // ein Ereignis vor jedem Abruf
			abrufe.push(geteilt('tables-overview', 5000, berechnen));
			await new Promise((r) => setTimeout(r, 1));
		}
		await Promise.all(abrufe);
		expect(hoechstens).toBe(1);
	});

	it('rechnet nach Ablauf der Frist neu, auch ohne Ereignis', async () => {
		vi.useFakeTimers();
		const berechnen = vi.fn(async () => berechnen.mock.calls.length);
		expect(await geteilt('menu', 1000, berechnen)).toBe(1);
		vi.advanceTimersByTime(999);
		expect(await geteilt('menu', 1000, berechnen)).toBe(1);
		vi.advanceTimersByTime(2);
		expect(await geteilt('menu', 1000, berechnen)).toBe(2);
	});

	it('merkt sich keine Fehler', async () => {
		await expect(geteilt('menu', 5000, async () => Promise.reject(new Error('DB weg')))).rejects.toThrow('DB weg');
		expect(await geteilt('menu', 5000, async () => 'wieder da')).toBe('wieder da');
	});

	it('hält verschiedene Schlüssel auseinander', async () => {
		expect(await geteilt('open-lines:a', 5000, async () => 'a')).toBe('a');
		expect(await geteilt('open-lines:b', 5000, async () => 'b')).toBe('b');
	});
});
