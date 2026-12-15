import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { brauchtAnmeldung, brauchtVerwaltung, gerouteterPfad } from './requireAuth.js';

/**
 * Ohne Datenbank: Eine nackte Fastify-Instanz mit denselben Routen-Mustern,
 * deren Hook nur festhält, welchen Pfad die Regeln zu sehen bekämen. Der
 * eigentliche Fund (2026-10-29): Der Router dekodiert `%xx` VOR dem Routing,
 * die Regeln prüften aber den rohen Text -- `GET /databas%65-backup` lieferte
 * den kompletten Dump ohne Anmeldung. Die HTTP-Gegenprobe mit echtem Token
 * steht in routes/auth.test.ts.
 */
async function pfadFuer(method: 'GET' | 'POST' | 'PATCH', url: string): Promise<string | null> {
	const app = Fastify();
	let gesehen: string | null = null;
	app.addHook('preHandler', async (request) => {
		gesehen = gerouteterPfad(request);
	});
	for (const muster of ['/database-backup', '/staff', '/staff/:id', '/staff/:id/verify-pin', '/provision/:hostname/agent']) {
		app.route({ method: ['GET', 'POST', 'PATCH'], url: muster, handler: async () => 'ok' });
	}
	await app.inject({ method, url });
	await app.close();
	return gesehen;
}

describe('Lesezugriffe mit Anmeldung', () => {
	it('die Altbestands-Zählung der Verwaltung braucht eine Anmeldung', () => {
		expect(brauchtAnmeldung('GET', '/stations/6df42922-f5ff-448e-aa73-0d5f2d63dc1a/altbestand')).toBe(true);
		// Die Stationsliste selbst bleibt offen (Offline-Start der Geräte).
		expect(brauchtAnmeldung('GET', '/stations')).toBe(false);
	});
});

describe('gerouteterPfad', () => {
	it('liefert für einen kodierten Pfad denselben Pfad wie für den Klartext', async () => {
		expect(await pfadFuer('GET', '/databas%65-backup')).toBe('/database-backup');
		expect(await pfadFuer('POST', '/st%61ff')).toBe('/staff');
	});

	it('setzt Parameter ein -- die Regeln oben bleiben in Klartext-Form gültig', async () => {
		expect(await pfadFuer('POST', '/provision/kueche-1/agent')).toBe('/provision/kueche-1/agent');
		expect(await pfadFuer('POST', '/staff/abc/verify-pin')).toBe('/staff/abc/verify-pin');
		expect(await pfadFuer('GET', '/database-backup?x=1')).toBe('/database-backup');
	});

	it('ein kodierter Schrägstrich im Parameter macht aus PATCH /staff/:id keine Verwaltungs-Ausnahme', async () => {
		const pfad = await pfadFuer('PATCH', '/staff/abc%2Fverify-pin');
		expect(pfad).toBe('/staff/abc%2Fverify-pin');
		expect(brauchtVerwaltung(pfad!)).toBe(true);
	});

	it('die Regeln greifen damit auch für die kodierte Schreibweise', async () => {
		expect(brauchtAnmeldung('GET', (await pfadFuer('GET', '/databas%65-backup'))!)).toBe(true);
		expect(brauchtVerwaltung((await pfadFuer('POST', '/st%61ff'))!)).toBe(true);
	});
});
