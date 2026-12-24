import { describe, expect, it } from 'vitest';
import { druckFehlerArt } from './druckFehler';

describe('druckFehlerArt', () => {
	it.each([
		['getaddrinfo ENOTFOUND prosit-print-C3F5BE.lan', 'nameUnbekannt'],
		['getaddrinfo EAI_AGAIN drucker.lan', 'nameUnbekannt'],
		['connect ECONNREFUSED 192.168.178.50:9100', 'abgelehnt'],
		['Zeitüberschreitung nach 5000 ms', 'zeitueberschreitung'],
		['connect ETIMEDOUT 192.168.178.50:9100', 'zeitueberschreitung'],
		['connect EHOSTUNREACH 10.0.0.9:9100', 'nichtErreichbar'],
		['read ECONNRESET', 'abgebrochen'],
		['Druck an 192.168.178.50:9100 fehlgeschlagen: write EPIPE', 'abgebrochen'],
		['Druck auf "EPSON TM-T20" fehlgeschlagen: Drucker nicht gefunden: EPSON TM-T20', 'usbNichtGefunden'],
		['Druck auf "bon" fehlgeschlagen: lp: The printer or class does not exist.', 'usbNichtGefunden'],
		['Druck auf "bon" fehlgeschlagen: WritePrinter fehlgeschlagen', 'usbFehler'],
		['Druck auf "EPSON_TM-T20_123456" fehlgeschlagen: lp: Destination "EPSON_TM-T20_123456" is not accepting jobs.', 'angehalten'],
		['cancel: cancel-job failed: Forbidden', 'keinRecht'],
		['cancel: cancel-job failed: client-error-not-authorized', 'keinRecht'],
		['Remove-PrintJob : Access is denied.', 'keinRecht'],
		['109 Aufträge stauen sich in der Warteschlange des Betriebssystems -- druckt das Gerät wirklich?', 'stau']
	])('%s', (roh, art) => {
		expect(druckFehlerArt(roh)).toBe(art);
	});

	it('rät bei unbekannten Meldungen nicht', () => {
		expect(druckFehlerArt('irgendwas Neues')).toBeNull();
		expect(druckFehlerArt(null)).toBeNull();
		expect(druckFehlerArt('')).toBeNull();
	});
});
