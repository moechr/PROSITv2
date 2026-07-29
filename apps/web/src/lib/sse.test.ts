import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subscribeToEvents } from './sse';

class FakeEventSource {
	url: string;
	closed = false;
	onopen: (() => void) | null = null;
	onmessage: ((msg: { data: string }) => void) | null = null;
	onerror: (() => void) | null = null;

	constructor(url: string) {
		this.url = url;
		instances.push(this);
	}

	close() {
		this.closed = true;
	}
}

let instances: FakeEventSource[] = [];

describe('subscribeToEvents', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		instances = [];
		vi.stubGlobal('EventSource', FakeEventSource);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('connects immediately and refetches both scopes once open', () => {
		const onEvent = vi.fn();
		const stop = subscribeToEvents(onEvent);

		expect(instances).toHaveLength(1);
		instances[0].onopen?.();

		expect(onEvent).toHaveBeenCalledWith({ type: 'orders' });
		expect(onEvent).toHaveBeenCalledWith({ type: 'menu' });

		stop();
	});

	it('forwards parsed server events from onmessage', () => {
		const onEvent = vi.fn();
		const stop = subscribeToEvents(onEvent);

		instances[0].onmessage?.({ data: '{"type":"menu"}' });

		expect(onEvent).toHaveBeenCalledWith({ type: 'menu' });
		stop();
	});

	it('reconnects with backoff after an error', () => {
		const onEvent = vi.fn();
		const stop = subscribeToEvents(onEvent);

		instances[0].onerror?.();
		expect(instances[0].closed).toBe(true);
		expect(instances).toHaveLength(1); // noch kein sofortiger Reconnect

		vi.advanceTimersByTime(1500);
		expect(instances).toHaveLength(2);

		stop();
	});

	it('reconnects immediately on the online event, without waiting for backoff', () => {
		const onEvent = vi.fn();
		const stop = subscribeToEvents(onEvent);

		window.dispatchEvent(new Event('online'));

		expect(instances[0].closed).toBe(true);
		expect(instances).toHaveLength(2);

		stop();
	});

	it('reconnects immediately when the tab becomes visible again', () => {
		const onEvent = vi.fn();
		const stop = subscribeToEvents(onEvent);

		Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
		document.dispatchEvent(new Event('visibilitychange'));

		expect(instances[0].closed).toBe(true);
		expect(instances).toHaveLength(2);

		stop();
	});

	it('stops reconnecting and removes listeners once stopped', () => {
		const onEvent = vi.fn();
		const stop = subscribeToEvents(onEvent);
		stop();

		instances[0].onerror?.();
		vi.advanceTimersByTime(30000);
		window.dispatchEvent(new Event('online'));

		expect(instances).toHaveLength(1);
	});
});
