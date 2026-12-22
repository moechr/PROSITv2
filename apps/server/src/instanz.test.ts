import { describe, expect, it } from 'vitest';
import { instanzArt } from './instanz.js';

describe('instanzArt', () => {
	it('ohne Variable ist es der Festbetrieb -- keine Markierung', () => {
		expect(instanzArt({})).toBeNull();
		expect(instanzArt({ PROSIT_INSTANZ: '' })).toBeNull();
		expect(instanzArt({ PROSIT_INSTANZ: 'fest' })).toBeNull();
		expect(instanzArt({ PROSIT_INSTANZ: 'Produktiv' })).toBeNull();
	});

	it('nimmt die bekannten Arten', () => {
		expect(instanzArt({ PROSIT_INSTANZ: 'uebung' })).toBe('uebung');
		expect(instanzArt({ PROSIT_INSTANZ: ' Demo ' })).toBe('demo');
		expect(instanzArt({ PROSIT_INSTANZ: 'entwicklung' })).toBe('entwicklung');
	});

	it('markiert einen unbekannten Wert trotzdem, statt ihn zu übergehen', () => {
		expect(instanzArt({ PROSIT_INSTANZ: 'übung' })).toBe('test');
	});

	it('eine öffentliche Vorführung ist auch ohne Angabe eine Demo', () => {
		expect(instanzArt({ PUBLIC_DEMO: 'true' })).toBe('demo');
		expect(instanzArt({ PUBLIC_DEMO: 'true', PROSIT_INSTANZ: 'uebung' })).toBe('uebung');
	});
});
