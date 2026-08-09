import { describe, expect, it, vi } from 'vitest';
import { createPendingTracker, createSlowFlag } from './pendingActions.svelte';

/**
 * Deckt die Sperre gegen Doppel-Taps (hands-on gemeldet, 2026-08-05) und die
 * "dauert länger als gewöhnlich"-Eskalation (hands-on gemeldet, 2026-08-10:
 * "wann immer auf den server gewartet wird bei langsamen verbindungen") ab.
 */
describe('createPendingTracker', () => {
	/**
	 * `run()` sperrt SOFORT (synchron), startet die Aktion aber erst einen
	 * Microtask später (`Promise.resolve().then(action)`). Genau diese
	 * Asymmetrie lässt die Doppel-Tap-Sperre überhaupt greifen -- deshalb muss
	 * ein Test, der die Aktion selbst beobachtet, einen Tick abwarten.
	 */
	const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

	it('sperrt eine laufende id und gibt sie nach dem Auflösen wieder frei', async () => {
		const pending = createPendingTracker();
		let resolveAction: () => void = () => {};
		const action = () => new Promise<void>((resolve) => (resolveAction = resolve));

		pending.run('a', action);
		expect(pending.has('a')).toBe(true); // synchron gesperrt

		await tick();
		resolveAction();
		await vi.waitFor(() => expect(pending.has('a')).toBe(false));
	});

	it('ignoriert einen zweiten Tap auf dieselbe id, solange die erste Anfrage läuft', async () => {
		const pending = createPendingTracker();
		const action = vi.fn(() => new Promise<void>(() => {}));

		pending.run('a', action);
		pending.run('a', action);

		await tick();
		expect(action).toHaveBeenCalledTimes(1);
	});

	it('sperrt andere ids nicht mit', () => {
		const pending = createPendingTracker();
		pending.run('a', () => new Promise<void>(() => {}));

		expect(pending.has('a')).toBe(true);
		expect(pending.has('b')).toBe(false);
	});

	it('meldet eine laufende Anfrage erst nach der Schwelle als langsam', async () => {
		vi.useFakeTimers();
		try {
			const pending = createPendingTracker();
			pending.run('a', () => new Promise<void>(() => {}));

			expect(pending.isSlow('a')).toBe(false);
			await vi.advanceTimersByTimeAsync(2999);
			expect(pending.isSlow('a')).toBe(false);
			await vi.advanceTimersByTimeAsync(1);
			expect(pending.isSlow('a')).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});

	it('räumt die Langsam-Markierung beim Auflösen wieder weg', async () => {
		vi.useFakeTimers();
		try {
			const pending = createPendingTracker();
			let resolveAction: () => void = () => {};
			pending.run('a', () => new Promise<void>((resolve) => (resolveAction = resolve)));

			await vi.advanceTimersByTimeAsync(3000);
			expect(pending.isSlow('a')).toBe(true);

			resolveAction();
			await vi.advanceTimersByTimeAsync(0);
			expect(pending.isSlow('a')).toBe(false);
			expect(pending.has('a')).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});

	it('gibt einen hängenden Button nach dem Sicherheits-Timeout wieder frei', async () => {
		vi.useFakeTimers();
		try {
			const pending = createPendingTracker();
			// Ein Promise, das NIE auflöst -- der real befürchtete Fall eines
			// mitten in der Anfrage abgerissenen Verbindungsaufbaus. Ohne den
			// Sicherheits-Timeout bliebe der Button für immer tot.
			pending.run('a', () => new Promise<void>(() => {}));

			await vi.advanceTimersByTimeAsync(9000);
			expect(pending.has('a')).toBe(false);
			expect(pending.isSlow('a')).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('createSlowFlag', () => {
	it('wird erst nach der Schwelle wahr und durch stop() wieder falsch', async () => {
		vi.useFakeTimers();
		try {
			const slow = createSlowFlag();
			expect(slow.value).toBe(false);

			slow.start();
			await vi.advanceTimersByTimeAsync(2999);
			expect(slow.value).toBe(false);
			await vi.advanceTimersByTimeAsync(1);
			expect(slow.value).toBe(true);

			slow.stop();
			expect(slow.value).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});

	it('ein stop() vor der Schwelle verhindert das Umschalten ganz', async () => {
		vi.useFakeTimers();
		try {
			const slow = createSlowFlag();
			slow.start();
			await vi.advanceTimersByTimeAsync(1000);
			slow.stop();

			await vi.advanceTimersByTimeAsync(5000);
			expect(slow.value).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});
});
