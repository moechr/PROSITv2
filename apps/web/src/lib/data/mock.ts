export interface Room {
	id: string;
	label: string;
	tables: { id: string; label: string }[];
}

export interface Station {
	id: string;
	label: string;
}

export interface Product {
	id: string;
	category: string;
	name: string;
	price: number;
	available: boolean;
	/** Ausgabestelle, die dieses Produkt herstellt (Ebene 7). */
	stationId: string;
}

export const rooms: Room[] = [
	{
		id: 'vereinsheim',
		label: 'Vereinsheim',
		tables: [
			{ id: '1', label: 'Stammtisch' },
			{ id: '2', label: 'Tisch 2' },
			{ id: '3', label: 'Tisch 3' },
			{ id: '4', label: 'Tisch 4' }
		]
	},
	{
		id: 'sporthalle',
		label: 'Sporthalle',
		tables: [
			{ id: '20', label: 'Tisch 20' },
			{ id: '21', label: 'Tisch 21' }
		]
	}
];

export const stations: Station[] = [
	{ id: 'ausschank', label: 'Ausschank' },
	{ id: 'kueche', label: 'Küche' },
	{ id: 'pizza', label: 'Pizza-Ofen' }
];

export const categories = ['Getränke', 'Essen', 'Pizzen'];

export const products: Product[] = [
	{ id: 'p-bier', category: 'Getränke', name: 'Bier', price: 3.8, available: true, stationId: 'ausschank' },
	{ id: 'p-radler', category: 'Getränke', name: 'Radler', price: 3.8, available: true, stationId: 'ausschank' },
	{ id: 'p-weizen', category: 'Getränke', name: 'Weizen', price: 3.8, available: true, stationId: 'ausschank' },
	{ id: 'p-spezi', category: 'Getränke', name: 'Spezi', price: 3.0, available: true, stationId: 'ausschank' },
	{ id: 'p-wasser', category: 'Getränke', name: 'Wasser', price: 2.5, available: true, stationId: 'ausschank' },
	{ id: 'p-pommes', category: 'Essen', name: 'Portion Pommes', price: 3.0, available: true, stationId: 'kueche' },
	{
		id: 'p-currywurst-pommes',
		category: 'Essen',
		name: 'Currywurst mit Pommes',
		price: 6.5,
		available: true,
		stationId: 'kueche'
	},
	{
		id: 'p-schnitzel-pommes',
		category: 'Essen',
		name: 'Schnitzel mit Pommes',
		price: 8.5,
		available: false,
		stationId: 'kueche'
	},
	{
		id: 'p-pizza-salami',
		category: 'Pizzen',
		name: 'Pizza Salami',
		price: 7.5,
		available: true,
		stationId: 'pizza'
	},
	{
		id: 'p-pizza-schinken',
		category: 'Pizzen',
		name: 'Pizza Schinken',
		price: 7.5,
		available: true,
		stationId: 'pizza'
	}
];

export const staff = [
	{ id: 'u-1', name: 'Manuel' },
	{ id: 'u-2', name: 'Christian' },
	{ id: 'u-3', name: 'Andrea' }
];

export function stationLabel(stationId: string): string {
	return stations.find((s) => s.id === stationId)?.label ?? stationId;
}

export function productById(productId: string): Product | undefined {
	return products.find((p) => p.id === productId);
}
