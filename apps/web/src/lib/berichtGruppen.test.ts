import { expect, it } from 'vitest';
import { gruppiere } from './berichtGruppen';

const zeilen = [
	{ n: 'Fremd', categoryName: 'Ohne Kategorie', stationName: null },
	{ n: 'Bier', categoryName: 'Getränke', stationName: 'Theke' },
	{ n: 'Wurst', categoryName: 'Speisen', stationName: 'Grill' },
	{ n: 'Wasser', categoryName: 'Getränke', stationName: 'Theke' }
];
const kurz = (g: ReturnType<typeof gruppiere<(typeof zeilen)[number]>>) => g.map((x) => [x.name, x.zeilen.map((z) => z.n)]);

it('nach Kategorie in Speisekarten-Folge, Rest am Ende, Zeilenfolge bleibt', () => {
	expect(kurz(gruppiere(zeilen, 'kategorie', ['Speisen', 'Getränke'], 'ohne'))).toEqual([
		['Speisen', ['Wurst']],
		['Getränke', ['Bier', 'Wasser']],
		['Ohne Kategorie', ['Fremd']]
	]);
});

it('nach Ausgabestelle, ohne Zuordnung eigene Gruppe', () => {
	expect(kurz(gruppiere(zeilen, 'station', ['Theke', 'Grill'], 'ohne'))).toEqual([
		['Theke', ['Bier', 'Wasser']],
		['Grill', ['Wurst']],
		['ohne', ['Fremd']]
	]);
});
