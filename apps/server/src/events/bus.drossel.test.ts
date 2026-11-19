import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyReply } from 'fastify';

/**
 * Die Drosselung liest ihren Abstand beim Laden des Moduls; die übrigen Tests
 * schalten sie ab (vitest.config.ts). Hier deshalb mit 500 ms frisch geladen.
 */
async function busMitAbstand() {
	process.env.PROSIT_EREIGNIS_ABSTAND_MS = '500';
	vi.resetModules();
	return import('./bus.js');
}

function geraet(bus: Awaited<ReturnType<typeof busMitAbstand>>['eventBus']) {
	const gehoert: string[] = [];
	bus.subscribe({ raw: { write: (s: string) => gehoert.push(JSON.parse(s.slice('data: '.length)).type) } } as unknown as FastifyReply);
	return gehoert;
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
	process.env.PROSIT_EREIGNIS_ABSTAND_MS = '0';
});

describe('Drosselung der Ereignisse', () => {
	it('schickt das erste sofort und fasst die übrigen im Abstand zu einem zusammen', async () => {
		const { eventBus } = await busMitAbstand();
		const gehoert = geraet(eventBus);
		eventBus.publish({ type: 'orders' });
		expect(gehoert).toEqual(['orders']);
		for (let i = 0; i < 10; i++) {
			await vi.advanceTimersByTimeAsync(40);
			eventBus.publish({ type: 'orders' });
		}
		expect(gehoert).toEqual(['orders']);
		await vi.advanceTimersByTimeAsync(200);
		expect(gehoert).toEqual(['orders', 'orders']);
		await vi.advanceTimersByTimeAsync(2000);
		expect(gehoert).toEqual(['orders', 'orders']);
	});

	it('verwirft gemerkte Antworten sofort, auch wenn der Versand wartet', async () => {
		const { eventBus } = await busMitAbstand();
		const { geteilt } = await import('./geteilteAntwort.js');
		let n = 0;
		const rechnen = async () => ++n;
		eventBus.publish({ type: 'orders' });
		expect(await geteilt('test', 5000, rechnen)).toBe(1);
		eventBus.publish({ type: 'orders' }); // gedrosselt
		expect(await geteilt('test', 5000, rechnen)).toBe(2);
	});

	it('drosselt orders und menu getrennt, broadcast gar nicht', async () => {
		const { eventBus } = await busMitAbstand();
		const gehoert = geraet(eventBus);
		eventBus.publish({ type: 'orders' });
		eventBus.publish({ type: 'menu' });
		eventBus.publish({ type: 'broadcast' });
		eventBus.publish({ type: 'broadcast' });
		expect(gehoert).toEqual(['orders', 'menu', 'broadcast', 'broadcast']);
	});
});
