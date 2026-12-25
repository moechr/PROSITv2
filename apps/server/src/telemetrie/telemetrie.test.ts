import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { sammleDiagnoseDateien } from '../routes/diagnose.js';
import { istGesperrtImOeffentlichenDemo } from '../auth/requireAuth.js';
import { TelemetrieAnnahme, telemetrieAnnahme } from './annahme.js';
import { protokollText } from './protokollText.js';
import { TelemetrieSchreiber } from './schreiben.js';

const LAUF = '0b6f5c1e-7d2a-4c1b-9e3f-2a4b6c8d0e1f';
const T = 1_797_000_000_000;

function paket(mehr: Record<string, unknown> = {}) {
	return { id: randomUUID(), lauf: LAUF, art: 'zaehler', von: T, bis: T + 1000, person: 'Hermine', daten: { a: 1 }, ...mehr };
}

describe('Annahme', () => {
	it('meldet ein Paket erst nach dem Speichern als erledigt', () => {
		const annahme = new TelemetrieAnnahme();
		const p = paket();
		expect(annahme.annehmen({ deviceId: 'g', pakete: [p], fragen: [] })).toEqual({ erledigt: [], offen: [p.id] });
		expect(annahme.annehmen({ deviceId: 'g', pakete: [], fragen: [p.id] })).toEqual({ erledigt: [], offen: [p.id] });
		annahme.fertig(annahme.buendel().map((x) => x.id));
		expect(annahme.anzahlWartend).toBe(0);
		expect(annahme.annehmen({ deviceId: 'g', pakete: [], fragen: [p.id] })).toEqual({ erledigt: [p.id], offen: [] });
	});

	it('kennt nach einem Neustart eine Nummer nicht -- das Gerät muss neu schicken', () => {
		expect(new TelemetrieAnnahme().annehmen({ deviceId: 'g', pakete: [], fragen: [LAUF] })).toEqual({ erledigt: [], offen: [] });
	});

	it('lässt sich von unbrauchbaren Paketen nicht aufhalten', () => {
		const annahme = new TelemetrieAnnahme();
		const kaputt = [paket({ art: 'x' }), paket({ von: 5 }), paket({ daten: { t: 'a\u0000b' } }), paket({ daten: { t: 'a\ud83d' } })];
		const gut = paket({ daten: { t: 'Prost 🍺' } });
		const antwort = annahme.annehmen({ deviceId: 'g', pakete: [...kaputt, null, gut], fragen: [] });
		expect(antwort).toEqual({ erledigt: kaputt.map((p) => p.id), offen: [gut.id] });
	});

	it('begrenzt Meldungen je Gerät und Pakete im Speicher', () => {
		const annahme = new TelemetrieAnnahme();
		for (let i = 0; i < 10; i++) expect(annahme.annehmen({ deviceId: 'g', pakete: [], fragen: [] }, T)).not.toBeNull();
		expect(annahme.annehmen({ deviceId: 'g', pakete: [], fragen: [] }, T)).toBeNull();
		expect(annahme.annehmen({ deviceId: 'h', pakete: [], fragen: [] }, T)).not.toBeNull();
		expect(annahme.annehmen({ deviceId: 'g', pakete: [], fragen: [] }, T + 60_000)).not.toBeNull();

		for (let g = 0; g < 160; g++) {
			annahme.annehmen({ deviceId: `v${g}`, pakete: Array.from({ length: 20 }, () => paket()), fragen: [] }, T + 60_000);
		}
		expect(annahme.anzahlWartend).toBe(3000);
	});
});

describe('Schreiber', () => {
	it('drängelt nicht und verwirft nach drei Versuchen', async () => {
		const annahme = new TelemetrieAnnahme();
		annahme.annehmen({ deviceId: 'g', pakete: [paket()], fragen: [] });
		const meldungen: string[] = [];
		const besetzt = { waitingCount: 1, idleCount: 0, totalCount: 10, options: { max: 10 }, connect: () => expect.unreachable() };
		const schreiber = new TelemetrieSchreiber(besetzt as unknown as pg.Pool, annahme, (m) => meldungen.push(m));
		await schreiber.schreiben();
		await schreiber.schreiben();
		expect(annahme.anzahlWartend).toBe(1);
		await schreiber.schreiben();
		expect(annahme.anzahlWartend).toBe(0);
		expect(meldungen).toHaveLength(1);
	});
});

describe('Protokolltext', () => {
	it('übersteht kaputte Ereignisse', () => {
		const text = protokollText([
			{
				art: 'protokoll', von: new Date(T), eingetroffen: new Date(T), device_id: 'g', geraet_name: null, rolle: 'tables',
				person: 'Hermine', daten: { grund: 'Test', ereignisse: [{ t: T, was: 'netz weg' }, null, { t: 9e18 }, { t: T, was: 'x', ms: 5 }] }
			}
		]);
		expect(text).toContain('=== Hermine (g) ===');
		expect(text).toContain('netz weg');
		expect(text).toContain('ms=5');
	});
});

describe('Öffentliche Vorführung', () => {
	it('sperrt die Annahme', () => expect(istGesperrtImOeffentlichenDemo('POST', '/telemetrie')).toBe(true));
});

describe.skipIf(!process.env.DATABASE_URL)('Telemetrie mit Datenbank', () => {
	const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
	let app: Awaited<ReturnType<typeof buildApp>>;
	let eventId: string;
	let lauf: string;
	const schreiber = () => new TelemetrieSchreiber(pool, telemetrieAnnahme, (m) => expect.unreachable(m));
	const zeilen = async () => (await pool.query('select * from telemetrie where event_id = $1 order by von', [eventId])).rows;

	beforeAll(async () => {
		app = await buildApp();
		await app.ready();
		const { rows } = await pool.query("insert into events (name, telemetrie_enabled) values ('telemetrie-test', true) returning id, telemetrie_lauf");
		eventId = rows[0].id;
		lauf = rows[0].telemetrie_lauf;
	});
	beforeEach(async () => {
		telemetrieAnnahme.leeren();
		await pool.query('delete from telemetrie where event_id = $1', [eventId]);
		await pool.query('update events set telemetrie_enabled = true where id = $1', [eventId]);
	});
	afterAll(async () => {
		await app.close();
		await pool.query('delete from events where id = $1', [eventId]);
		await pool.end();
	});

	const melden = (pakete: unknown[], fragen: string[] = []) =>
		app.inject({ method: 'POST', url: '/telemetrie', payload: { deviceId: 'geraet-1', pakete, fragen } });

	it('nimmt ohne Anmeldung an, speichert und bestätigt', async () => {
		const p = paket({ lauf });
		const erste = await melden([p]);
		expect(erste.statusCode).toBe(200);
		expect(erste.json()).toEqual({ erledigt: [], offen: [p.id] });
		await schreiber().schreiben();
		const [zeile] = await zeilen();
		expect(zeile).toMatchObject({ id: p.id, device_id: 'geraet-1', person: 'Hermine', daten: { a: 1 } });
		expect(zeile.von.getTime()).toBe(T);
		expect((await melden([], [p.id])).json()).toEqual({ erledigt: [p.id], offen: [] });
	});

	it('speichert dasselbe Paket nach einem Failover nur einmal', async () => {
		const p = paket({ lauf });
		await melden([p]);
		await schreiber().schreiben();
		telemetrieAnnahme.leeren(); // der neue Knoten weiß von nichts
		await melden([p]);
		await schreiber().schreiben();
		expect(await zeilen()).toHaveLength(1);
		expect((await melden([], [p.id])).json().erledigt).toEqual([p.id]);
	});

	it('verwirft fremde Messläufe und alles nach dem Ausschalten, meldet es aber als erledigt', async () => {
		const fremd = paket();
		await melden([fremd]);
		await schreiber().schreiben();
		expect((await melden([], [fremd.id])).json().erledigt).toEqual([fremd.id]);
		await pool.query('update events set telemetrie_enabled = false where id = $1', [eventId]);
		await melden([paket({ lauf })]);
		await schreiber().schreiben();
		expect(await zeilen()).toHaveLength(0);
	});

	it('gibt den Geräten den Messlauf nur, wenn eingeschaltet', async () => {
		expect((await app.inject({ url: '/event' })).json()).toMatchObject({ telemetrieEnabled: true, telemetrieLauf: lauf });
		await pool.query('update events set telemetrie_enabled = false where id = $1', [eventId]);
		expect((await app.inject({ url: '/event' })).json()).toMatchObject({ telemetrieEnabled: false, telemetrieLauf: null });
	});

	it('steht im Diagnosepaket', async () => {
		await melden([paket({ lauf }), paket({ lauf, art: 'protokoll', daten: { grund: 'Bestellung hing', ereignisse: [{ t: T, was: 'netz weg' }] } })]);
		await schreiber().schreiben();
		const dateien = new Map((await sammleDiagnoseDateien()).map((d) => [d.name, String(d.inhalt)]));
		expect(JSON.parse(dateien.get('telemetrie.json')!)).toHaveLength(2);
		expect(dateien.get('geraeteprotokolle.txt')).toContain('netz weg');
	});
});
