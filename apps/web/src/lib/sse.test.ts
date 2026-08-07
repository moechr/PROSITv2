import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subscribeToEvents } from './sse';

// readyState-Werte wie die echte EventSource-API, damit die neue
// "nur bei tatsächlich geschlossener Verbindung erzwingen"-Logik in
// onVisible() (sse.ts) echt geprüft wird, statt nur zufällig durchzulaufen.
class FakeEventSource {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSED = 2;

	url: string;
	closed = false;
	readyState = FakeEventSource.CONNECTING;
	onopen: (() => void) | null = null;
	onmessage: ((msg: { data: string }) => void) | null = null;
	onerror: (() => void) | null = null;

	constructor(url: string) {
		this.url = url;
		instances.push(this);
	}

	/** Simuliert, dass der onopen-Handler die Verbindung als offen markiert -- echtes EventSource-Verhalten, hier für die Tests nachgebildet. */
	triggerOpen() {
		this.readyState = FakeEventSource.OPEN;
		this.onopen?.();
	}

	close() {
		this.readyState = FakeEventSource.CLOSED;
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

	it('reconnects when the tab becomes visible again and the connection had actually dropped', () => {
		const onEvent = vi.fn();
		const stop = subscribeToEvents(onEvent);

		instances[0].onerror?.(); // schließt die Verbindung wirklich (readyState -> CLOSED)

		Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
		document.dispatchEvent(new Event('visibilitychange'));

		expect(instances[0].closed).toBe(true);
		expect(instances).toHaveLength(2);

		stop();
	});

	/**
	 * Real gemeldete Ursache für unnötige Reconnect-Churn (hands-on gemeldet
	 * als "träge Demo", per Caddy-Log am 2026-08-07 zurückverfolgt): bloßer
	 * Tab-/Fenster-Wechsel riss eine völlig gesunde Verbindung neu auf --
	 * inklusive vollem TCP+TLS-Handshake UND onopen-Refetch von Menü/
	 * Bestellungen. onVisible() darf nur erzwingen, wenn die Verbindung
	 * tatsächlich nicht mehr offen ist.
	 */
	it('does NOT reconnect on a mere visibility change while the connection is still healthy', () => {
		const onEvent = vi.fn();
		const stop = subscribeToEvents(onEvent);

		instances[0].triggerOpen(); // Verbindung steht, readyState = OPEN

		Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
		document.dispatchEvent(new Event('visibilitychange'));

		expect(instances[0].closed).toBe(false);
		expect(instances).toHaveLength(1);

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
