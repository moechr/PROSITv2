import { describe, expect, it } from 'vitest';
import { messmodusAn, pfadmuster } from './messwerte';

describe('pfadmuster', () => {
	it('ersetzt Kennungen und Namen durch Platzhalter', () => {
		const id = '0b6f5c1e-7d2a-4c1b-9e3f-2a4b6c8d0e1f';
		expect(pfadmuster(`http://localhost:3000/tables/${id}/bill`, 'http://localhost:3000')).toBe('/tables/:id/bill');
		expect(pfadmuster('http://localhost:3000/waiters/Hermine/orders', 'http://localhost:3000')).toBe('/waiters/:name/orders');
	});

	it('lässt den API-Präfix hinter Caddy weg', () => {
		expect(pfadmuster('https://fest.example/api/menu?x=1', '/api')).toBe('/menu');
		expect(pfadmuster('/api/stations', '/api')).toBe('/stations');
	});
});

describe('Messmodus', () => {
	it('ist ohne ?messen=1 aus', () => {
		expect(messmodusAn()).toBe(false);
	});
});
