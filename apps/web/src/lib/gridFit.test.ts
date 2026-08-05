import { describe, expect, it } from 'vitest';
import { computeGridFit } from './gridFit';

describe('computeGridFit', () => {
	it('liefert eine einzelne Spalte bei 0 Kacheln, ohne Division durch 0', () => {
		const result = computeGridFit(0, 1920, 1080);
		expect(result.columns).toBe(1);
		expect(Number.isFinite(result.tileHeight)).toBe(true);
	});

	it('nutzt bei einer einzigen Kachel die volle Fläche', () => {
		const result = computeGridFit(1, 1920, 1080);
		expect(result.columns).toBe(1);
		expect(result.rows).toBe(1);
		expect(result.tileWidth).toBe(1920);
		expect(result.tileHeight).toBe(1080);
	});

	it('jede Kachel bleibt in jedem gewählten Layout mindestens minTileWidth breit', () => {
		const result = computeGridFit(50, 1920, 1080, { minTileWidth: 200 });
		expect(result.tileWidth).toBeGreaterThanOrEqual(200 - 1); // kleine Toleranz für Rundung
	});

	it('mehr verfügbare Fläche bei gleicher Kachelanzahl führt nie zu weniger Spalten', () => {
		const narrow = computeGridFit(12, 900, 1080);
		const wide = computeGridFit(12, 2400, 1080);
		expect(wide.columns).toBeGreaterThanOrEqual(narrow.columns);
	});

	it('alle Kacheln passen tatsächlich hinein (Spalten × Zeilen deckt die Anzahl ab)', () => {
		const result = computeGridFit(37, 1920, 1080);
		expect(result.columns * result.rows).toBeGreaterThanOrEqual(37);
	});

	it('bevorzugt bei wenigen Kacheln auf einem breiten Monitor mehrere Spalten statt einer einzigen, hauchdünnen Kachel', () => {
		const result = computeGridFit(4, 1920, 1080);
		expect(result.columns).toBeGreaterThan(1);
	});

	it('ein sehr schmaler Container bleibt bei einer Spalte, wenn minTileWidth das erzwingt', () => {
		const result = computeGridFit(10, 300, 1080, { minTileWidth: 200 });
		expect(result.columns).toBe(1);
	});
});
