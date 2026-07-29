import { describe, expect, it, vi } from 'vitest';
import { eventBus } from './bus.js';

function fakeReply() {
	return { raw: { write: vi.fn() } } as unknown as Parameters<typeof eventBus.subscribe>[0];
}

describe('eventBus', () => {
	it('writes an SSE data frame to every subscriber', () => {
		const a = fakeReply();
		const b = fakeReply();
		eventBus.subscribe(a);
		eventBus.subscribe(b);

		eventBus.publish({ type: 'orders' });

		expect(a.raw.write).toHaveBeenCalledWith('data: {"type":"orders"}\n\n');
		expect(b.raw.write).toHaveBeenCalledWith('data: {"type":"orders"}\n\n');

		eventBus.unsubscribe(a);
		eventBus.unsubscribe(b);
	});

	it('stops writing to a client after unsubscribe', () => {
		const a = fakeReply();
		eventBus.subscribe(a);
		eventBus.unsubscribe(a);

		eventBus.publish({ type: 'menu' });

		expect(a.raw.write).not.toHaveBeenCalled();
	});

	it('publishing with no subscribers is a harmless no-op', () => {
		expect(() => eventBus.publish({ type: 'orders' })).not.toThrow();
	});
});
