import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clockSync } from './clockSync.svelte';

function responseWithDate(date: Date | null): Response {
	const headers = new Headers();
	if (date) headers.set('date', date.toUTCString());
	return new Response(null, { headers });
}

describe('clockSync', () => {
	beforeEach(() => {
		clockSync.offsetMs = 0;
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('bleibt bei 0 Versatz, solange keine Antwort ausgewertet wurde', () => {
		expect(clockSync.now()).toBe(Date.now());
	});

	it('übernimmt einen positiven Versatz, wenn die Geräteuhr nachgeht', () => {
		const deviceNow = new Date('2026-08-03T12:00:00Z');
		vi.setSystemTime(deviceNow);
		const serverTime = new Date('2026-08-03T12:00:20Z'); // Server 20s voraus
		clockSync.fromResponse(responseWithDate(serverTime));

		expect(clockSync.now()).toBe(serverTime.getTime());
	});

	it('übernimmt einen negativen Versatz, wenn die Geräteuhr vorgeht', () => {
		const deviceNow = new Date('2026-08-03T12:00:20Z');
		vi.setSystemTime(deviceNow);
		const serverTime = new Date('2026-08-03T12:00:00Z'); // Server 20s zurück
		clockSync.fromResponse(responseWithDate(serverTime));

		expect(clockSync.now()).toBe(serverTime.getTime());
	});

	it('ignoriert eine Antwort ohne Date-Header, statt den Versatz zu verwerfen', () => {
		clockSync.fromResponse(responseWithDate(new Date('2026-08-03T12:00:20Z')));
		const offsetBefore = clockSync.offsetMs;

		clockSync.fromResponse(responseWithDate(null));

		expect(clockSync.offsetMs).toBe(offsetBefore);
	});
});
