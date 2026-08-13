import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import SoldOutAlert from './SoldOutAlert.svelte';
import { outbox } from '../outbox/outbox.svelte';
import type { OutboxOrder } from '../outbox/types';

function rejectedOrder(overrides: Partial<OutboxOrder> = {}): OutboxOrder {
	return {
		id: crypto.randomUUID(),
		tableId: 't1',
		tableLabel: 'Tisch 1',
		lines: [{ lineId: 'l1', productId: 'p1', name: 'Currywurst', price: 6.5, qty: 2, result: 'ausverkauft' }],
		state: 'abgelehnt',
		createdAt: Date.now(),
		attempts: 1,
		...overrides
	};
}

describe('SoldOutAlert', () => {
	afterEach(() => {
		outbox.orders = [];
	});

	it('zeigt eine abgelehnte Bestellung mit Tisch und ausverkaufter Position', () => {
		outbox.orders = [rejectedOrder()];
		render(SoldOutAlert);

		expect(screen.getByText('Tisch 1')).toBeTruthy();
		expect(screen.getByText('2× Currywurst')).toBeTruthy();
	});

	it('zeigt bei teilweiser Ablehnung nur die ausverkaufte Position, nicht die gebuchte', () => {
		outbox.orders = [
			rejectedOrder({
				lines: [
					{ lineId: 'l1', productId: 'p1', name: 'Currywurst', price: 6.5, qty: 1, result: 'ausverkauft' },
					{ lineId: 'l2', productId: 'p2', name: 'Bier 0,5l', price: 4, qty: 1, result: 'gebucht' }
				]
			})
		];
		render(SoldOutAlert);

		expect(screen.getByText('1× Currywurst')).toBeTruthy();
		expect(screen.queryByText(/Bier/)).toBeNull();
	});

	it('"Später entscheiden" schliesst nur das Popup -- die Bestellung bleibt als offene Aufgabe stehen', async () => {
		const order = rejectedOrder();
		outbox.orders = [order];
		render(SoldOutAlert);

		await fireEvent.click(screen.getByRole('button', { name: 'Später entscheiden' }));

		expect(screen.queryByText('Leider ausverkauft')).toBeNull();
		expect(outbox.orders).toHaveLength(1);
	});

	it('"Ersatzlos, erledigt" entfernt die Bestellung ganz aus der Outbox', async () => {
		outbox.orders = [rejectedOrder()];
		render(SoldOutAlert);

		await fireEvent.click(screen.getByRole('button', { name: 'Ersatzlos, erledigt' }));

		await new Promise((r) => setTimeout(r, 0));
		expect(outbox.orders).toHaveLength(0);
	});

	it('zeigt kein Popup, wenn keine Bestellung abgelehnt ist', () => {
		outbox.orders = [rejectedOrder({ state: 'bestaetigt', lines: [{ lineId: 'l1', productId: 'p1', name: 'Bier', price: 4, qty: 1, result: 'gebucht' }] })];
		render(SoldOutAlert);

		expect(screen.queryByText('Leider ausverkauft')).toBeNull();
	});
	it('bietet je ausverkaufter Position einen Ersatz an, statt nur "weg damit"', async () => {
		// Der eigentliche Punkt (hands-on gemeldet, 2026-08-13): "Entfernen" und
		// "OK" räumten nur die Meldung weg -- der Gast bekam trotzdem nichts.
		outbox.orders = [
			rejectedOrder({
				lines: [
					{ lineId: 'l1', productId: 'p1', name: 'Weizen 0,5l', price: 4.2, qty: 1, result: 'ausverkauft' },
					{ lineId: 'l2', productId: 'p2', name: 'Pizza', price: 9, qty: 1, result: 'ausverkauft' }
				]
			})
		];
		render(SoldOutAlert);

		// Einer je Position -- bei mehreren muss klar sein, wofür man wählt.
		expect(screen.getAllByRole('button', { name: 'Ersatz wählen' })).toHaveLength(2);
	});

	it('bietet keinen Ersatz für Positionen an, die gebucht werden konnten', async () => {
		outbox.orders = [
			rejectedOrder({
				lines: [
					{ lineId: 'l1', productId: 'p1', name: 'Weizen 0,5l', price: 4.2, qty: 1, result: 'ausverkauft' },
					{ lineId: 'l2', productId: 'p2', name: 'Cola', price: 3, qty: 1, result: 'gebucht' }
				]
			})
		];
		render(SoldOutAlert);

		expect(screen.getAllByRole('button', { name: 'Ersatz wählen' })).toHaveLength(1);
	});
});
