import { test, type APIRequestContext } from '@playwright/test';

/**
 * Sieben Specs setzen stillschweigend voraus, dass eine Bestellung an der
 * Theke SOFORT an der Ausgabestelle auftaucht -- also dass deren
 * Änderungsfenster (`releaseDelaySeconds`) auf 0 steht, so wie der Seed es
 * anlegt. Vorausgesetzt, nicht hergestellt: stand der Wert in der geteilten
 * Dev-Datenbank aus irgendeinem Grund auf 30 (etwa nach einer
 * Demo-Sitzung, in der jemand das Fenster ausprobiert hat), scheiterten alle
 * sieben mit "Position nicht sichtbar" -- ein Fehlerbild, das nach einem
 * kaputten Programm aussieht und keines ist. Real passiert (2026-08-12).
 *
 * Dieselbe Lehre wie schon bei der Drucker-Zuordnung, den Event-Einstellungen
 * und dem Lagerbestand: **ein Test stellt her, was er braucht, und gibt
 * zurück, was er vorgefunden hat.** Ein Standardwert ist keine Zusicherung.
 */

const API_BASE = 'http://localhost:3000';

interface Station {
	id: string;
	name: string;
	bonMode: string;
	releaseDelaySeconds: number;
}

async function theke(request: APIRequestContext): Promise<Station> {
	const { stations } = await request.get(`${API_BASE}/stations`).then((r) => r.json());
	return stations.find((s: { name: string }) => s.name === 'Theke');
}

async function setzeFenster(request: APIRequestContext, station: Station, sekunden: number) {
	await request.patch(`${API_BASE}/stations/${station.id}`, {
		data: { name: station.name, bonMode: station.bonMode, releaseDelaySeconds: sekunden }
	});
}

/**
 * In der aufrufenden Spec-Datei aufrufen (auf oberster Ebene): stellt vor
 * jedem Test sicher, dass die Theke ohne Änderungsfenster arbeitet, und
 * stellt den vorgefundenen Wert danach wieder her.
 */
export function thekeOhneAenderungsfenster(): void {
	let vorher: number | null = null;

	test.beforeEach(async ({ request }) => {
		const station = await theke(request);
		vorher = station.releaseDelaySeconds;
		if (vorher !== 0) await setzeFenster(request, station, 0);
	});

	test.afterEach(async ({ request }) => {
		if (vorher === null || vorher === 0) return;
		await setzeFenster(request, await theke(request), vorher);
		vorher = null;
	});
}
