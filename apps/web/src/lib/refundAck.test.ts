import { beforeEach, describe, expect, it } from 'vitest';
import { erledigteRueckerstattungen, markiereRueckerstattungErledigt } from './refundAck';

describe('Merkzettel für offene Rückerstattungen', () => {
	beforeEach(() => localStorage.clear());

	it('ist anfangs leer', () => {
		expect(erledigteRueckerstattungen().size).toBe(0);
	});

	it('merkt sich eine abgehakte Rückgabe über einen Neustart hinweg', () => {
		markiereRueckerstattungErledigt('linie-1');
		expect(erledigteRueckerstattungen().has('linie-1')).toBe(true);
		expect(erledigteRueckerstattungen().has('linie-2')).toBe(false);
	});

	it('überlebt einen kaputten Eintrag, statt die Liste zu verlieren', () => {
		localStorage.setItem('prosit-refunds-done', 'kein json');
		expect(erledigteRueckerstattungen().size).toBe(0);
		markiereRueckerstattungErledigt('linie-1');
		expect(erledigteRueckerstattungen().has('linie-1')).toBe(true);
	});

	it('wächst über ein Fest hinweg nicht unbegrenzt', () => {
		for (let i = 0; i < 250; i++) markiereRueckerstattungErledigt(`linie-${i}`);
		const gespeichert = JSON.parse(localStorage.getItem('prosit-refunds-done')!) as string[];
		expect(gespeichert.length).toBe(200);
		// Die jüngsten bleiben -- alte Rückgaben fragt niemand mehr nach.
		expect(gespeichert.at(-1)).toBe('linie-249');
	});
});
