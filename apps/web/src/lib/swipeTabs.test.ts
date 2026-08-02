import { describe, expect, it } from 'vitest';
import { swipeTargetId } from './swipeTabs';

const tabs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

describe('swipeTargetId', () => {
	it('wechselt bei einem deutlichen Wisch nach links zum nächsten Reiter', () => {
		expect(swipeTargetId(tabs, 'a', -80, 0)).toBe('b');
	});

	it('wechselt bei einem deutlichen Wisch nach rechts zum vorherigen Reiter', () => {
		expect(swipeTargetId(tabs, 'b', 80, 0)).toBe('a');
	});

	it('ignoriert zu kurze Wischbewegungen (z. B. ein Tap)', () => {
		expect(swipeTargetId(tabs, 'a', -10, 0)).toBeNull();
	});

	it('ignoriert überwiegend vertikale Bewegungen (Scrollen)', () => {
		expect(swipeTargetId(tabs, 'a', -70, 100)).toBeNull();
	});

	it('bleibt am letzten Reiter stehen, statt umzulaufen', () => {
		expect(swipeTargetId(tabs, 'c', -80, 0)).toBeNull();
	});

	it('bleibt am ersten Reiter stehen, statt umzulaufen', () => {
		expect(swipeTargetId(tabs, 'a', 80, 0)).toBeNull();
	});

	it('tut nichts, wenn die aktive ID nicht (mehr) in der Liste ist', () => {
		expect(swipeTargetId(tabs, 'unknown', -80, 0)).toBeNull();
	});
});
