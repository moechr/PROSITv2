import { describe, expect, it } from 'vitest';
import { erneuertSichSelbst, pruefZielAus, restTageAus } from './zertifikat.js';

describe('pruefZielAus', () => {
	it('ohne Adresse oder mit http keine Prüfung -- lieber keine Auskunft als eine falsche', () => {
		expect(pruefZielAus({})).toBeNull();
		expect(pruefZielAus({ WEB_BASE_URL: 'http://192.168.178.50:5183' })).toBeNull();
		expect(pruefZielAus({ CERT_CHECK_URL: 'kein url' })).toBeNull();
	});

	it('nimmt Name und Port aus der Adresse, CERT_CHECK_URL vor WEB_BASE_URL', () => {
		expect(pruefZielAus({ WEB_BASE_URL: 'https://prosit.moehome.de' })).toEqual({
			host: 'prosit.moehome.de',
			port: 443,
			servername: 'prosit.moehome.de'
		});
		expect(
			pruefZielAus({ WEB_BASE_URL: 'https://falsch.example', CERT_CHECK_URL: 'https://prosit1.moehome.de:8451' })
		).toEqual({ host: 'prosit1.moehome.de', port: 8451, servername: 'prosit1.moehome.de' });
	});

	it('CERT_CHECK_CONNECT lenkt die Verbindung um, der Name bleibt fürs SNI', () => {
		expect(pruefZielAus({ CERT_CHECK_URL: 'https://prosit1.moehome.de:8451', CERT_CHECK_CONNECT: 'caddy-a:443' })).toEqual({
			host: 'caddy-a',
			port: 443,
			servername: 'prosit1.moehome.de'
		});
	});

	it('bei einer nackten IP kein SNI', () => {
		expect(pruefZielAus({ WEB_BASE_URL: 'https://192.168.178.50' })?.servername).toBeUndefined();
	});
});

describe('restTageAus', () => {
	const now = Date.UTC(2026, 9, 29, 12);
	it('Caddys eigene Zertifizierungsstelle erneuert sich selbst -- keine Ablaufwarnung', () => {
		expect(erneuertSichSelbst('Caddy Local Authority - ECC Intermediate')).toBe(true);
		expect(erneuertSichSelbst(["Let's Encrypt", 'R11'])).toBe(false);
		expect(erneuertSichSelbst('R11')).toBe(false);
		expect(erneuertSichSelbst(undefined)).toBe(false);
	});

	it('rundet ab und wird nach Ablauf negativ', () => {
		expect(restTageAus(new Date(now + 30.9 * 86_400_000), now)).toBe(30);
		expect(restTageAus(new Date(now + 1000), now)).toBe(0);
		expect(restTageAus(new Date(now - 1000), now)).toBe(-1);
	});
});
