import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyReply } from 'fastify';
import { commitAndPublish, discardPendingEvents, eventBus, freigabeNachCommit, publishAfterCommit } from './bus.js';

/** Hört mit wie ein Gerät am Live-Kanal. */
function geraet() {
	const gehoert: string[] = [];
	const reply = { raw: { write: (s: string) => gehoert.push(JSON.parse(s.slice('data: '.length)).type) } } as unknown as FastifyReply;
	eventBus.subscribe(reply);
	return { gehoert, weg: () => eventBus.unsubscribe(reply) };
}

const verbindung = () => ({ query: async () => undefined });

afterEach(() => {
	vi.useRealTimers();
});

describe('Freigabe nach dem Änderungsfenster', () => {
	it('meldet "orders" noch einmal, wenn das Fenster abläuft', async () => {
		vi.useFakeTimers();
		const g = geraet();
		const client = verbindung();
		publishAfterCommit(client, { type: 'orders' });
		freigabeNachCommit(client, [30]);
		await commitAndPublish(client);
		expect(g.gehoert).toEqual(['orders']);
		await vi.advanceTimersByTimeAsync(29_000);
		expect(g.gehoert).toEqual(['orders']);
		await vi.advanceTimersByTimeAsync(2_500);
		expect(g.gehoert).toEqual(['orders', 'orders']);
		g.weg();
	});

	it('fasst Freigaben in derselben Sekunde zu einem Ereignis zusammen', async () => {
		vi.useFakeTimers();
		const g = geraet();
		for (let i = 0; i < 20; i++) {
			const client = verbindung();
			freigabeNachCommit(client, [30, 30]);
			await commitAndPublish(client);
		}
		await vi.advanceTimersByTimeAsync(32_000);
		expect(g.gehoert).toEqual(['orders']);
		g.weg();
	});

	it('meldet nach einem Rollback auch später nichts', async () => {
		vi.useFakeTimers();
		const g = geraet();
		const client = verbindung();
		freigabeNachCommit(client, [5]);
		discardPendingEvents(client);
		await commitAndPublish(client);
		await vi.advanceTimersByTimeAsync(10_000);
		expect(g.gehoert).toEqual([]);
		g.weg();
	});
});
