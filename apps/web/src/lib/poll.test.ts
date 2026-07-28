import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startPolling } from './poll';

describe('startPolling', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('ruft sofort auf und danach im Intervall', () => {
		const fn = vi.fn();
		const stop = startPolling(fn, 1000);
		expect(fn).toHaveBeenCalledTimes(1);

		vi.advanceTimersByTime(2500);
		expect(fn).toHaveBeenCalledTimes(3);

		stop();
	});

	it('holt sofort nach, wenn der Tab wieder sichtbar wird — nicht erst beim nächsten Tick', () => {
		const fn = vi.fn();
		const stop = startPolling(fn, 60_000); // langes Intervall, damit der Timer allein nicht zwischenzeitlich feuert
		expect(fn).toHaveBeenCalledTimes(1);

		Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
		document.dispatchEvent(new Event('visibilitychange'));
		expect(fn).toHaveBeenCalledTimes(2);

		stop();
	});

	it('holt sofort nach, wenn die Verbindung zurückkommt (online-Event)', () => {
		const fn = vi.fn();
		const stop = startPolling(fn, 60_000);
		expect(fn).toHaveBeenCalledTimes(1);

		window.dispatchEvent(new Event('online'));
		expect(fn).toHaveBeenCalledTimes(2);

		stop();
	});

	it('räumt Timer und Listener beim Stoppen auf', () => {
		const fn = vi.fn();
		const stop = startPolling(fn, 1000);
		stop();

		vi.advanceTimersByTime(5000);
		window.dispatchEvent(new Event('online'));
		expect(fn).toHaveBeenCalledTimes(1); // nur der initiale Aufruf, sonst nichts mehr
	});
});
