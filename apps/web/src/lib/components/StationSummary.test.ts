import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { catalog } from '../catalog.svelte';
import StationSummary from './StationSummary.svelte';
import type { StationLine } from '../orderstate/api';

// Jeder Test setzt die Einstellung selbst -- sie ist geteilter Zustand.
const EINSTELLUNGEN_VORHER = { ...catalog.eventSettings };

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
			waiterName: 'Christoph',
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
	afterEach(() => {
		catalog.eventSettings = { ...EINSTELLUNGEN_VORHER };
	});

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

	it('nimmt standardmäßig die älteste Einheit, egal woher sie kommt', async () => {
		catalog.eventSettings = { ...catalog.eventSettings, prioritizeDirektverkauf: false };
		renderSummary([
			line({ id: 'tisch-alt', direkt: false, ordered: 1000 }),
			line({ id: 'dv-neu', direkt: true, ordered: 5000 })
		]);
		// "als Nächstes" nennt die Herkunft -- bei einer Tischbestellung steht
		// dort kein Direktverkaufs-Hinweis.
		// Der Treffer ist die Beschriftung -- gemeint ist die ganze Zeile.
		const nextUp = (await screen.findByText('als Nächstes')).closest('.next-up');
		expect(nextUp?.textContent).toContain('Tisch 10');
		expect(nextUp?.textContent).not.toContain('⚡ Direktverkauf');
	});

	it('zieht mit der Einstellung den wartenden Gast vor, obwohl die Tischbestellung älter ist', async () => {
		// Der springende Punkt: der Gast steht vor der Ausgabe, die
		// Tischbestellung wird erst noch von einem Helfer ausgetragen.
		catalog.eventSettings = { ...catalog.eventSettings, prioritizeDirektverkauf: true };
		renderSummary([
			line({ id: 'tisch-alt', direkt: false, ordered: 1000 }),
			line({ id: 'dv-neu', direkt: true, ordered: 5000 })
		]);
		const nextUp = (await screen.findByText('als Nächstes')).closest('.next-up');
		expect(nextUp?.textContent).toContain('⚡ Direktverkauf');
	});

	it('lässt die Wartezeit der Gruppe unverändert, wenn vorgezogen wird', async () => {
		// Die Wartezeit ist "seit wann wartet hier überhaupt jemand" und darf
		// beim Umlegen des Schalters nicht springen.
		const lines = [
			line({ id: 'tisch-alt', direkt: false, ordered: Date.now() - 20 * 60_000 }),
			line({ id: 'dv-neu', direkt: true, ordered: Date.now() - 60_000 })
		];
		catalog.eventSettings = { ...catalog.eventSettings, prioritizeDirektverkauf: false };
		const ohne = render(StationSummary, {
			props: { open: lines, now: Date.now(), interactive: true, onSetStatus: () => {}, onPrint: async () => true }
		});
		const waitOhne = (await screen.findByText(/^seit /)).textContent;
		ohne.unmount();

		catalog.eventSettings = { ...catalog.eventSettings, prioritizeDirektverkauf: true };
		renderSummary(lines);
		expect((await screen.findByText(/^seit /)).textContent).toBe(waitOhne);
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

/**
 * Feedback Weihnachtsfeier 2026-12-19: An der Ausgabestelle (Gesamtansicht)
 * soll "nichts offen" aus der Entfernung erkennbar sein -- ganze Fläche grün,
 * großes "Alles erledigt". Aber nur, wenn der Stand verlässlich ist: ohne
 * Verbindung wäre ein grünes Feld eine falsche Entwarnung.
 */
describe('StationSummary: Alles erledigt (Kiosk-Gesamtansicht)', () => {
	// Die Kiosk-Ansicht passt ihr Raster per ResizeObserver an -- jsdom hat keinen.
	beforeAll(() => {
		globalThis.ResizeObserver ??= class {
			observe() {}
			unobserve() {}
			disconnect() {}
		} as unknown as typeof ResizeObserver;
	});
	afterEach(() => {
		catalog.eventSettings = { ...EINSTELLUNGEN_VORHER };
	});

	function kiosk(lines: StationLine[], standVerlaesslich = true) {
		return render(StationSummary, {
			props: { open: lines, now: Date.now(), interactive: false, standVerlaesslich }
		});
	}

	it('zeigt die grüne Fläche, wenn nichts offen ist', () => {
		const { container } = kiosk([]);
		expect(screen.getByTestId('alles-erledigt')).toBeTruthy();
		expect(screen.getByText('Alles erledigt')).toBeTruthy();
		expect(container.querySelector('.panel.alles-erledigt')).not.toBeNull();
	});

	it('zeigt normal an, sobald etwas offen ist', async () => {
		const { container } = kiosk([line({ id: 'tisch-1', direkt: false, ordered: 1000 })]);
		expect(await screen.findByText('Bier 0,5l')).toBeTruthy();
		expect(screen.queryByTestId('alles-erledigt')).toBeNull();
		expect(container.querySelector('.panel.alles-erledigt')).toBeNull();
	});

	it('bleibt beim schlichten Hinweis, solange der Stand nicht verlässlich ist', () => {
		const { container } = kiosk([], false);
		expect(screen.queryByTestId('alles-erledigt')).toBeNull();
		expect(container.querySelector('.panel.alles-erledigt')).toBeNull();
		expect(screen.getByText('Nichts offen.')).toBeTruthy();
	});

	it('färbt die bedienbare Ansicht (Beides) nicht ein', () => {
		const { container } = render(StationSummary, {
			props: { open: [], now: Date.now(), interactive: true, onSetStatus: () => {}, onPrint: async () => true }
		});
		expect(container.querySelector('.panel.alles-erledigt')).toBeNull();
	});
});
