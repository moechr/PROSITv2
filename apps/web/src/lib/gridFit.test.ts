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

	/**
	 * hands-on gemeldet (2026-09-01, per Screenshot): "die
	 * schriftgrößenaussnutzung der gesamtansicht ist immer noch nicht
	 * maximiert" -- die Kachel selbst füllte die Fläche schon (siehe die
	 * Tests oben), der TEXT darin blieb aber auf einer festen Größe stehen.
	 */
	describe('contentScale', () => {
		it('bleibt nahe 1, wenn die Kachel etwa der bisherigen Referenzgröße entspricht', () => {
			// 1 Kachel auf einer Fläche, die auf die bisherige Referenzhöhe (176px)
			// bei Standard-Zielverhältnis (1.6) zugeschnitten ist.
			const result = computeGridFit(1, 200 * 1.6, 176);
			expect(result.contentScale).toBeCloseTo(1, 1);
		});

		it('wächst mit größeren Kacheln (wenige Positionen auf einem großen Monitor)', () => {
			// Exakt der gemeldete Fall: wenige Positionen (3), großer Monitor.
			const result = computeGridFit(3, 3440, 1200);
			expect(result.contentScale).toBeGreaterThan(1);
		});

		it('schrumpft bei vielen Positionen nicht unter die lesbare Untergrenze', () => {
			const result = computeGridFit(200, 1920, 1080);
			expect(result.contentScale).toBeGreaterThanOrEqual(0.75);
		});

		it('wächst bei sehr wenigen Positionen auf einem riesigen Monitor nicht unbegrenzt', () => {
			const result = computeGridFit(1, 7680, 2160);
			expect(result.contentScale).toBeLessThanOrEqual(2.2);
		});

		it('eine nur in EINER Richtung gewachsene Kachel bekommt nicht mehr Skalierung, als die andere Richtung erlaubt', () => {
			// Extrem breit, aber nicht hoch -- ohne das Minimum aus beiden Achsen
			// würde die reine Breite den Text weit über die Kachelhöhe hinaus
			// aufblähen.
			const result = computeGridFit(1, 5000, 176);
			expect(result.contentScale).toBeCloseTo(1, 1);
		});
	});
});
