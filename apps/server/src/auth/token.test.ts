import { describe, expect, it } from 'vitest';
import { issueToken, verifyToken } from './token.js';

const claims = {
	staffId: '11111111-1111-1111-1111-111111111111',
	name: 'Christoph',
	role: 'kellner' as const,
	allowedViews: ['bedienung'],
	tokenVersion: 0
};

describe('issueToken/verifyToken', () => {
	it('liefert die ausgestellten Claims zurück, wenn Signatur und Ablauf stimmen', () => {
		const token = issueToken(claims);
		const payload = verifyToken(token);
		expect(payload).not.toBeNull();
		expect(payload?.staffId).toBe(claims.staffId);
		expect(payload?.name).toBe('Christoph');
		expect(payload?.role).toBe('kellner');
		expect(payload?.allowedViews).toEqual(['bedienung']);
	});

	it('lehnt ein manipuliertes Payload ab -- Signatur passt nicht mehr', () => {
		const token = issueToken(claims);
		const [header, payload, signature] = token.split('.');
		const tampered = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
		tampered.role = 'admin'; // Versuch, sich selbst hochzustufen
		const tamperedPayload = Buffer.from(JSON.stringify(tampered)).toString('base64url');
		expect(verifyToken(`${header}.${tamperedPayload}.${signature}`)).toBeNull();
	});

	it('lehnt ein abgelaufenes Token ab', () => {
		const token = issueToken(claims, -1); // schon vor einer Sekunde abgelaufen
		expect(verifyToken(token)).toBeNull();
	});

	it('lehnt offensichtlich falsch geformte Tokens ab, ohne zu werfen', () => {
		expect(verifyToken('')).toBeNull();
		expect(verifyToken('nur-ein-teil')).toBeNull();
		expect(verifyToken('a.b.c')).toBeNull();
	});
});
