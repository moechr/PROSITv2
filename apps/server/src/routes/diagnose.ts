import type { FastifyInstance } from 'fastify';
import { getPool } from '../db.js';
import { deviceRegistry } from '../devices/registry.js';
import { zipDateien, type ZipDatei } from '../diagnose/zip.js';
import { readCombinedActionLog } from '../logging/actionLog.js';
import { readCombinedServerLog } from '../logging/fileLog.js';
import { protokollText, type TelemetrieZeile } from '../telemetrie/protokollText.js';
import { ortsZeit, ortsZeitDateiname } from '../zeit.js';
import { sammleServerZustand } from './serverZustand.js';

/**
 * Diagnosepaket (Merkliste "Server-Infos", entschieden 2026-12-16): ein ZIP
 * mit allem, was man zum Nachvollziehen einer Störung braucht -- von jedem
 * Gerät mit Verwaltungsrecht herunterzuladen und weiterzugeben, ohne Zugang
 * zum Server selbst.
 *
 * **Keine Geheimnisse:** keine PINs, keine Token-Hashes, keine Passwörter
 * aus der Umgebung. Bestellungen nur, soweit sie hängen (Artikel, Tisch,
 * Bedienung), keine Zahlungen.
 */

/** Umgebungsvariablen, deren Wert nie ins Paket gehört -- nur, DASS sie gesetzt sind. */
const GEHEIM = /SECRET|PASSWORD|PASSWD|TOKEN|KEY|DATABASE_URL|CREDENTIAL|PRIVATE/i;

export function umgebungOhneGeheimnisse(env: Record<string, string | undefined>): Record<string, string> {
	const ergebnis: Record<string, string> = {};
	for (const name of Object.keys(env).sort()) {
		const wert = env[name];
		if (wert === undefined) continue;
		ergebnis[name] = GEHEIM.test(name) ? '(gesetzt, Wert nicht enthalten)' : wert;
	}
	return ergebnis;
}

function json(wert: unknown): string {
	return JSON.stringify(wert, null, 2) + '\n';
}

async function abfrage(sql: string, params: unknown[] = []): Promise<unknown[] | { fehler: string }> {
	try {
		return (await getPool().query(sql, params)).rows;
	} catch (err) {
		// Ein Diagnosepaket muss gerade dann kommen, wenn etwas kaputt ist --
		// eine gescheiterte Abfrage steht als Befund drin, statt das Paket zu verhindern.
		return { fehler: err instanceof Error ? err.message : String(err) };
	}
}

const EVENT = '(select id from events order by created_at desc limit 1)';

export async function sammleDiagnoseDateien(): Promise<ZipDatei[]> {
	const [zustand, event, stationen, drucker, agenten, bon, zuordnungen, profile, druckauftraege, positionen, telemetrie] =
		await Promise.all([
			sammleServerZustand().catch((err: unknown) => ({ fehler: String(err) })),
			abfrage(`select * from events where id = ${EVENT}`),
			abfrage(`select id, name, sort_order, release_delay_seconds, print_instance_id, bon_mode, arbeitsbon_schliesst_ab
			         from stations where event_id = ${EVENT} order by sort_order`),
			abfrage(`select id, name, transport, host, port, last_seen_at, last_error, last_error_at, address_confirmed_at
			         from print_instances where event_id = ${EVENT} order by name`),
			// Ohne token_hash.
			abfrage(`select id, name, created_at, last_seen_at, local_printers
			         from print_agents where event_id = ${EVENT} order by name`),
			abfrage(`select * from bon_settings where event_id = ${EVENT}`),
			abfrage(`select device_id, role, station_id, name, station_ansicht from device_roles where event_id = ${EVENT}`),
			abfrage(`select hostname, role, station_id, agent_enabled, label, provisioned_at, station_ansicht
			         from device_profiles where event_id = ${EVENT} order by hostname`),
			// Offene Druckaufträge: alles, was noch nicht gedruckt und nicht verfallen ist.
			abfrage(`select j.id, j.kind, pi.name as drucker, j.created_at, j.not_before, j.attempts, j.last_attempt_at,
			                pi.last_error
			         from print_jobs j join print_instances pi on pi.id = j.print_instance_id
			         where j.printed_at is null and j.expired_at is null
			         order by j.created_at limit 500`),
			// Positionen, die seit über 20 Minuten offen oder in Arbeit sind.
			abfrage(`select ol.id, ol.product_name, ol.qty, ol.status, ol.added_at, ol.started_at, t.display_name as tisch,
			                o.waiter_name as bedienung
			         from order_lines ol join orders o on o.id = ol.order_id left join tables t on t.id = o.table_id
			         where o.event_id = ${EVENT} and ol.status in ('offen', 'in_arbeit')
			           and ol.added_at < now() - interval '20 minutes'
			         order by ol.added_at limit 500`),
			// Die neuesten, falls die Grenze doch einmal greift.
			abfrage(`select id, art, von, bis, eingetroffen, knoten, device_id, geraet_name, rolle, person, daten
			         from telemetrie where event_id = ${EVENT} order by von desc limit 20000`)
		]);

	const info = [
		'PROSIT-Diagnosepaket',
		`Erstellt: ${ortsZeit()}`,
		`Version: ${process.env.GIT_SHA || 'unbekannt'}`,
		`Knoten: ${process.env.KNOTEN_NAME || '-'}`,
		`Node: ${process.version}`,
		`Läuft seit: ${ortsZeit(new Date(Date.now() - process.uptime() * 1000))}`,
		'',
		'Inhalt:',
		'  zustand.json          Ampel-Daten (Ausfallsicherheit, Platte, Sicherung, Geräte, Zertifikat)',
		'  logs/server.log       Debug-Log des Servers',
		'  logs/aktionen.log     Transaktionsprotokoll (wer hat was getan)',
		'  drucker.json          Drucker, Druck-Agenten, Ausgabestellen',
		'  geraete.json          verbundene Geräte, Zuordnungen, Geräteprofile',
		'  haengend.json         offene Druckaufträge, Positionen über 20 Min. offen',
		'  einstellungen.json    Fest-Einstellungen, Bon-Layout, Umgebung ohne Geheimnisse',
		'  telemetrie.json       Messwerte der Geräte (Antwortzeiten, Fehler, Funklöcher) je 5 Minuten',
		'  geraeteprotokolle.txt letzte Ereignisse eines Geräts vor einer Störung, mit angemeldeter Person',
		'',
		'Nicht enthalten: PINs, Passwörter, Token, Zahlungen.',
		''
	].join('\n');

	return [
		{ name: 'info.txt', inhalt: info },
		{ name: 'zustand.json', inhalt: json(zustand) },
		{ name: 'logs/server.log', inhalt: readCombinedServerLog() },
		{ name: 'logs/aktionen.log', inhalt: readCombinedActionLog() },
		{ name: 'drucker.json', inhalt: json({ drucker, agenten, stationen }) },
		{ name: 'geraete.json', inhalt: json({ verbunden: deviceRegistry.liste(), zuordnungen, profile }) },
		{ name: 'haengend.json', inhalt: json({ druckauftraege, positionen }) },
		{ name: 'einstellungen.json', inhalt: json({ event, bon, umgebung: umgebungOhneGeheimnisse(process.env) }) },
		{ name: 'telemetrie.json', inhalt: json(telemetrie) },
		{
			name: 'geraeteprotokolle.txt',
			inhalt: Array.isArray(telemetrie) ? protokollText(telemetrie as TelemetrieZeile[]) : json(telemetrie)
		}
	];
}

export function registerDiagnoseRoutes(app: FastifyInstance) {
	app.get('/diagnosepaket', async (_request, reply) => {
		const zip = zipDateien(await sammleDiagnoseDateien());
		reply.header('Content-Type', 'application/zip');
		reply.header('Content-Disposition', `attachment; filename="prosit-diagnose-${ortsZeitDateiname()}.zip"`);
		return reply.send(zip);
	});
}
