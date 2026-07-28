import { describe, expect, it } from 'vitest';
import { friendlyError } from './friendlyError';

describe('friendlyError', () => {
	it('übersetzt einen TypeError (Browser-Netzwerkfehler) in eine verständliche Meldung', () => {
		expect(friendlyError(new TypeError('Load failed'))).toBe('Keine Verbindung zum Server.');
		expect(friendlyError(new TypeError('Failed to fetch'))).toBe('Keine Verbindung zum Server.');
	});

	it('lässt eigene, bewusst geworfene Fehler unverändert', () => {
		expect(friendlyError(new Error('Status konnte nicht gesetzt werden (500)'))).toBe(
			'Status konnte nicht gesetzt werden (500)'
		);
	});

	it('nutzt den Fallback für Nicht-Error-Werte', () => {
		expect(friendlyError('irgendwas', 'Fallback-Text')).toBe('Fallback-Text');
		expect(friendlyError(undefined)).toBe('Unbekannter Fehler');
	});
});
