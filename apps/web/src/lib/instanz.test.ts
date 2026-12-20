import { beforeEach, describe, expect, it } from 'vitest';
import { instanz, instanzAus } from './instanz.svelte';

describe('instanz', () => {
	beforeEach(() => {
		localStorage.clear();
		instanz.setzen(null);
	});

	it('kennt nur die vier Arten, alles andere ist Festbetrieb', () => {
		expect(instanzAus('uebung')).toBe('uebung');
		expect(instanzAus('demo')).toBe('demo');
		expect(instanzAus(null)).toBeNull();
		expect(instanzAus(undefined)).toBeNull();
		expect(instanzAus('fest')).toBeNull();
	});

	it('merkt sich die Art für einen Start ohne Verbindung', () => {
		instanz.setzen('uebung');
		expect(instanz.art).toBe('uebung');
		expect(localStorage.getItem('prosit-instanz')).toBe('uebung');
	});

	it('räumt die Markierung weg, sobald der Server Festbetrieb meldet', () => {
		instanz.setzen('uebung');
		instanz.setzen(null);
		expect(instanz.art).toBeNull();
		expect(localStorage.getItem('prosit-instanz')).toBeNull();
	});
});
