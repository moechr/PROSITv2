import { describe, expect, it } from 'vitest';
import { ortsDatum, ortsZeit, ortsZeitDateiname } from './zeit.js';

describe('Ortszeit (Europe/Berlin)', () => {
	it('Winter: UTC + 1', () => {
		const d = new Date('2026-12-16T15:52:03Z');
		expect(ortsZeit(d)).toBe('2026-12-16 16:52:03');
		expect(ortsZeitDateiname(d)).toBe('2026-12-16_16-52-03');
		expect(ortsDatum(d)).toBe('2026-12-16');
	});

	it('Sommer: UTC + 2', () => {
		expect(ortsZeit(new Date('2026-07-04T20:15:00Z'))).toBe('2026-07-04 22:15:00');
	});

	it('nach Mitternacht schon der neue Tag, auch wenn UTC noch beim alten ist', () => {
		expect(ortsDatum(new Date('2026-12-19T23:30:00Z'))).toBe('2026-12-20');
	});

	it('Mitternacht als 00, nicht 24', () => {
		expect(ortsZeit(new Date('2026-12-19T23:00:00Z'))).toBe('2026-12-20 00:00:00');
	});
});
