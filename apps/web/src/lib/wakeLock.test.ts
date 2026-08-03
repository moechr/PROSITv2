import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initWakeLock } from './wakeLock';

function mockSentinel() {
	return {
		released: false,
		release: vi.fn(async function (this: { released: boolean }) {
			this.released = true;
		}),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn()
	};
}

describe('initWakeLock', () => {
	let originalWakeLock: unknown;

	beforeEach(() => {
		originalWakeLock = (navigator as unknown as Record<string, unknown>).wakeLock;
	});

	afterEach(() => {
		Object.defineProperty(navigator, 'wakeLock', { value: originalWakeLock, configurable: true });
	});

	it('fordert beim Start einen Wake Lock an, wenn die API verfügbar ist', async () => {
		const request = vi.fn().mockResolvedValue(mockSentinel());
		Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });

		const stop = initWakeLock();
		await Promise.resolve();
		await Promise.resolve();

		expect(request).toHaveBeenCalledWith('screen');
		stop();
	});

	it('tut nichts und wirft nicht, wenn die API fehlt (ältere Browser)', () => {
		Object.defineProperty(navigator, 'wakeLock', { value: undefined, configurable: true });
		const stop = initWakeLock();
		expect(() => stop()).not.toThrow();
	});

	it('ignoriert eine Ablehnung der Anfrage, statt zu werfen (z. B. Akkusparmodus)', async () => {
		const request = vi.fn().mockRejectedValue(new Error('nope'));
		Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });

		let stop: (() => void) | undefined;
		expect(() => (stop = initWakeLock())).not.toThrow();
		await Promise.resolve();
		await Promise.resolve();
		stop?.();
	});

	it('fordert den Wake Lock erneut an, sobald der Tab wieder sichtbar wird', async () => {
		const request = vi.fn().mockResolvedValue(mockSentinel());
		Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });

		const stop = initWakeLock();
		await Promise.resolve();
		await Promise.resolve();
		expect(request).toHaveBeenCalledTimes(1);

		Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
		document.dispatchEvent(new Event('visibilitychange'));
		await Promise.resolve();
		await Promise.resolve();

		expect(request).toHaveBeenCalledTimes(2);
		stop();
	});

	it('gibt den zuletzt gehaltenen Sentinel frei und räumt den Listener beim Stoppen auf', async () => {
		const sentinel = mockSentinel();
		const request = vi.fn().mockResolvedValue(sentinel);
		Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });

		const stop = initWakeLock();
		await Promise.resolve();
		await Promise.resolve();

		stop();
		expect(sentinel.release).toHaveBeenCalled();

		Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
		document.dispatchEvent(new Event('visibilitychange'));
		expect(request).toHaveBeenCalledTimes(1); // kein erneuter Aufruf nach dem Stoppen
	});
});
