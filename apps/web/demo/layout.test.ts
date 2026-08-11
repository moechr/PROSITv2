import { describe, expect, it } from 'vitest';
import { EMULATOR_VIEWPORT, PHONE_VIEWPORT, STATION_VIEWPORT, type WindowSpec } from './config.js';
import { layout } from './layout.js';

/**
 * Die Anordnung ist der einzige Teil des Demo-Betriebs, der sich sinnvoll
 * ohne echte Fenster prüfen lässt -- und der einzige, bei dem ein Fehler
 * still bleibt: überlappende Fenster sieht man erst, wenn schon acht Stück
 * offen sind.
 */

function spec(role: WindowSpec['role'], label: string, size: { width: number; height: number }): WindowSpec {
	return { role, label, ...size };
}

/** Der Standardaufbau: zwei Emulatoren, eine Bedienung, drei Ausgaben, Kasse, Agent. */
function standardSpecs(): WindowSpec[] {
	return [
		spec('emulator', 'Essen', EMULATOR_VIEWPORT),
		spec('emulator', 'Getränke', EMULATOR_VIEWPORT),
		spec('bedienung', 'Andrea', PHONE_VIEWPORT),
		spec('station', 'Küche', STATION_VIEWPORT),
		spec('station', 'Pizza-Ofen', STATION_VIEWPORT),
		spec('station', 'Theke', STATION_VIEWPORT),
		spec('kasse', 'POS-Kasse', PHONE_VIEWPORT),
		spec('agent', 'Druck-Agent', STATION_VIEWPORT)
	];
}

function overlaps(a: { x: number; y: number; width: number; height: number }, b: typeof a): boolean {
	return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

describe('layout', () => {
	const screens = [
		{ name: 'Ultrawide 3440×1392', width: 3440, height: 1392 },
		{ name: 'Full HD 1920×1080', width: 1920, height: 1080 },
		{ name: 'Notebook 1366×768', width: 1366, height: 768 }
	];

	for (const screen of screens) {
		it(`legt auf ${screen.name} kein Fenster auf ein anderes`, () => {
			const { boxes } = layout(standardSpecs(), screen);
			for (let i = 0; i < boxes.length; i++) {
				for (let j = i + 1; j < boxes.length; j++) {
					expect(overlaps(boxes[i], boxes[j]), `Fenster ${i} und ${j} überlappen`).toBe(false);
				}
			}
		});

		it(`hält auf ${screen.name} alle Fenster im sichtbaren Bereich -- oder meldet, dass es nicht geht`, () => {
			// Der eigentliche Zweck: alles auf einmal sehen. Ein Fenster, das
			// rechts oder unten hinausragt, ist genauso unsichtbar wie ein
			// verdecktes.
			//
			// Auf kleinen Bildschirmen ist das nicht immer erfüllbar: acht
			// Fenster mit Chromes Mindestbreite passen auf 1366x768 schlicht
			// nicht. Dann MUSS `fits` false sein, damit die Demo es sagt statt
			// stillschweigend etwas aus dem Bild zu schieben.
			const { boxes, fits } = layout(standardSpecs(), screen);
			if (!fits) return;
			for (const box of boxes) {
				expect(box.x).toBeGreaterThanOrEqual(0);
				expect(box.y).toBeGreaterThanOrEqual(0);
				expect(box.x + box.width).toBeLessThanOrEqual(screen.width);
				expect(box.y + box.height).toBeLessThanOrEqual(screen.height);
			}
		});
	}

	it('meldet ehrlich, wenn der Bildschirm zu klein ist', () => {
		// 1366x768 mit acht Fenstern: höchstens zwei je Zeile (Chrome-Mindest-
		// breite), also vier Zeilen -- das geht sich in der Höhe nicht aus.
		expect(layout(standardSpecs(), { width: 1366, height: 768 }).fits).toBe(false);
		expect(layout(standardSpecs(), { width: 3440, height: 1392 }).fits).toBe(true);
		expect(layout(standardSpecs(), { width: 1920, height: 1080 }).fits).toBe(true);
	});

	for (const screen of screens) {
		it(`macht auf ${screen.name} kein Browserfenster schmaler, als Chrome zulässt`, () => {
			// Der eigentliche Grund für überlappende Fenster: Chrome zieht alles
			// unter ~500 px stillschweigend auf diesen Wert auf. Die Anordnung
			// rechnete mit 301 px, tatsächlich wurden 516 px daraus -- und das
			// Fenster schob sich über seinen Nachbarn (nachgemessen 2026-08-11).
			const specs = standardSpecs();
			const { boxes } = layout(specs, screen);
			for (const [i, spec] of specs.entries()) {
				if (spec.role === 'emulator') continue;
				expect(boxes[i].width, `${spec.label} zu schmal`).toBeGreaterThanOrEqual(500);
			}
		});
	}

	it('nutzt den Bildschirm aus, statt in einer Ecke zu kleben', () => {
		const screen = { width: 3440, height: 1392 };
		const { boxes } = layout(standardSpecs(), screen);
		const belegt = boxes.reduce((sum, b) => sum + b.width * b.height, 0);
		// Die Wunschgrößen haben unterschiedliche Seitenverhältnisse, eine
		// lückenlose Füllung ist damit unmöglich -- aber der Großteil der
		// Fläche soll ankommen.
		expect(belegt / (screen.width * screen.height)).toBeGreaterThan(0.6);
	});

	it('behält das Größenverhältnis der Rollen bei', () => {
		// Eine Ausgabestelle zeigt Splitscreen und braucht deutlich mehr
		// Breite als eine Bestellansicht. Skaliert wird einheitlich, damit das
		// erhalten bleibt.
		const specs = [spec('bedienung', 'B', PHONE_VIEWPORT), spec('station', 'S', STATION_VIEWPORT)];
		const [phone, station] = layout(specs, { width: 3440, height: 1392 }).boxes;
		expect(station.width / phone.width).toBeCloseTo(STATION_VIEWPORT.width / PHONE_VIEWPORT.width, 1);
	});

	it('gibt die Fenster in der Reihenfolge zurück, in der sie hereinkamen', () => {
		// Sonst bekäme ein Fenster die Größe eines anderen -- die Zuordnung
		// läuft über den Index.
		const specs = standardSpecs();
		const { boxes } = layout(specs, { width: 1920, height: 1080 });
		expect(boxes).toHaveLength(specs.length);
		// Die beiden Emulatoren sind gleich groß, die drei Ausgaben auch.
		expect(boxes[0].width).toBe(boxes[1].width);
		expect(boxes[3].width).toBe(boxes[4].width);
	});
});
