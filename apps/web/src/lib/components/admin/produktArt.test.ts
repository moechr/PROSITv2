import { describe, expect, it } from 'vitest';
import type { AdminProduct } from '$lib/admin/api';
import { artVon, stationsVorschlag, stecktIn, sucheZutaten } from './produktArt';

function p(id: string, name: string, extra: Partial<AdminProduct> = {}): AdminProduct {
	return {
		id,
		name,
		categoryId: null,
		price: 1,
		stock: null,
		isPseudo: false,
		isMixable: false,
		stationId: null,
		ingredientIds: [],
		...extra
	} as AdminProduct;
}

describe('artVon', () => {
	it('unterscheidet die vier Arten', () => {
		expect(artVon(p('a', 'Bier'))).toBe('produkt');
		expect(artVon(p('b', 'Currywurst', { ingredientIds: ['x'] }))).toBe('kombigericht');
		expect(artVon(p('c', 'Longdrink', { isMixable: true, ingredientIds: ['x'] }))).toBe('zusammenstellbar');
		expect(artVon(p('d', 'Pommes', { isPseudo: true }))).toBe('komponente');
	});
});

describe('stecktIn', () => {
	it('findet die Artikel, die eine Zutat enthalten', () => {
		const wurst = p('w', 'Bratwurst', { isPseudo: true });
		const liste = [wurst, p('c', 'Currywurst', { ingredientIds: ['w', 'x'] }), p('b', 'Bier')];
		expect(stecktIn('w', liste).map((x) => x.name)).toEqual(['Currywurst']);
		expect(stecktIn('b', liste)).toEqual([]);
	});
});

describe('sucheZutaten', () => {
	const liste = [
		p('1', 'Würstchen', { isPseudo: true }),
		p('2', 'Cola (Mixer)', { isPseudo: true }),
		p('3', 'Bier 0,5l'),
		p('4', 'Wodka 4 cl', { isPseudo: true })
	];

	it('stellt Zutaten vor Artikel und sortiert nach Namen', () => {
		const r = sucheZutaten(liste, '', { ausser: null, gewaehlt: [] });
		expect(r.zutaten.map((x) => x.name)).toEqual(['Cola (Mixer)', 'Wodka 4 cl', 'Würstchen']);
		expect(r.artikel.map((x) => x.name)).toEqual(['Bier 0,5l']);
	});

	it('lässt den Artikel selbst und schon Gewähltes weg', () => {
		const r = sucheZutaten(liste, '', { ausser: '3', gewaehlt: ['2'] });
		expect(r.zutaten.map((x) => x.id)).toEqual(['4', '1']);
		expect(r.artikel).toEqual([]);
	});

	it('findet über Wortanfänge, Umlaute verzeihend', () => {
		expect(sucheZutaten(liste, 'wu', { ausser: null, gewaehlt: [] }).zutaten.map((x) => x.name)).toEqual(['Würstchen']);
		expect(sucheZutaten(liste, 'mix', { ausser: null, gewaehlt: [] }).zutaten.map((x) => x.name)).toEqual(['Cola (Mixer)']);
		expect(sucheZutaten(liste, 'ola', { ausser: null, gewaehlt: [] }).zutaten).toEqual([]);
	});
});

describe('stationsVorschlag', () => {
	const andere = [
		p('a', 'Pils', { categoryId: 'bier', stationId: 'theke' }),
		p('b', 'Weizen', { categoryId: 'bier', stationId: 'theke' }),
		p('c', 'Radler', { categoryId: 'bier', stationId: 'bar' })
	];

	it('schlägt die Ausgabestelle der Mehrheit in der Kategorie vor', () => {
		const neu = p('n', 'Dunkles', { categoryId: 'bier' });
		expect(stationsVorschlag(neu, [...andere, neu])).toBe('theke');
	});

	it('schlägt nichts vor ohne Kategorie, bei Gleichstand oder wenn schon gesetzt', () => {
		expect(stationsVorschlag(p('n', 'Sekt'), andere)).toBeNull();
		expect(stationsVorschlag(p('n', 'X', { categoryId: 'bier', stationId: 'bar' }), andere)).toBeNull();
		const gleich = [p('a', 'A', { categoryId: 'k', stationId: 's1' }), p('b', 'B', { categoryId: 'k', stationId: 's2' })];
		expect(stationsVorschlag(p('n', 'N', { categoryId: 'k' }), gleich)).toBeNull();
	});
});
