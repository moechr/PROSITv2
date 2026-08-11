import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import StationSummary from './StationSummary.svelte';
import type { StationLine } from '../orderstate/api';

/**
 * Deckt einen hands-on gemeldeten Punkt ab (2026-08-11): "die
 * direktverkaufsposten scheinen rechts nicht aufzutauchen".
 *
 * Sie tauchten auf -- sie waren nur nicht als solche erkennbar. "Insgesamt
 * herzustellen" gruppiert nach PRODUKT, ein Direktverkauf und eine
 * Tischbestellung desselben Getränks landen also in derselben Zeile (real:
 * 153× Bier = 131 Tischbestellungen + 22 Direktverkäufe, nachgezählt in der
 * Datenbank). Der einzige Hinweis hing an der NÄCHSTEN Einheit und erschien
 * deshalb gar nicht, sobald die zufällig von einem Tisch kam.
 *
 * Das ist keine Kosmetik: beim Direktverkauf steht der Gast vor der Ausgabe
 * und wartet, während eine Tischbestellung ausgetragen wird.
 */

const STATION = 'station-1';

function line(overrides: { id: string; direkt: boolean; ordered: number; name?: string }): StationLine {
	return {
		line: {
			lineId: overrides.id,
			productId: 'bier',
			name: overrides.name ?? 'Bier 0,5l',
			qty: 1,
			price: 4,
			stationId: STATION,
			status: 'offen',
			orderedAt: overrides.ordered,
			releasedAt: overrides.ordered,
			isDirektverkauf: overrides.direkt
		},
		order: {
			id: `order-${overrides.id}`,
			tableId: `table-${overrides.id}`,
			tableLabel: overrides.direkt ? 'DV-9097' : 'Tisch 10',
			waiterName: 'Manuel',
			createdAt: overrides.ordered
		}
	};
}

function renderSummary(lines: StationLine[]) {
	return render(StationSummary, {
		props: {
			open: lines,
			now: Date.now(),
			interactive: true,
			onSetStatus: () => {},
			// `true` = "Server hat bestätigt" -- die Signatur erwartet ein Promise.
			onPrint: async () => true
		}
	});
}

describe('StationSummary: Direktverkauf in einer gemischten Produktgruppe', () => {
	it('nennt die Zahl der Direktverkäufe, auch wenn die nächste Einheit von einem Tisch kommt', async () => {
		// Die älteste (= nächste) Einheit ist bewusst eine Tischbestellung --
		// genau der Fall, in dem der alte Hinweis stumm blieb.
		const lines = [
			line({ id: 'tisch-alt', direkt: false, ordered: 1000 }),
			line({ id: 'tisch-2', direkt: false, ordered: 2000 }),
			line({ id: 'dv-1', direkt: true, ordered: 3000 }),
			line({ id: 'dv-2', direkt: true, ordered: 4000 })
		];
		renderSummary(lines);

		expect(await screen.findByText('4×')).toBeTruthy();
		// 2 von 4 sind Direktverkauf -- die Zahl muss dastehen, nicht nur ein Symbol.
		expect(await screen.findByText(/2× Direktverkauf/)).toBeTruthy();
	});

	it('zeigt den Hinweis nicht, wenn gar kein Direktverkauf dabei ist', async () => {
		renderSummary([
			line({ id: 'tisch-1', direkt: false, ordered: 1000 }),
			line({ id: 'tisch-2', direkt: false, ordered: 2000 })
		]);

		expect(await screen.findByText('2×')).toBeTruthy();
		expect(screen.queryByText(/Direktverkauf/)).toBeNull();
	});
});
