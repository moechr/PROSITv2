import { beforeEach, describe, expect, it } from 'vitest';
import { ABSCHLUSS_ANZEIGE_MS, nachAbschluss } from './nachAbschluss.svelte';

describe('nachAbschluss', () => {
	beforeEach(() => nachAbschluss.verwerfen());

	it('zeigt die Bestätigung direkt nach dem Melden', () => {
		nachAbschluss.melden('gesendet', 'Saal - Tisch 4', 1000);
		expect(nachAbschluss.aktuell(1000 + 100)).toEqual({ art: 'gesendet', tischName: 'Saal - Tisch 4', at: 1000 });
	});

	it('verschwindet nach der Anzeigedauer von selbst', () => {
		nachAbschluss.melden('bezahlt', 'Tisch 4', 1000);
		expect(nachAbschluss.aktuell(1000 + ABSCHLUSS_ANZEIGE_MS + 1)).toBeNull();
	});

	it('ist ohne Meldung leer', () => {
		expect(nachAbschluss.aktuell()).toBeNull();
	});
});
